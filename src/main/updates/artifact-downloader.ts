import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, realpath, rename, unlink } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";

import { fetchReleaseAssetResponse } from "./github-provider";
import { UpdateError, type ManifestArtifact } from "./types";

const MAX_ARTIFACT_BYTES = 1024 * 1024 * 1024;

export interface VerifiedArtifact {
  version: string;
  path: string;
  name: string;
  size: number;
  sha256: string;
  verifiedAt: string;
}

export interface ArtifactDownloaderOptions {
  tempPath: string;
  fetch: typeof globalThis.fetch;
  appVersion: string;
  now?: () => number;
  beforeSecureOpen?: () => Promise<void>;
  hooks?: {
    afterFetch?: () => Promise<void>;
    beforeRename?: () => Promise<void>;
    beforeCleanup?: () => Promise<void>;
  };
}

interface FileIdentity { dev: number; ino: number; size: number }
interface DirectoryIdentity extends FileIdentity { realPath: string }

export interface WritableHandle {
  write(buffer: Uint8Array, offset: number, length: number, position: null): Promise<{ bytesWritten: number }>;
}

export async function writeFully(handle: WritableHandle, bytes: Uint8Array): Promise<void> {
  let offset = 0;
  while (offset < bytes.byteLength) {
    const { bytesWritten } = await handle.write(bytes, offset, bytes.byteLength - offset, null);
    if (!Number.isSafeInteger(bytesWritten) || bytesWritten <= 0 || bytesWritten > bytes.byteLength - offset) {
      throw new UpdateError("IO_ERROR", "写入安装包时发生短写失败");
    }
    offset += bytesWritten;
  }
}

export class ArtifactDownloader {
  readonly directory: string;
  private readonly fetchImpl: typeof globalThis.fetch;
  private readonly userAgent: string;
  private readonly now: () => number;
  private readonly beforeSecureOpen: () => Promise<void>;
  private readonly hooks: NonNullable<ArtifactDownloaderOptions["hooks"]>;

  constructor(options: ArtifactDownloaderOptions) {
    this.directory = join(options.tempPath, "anjing-scribe-updates");
    this.fetchImpl = options.fetch;
    this.userAgent = `anjing-scribe/${options.appVersion}`;
    this.now = options.now ?? Date.now;
    this.beforeSecureOpen = options.beforeSecureOpen ?? (() => Promise.resolve());
    this.hooks = options.hooks ?? {};
  }

  async download(
    version: string,
    artifact: ManifestArtifact,
    signal: AbortSignal,
    onProgress: (received: number) => void,
  ): Promise<VerifiedArtifact> {
    assertMacDmg(version, artifact);
    if (artifact.size <= 0 || artifact.size > MAX_ARTIFACT_BYTES) {
      throw new UpdateError("INTEGRITY_FAILED", "安装包声明大小超出允许范围");
    }
    const directoryIdentity = await this.ensureDirectory();
    const target = this.safePath(artifact.name);
    const part = this.safePath(`.${artifact.name}.${randomUUID()}.part`);
    const response = await fetchReleaseAssetResponse(this.fetchImpl, artifact.downloadUrl, signal, this.userAgent);
    if (!response.ok || !response.body) {
      throw new UpdateError("DOWNLOAD_FAILED", `安装包下载返回 HTTP ${response.status}`, { retryable: response.status >= 500 });
    }
    const contentLength = response.headers.get("content-length");
    if (contentLength && (!/^\d+$/.test(contentLength) || Number(contentLength) !== artifact.size)) {
      throw new UpdateError("INTEGRITY_FAILED", "安装包 Content-Length 与 Release 清单不一致");
    }

    let handle: Awaited<ReturnType<typeof open>> | undefined;
    let partIdentity: FileIdentity | undefined;
    let received = 0;
    const hash = createHash("sha256");
    try {
      await this.hooks.afterFetch?.();
      await this.validateSameDirectory(directoryIdentity);
      handle = await open(part, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | constants.O_NOFOLLOW, 0o600);
      const created = await handle.stat();
      if (!created.isFile()) throw new UpdateError("IO_ERROR", "更新临时文件类型不安全");
      partIdentity = { dev: created.dev, ino: created.ino, size: created.size };
      const reader = response.body.getReader();
      while (true) {
        if (signal.aborted) throw new UpdateError("CANCELLED", "已取消下载");
        const { done, value } = await reader.read();
        if (done) break;
        received += value.byteLength;
        if (received > artifact.size || received > MAX_ARTIFACT_BYTES) {
          await reader.cancel();
          throw new UpdateError("INTEGRITY_FAILED", "安装包实际大小超过 Release 清单");
        }
        hash.update(value);
        await writeFully(handle, value);
        onProgress(received);
      }
      if (received !== artifact.size) throw new UpdateError("INTEGRITY_FAILED", "安装包实际大小与 Release 清单不一致");
      if (hash.digest("hex") !== artifact.sha256) throw new UpdateError("INTEGRITY_FAILED", "安装包 SHA-256 校验失败");
      await handle.sync();
      const writtenMetadata = await handle.stat();
      if (!writtenMetadata.isFile() || writtenMetadata.size !== artifact.size) {
        throw new UpdateError("INTEGRITY_FAILED", "安装包落盘大小与 Release 清单不一致");
      }
      partIdentity = { dev: writtenMetadata.dev, ino: writtenMetadata.ino, size: writtenMetadata.size };
      await handle.close();
      handle = undefined;
      await this.hooks.beforeRename?.();
      await this.validateSameDirectory(directoryIdentity);
      const partBeforeRename = await lstat(part);
      if (
        partBeforeRename.isSymbolicLink() || !partBeforeRename.isFile() ||
        partBeforeRename.dev !== partIdentity.dev || partBeforeRename.ino !== partIdentity.ino || partBeforeRename.size !== partIdentity.size
      ) throw new UpdateError("INTEGRITY_FAILED", "更新临时文件在发布前被替换");
      // On macOS rename atomically replaces a non-directory entry. Do not
      // pre-unlink a target path, which would create an avoidable race window.
      await rename(part, target);
      await this.validateSameDirectory(directoryIdentity);
      const published = await lstat(target);
      if (
        published.isSymbolicLink() || !published.isFile() ||
        published.dev !== partIdentity.dev || published.ino !== partIdentity.ino || published.size !== artifact.size
      ) throw new UpdateError("INTEGRITY_FAILED", "安装包发布后身份校验失败");
      try {
        const directory = await open(this.directory, "r");
        await directory.sync();
        await directory.close();
      } catch {
        // Some filesystems do not permit directory fsync; the file itself is durable.
      }
      return { version, path: target, name: artifact.name, size: artifact.size, sha256: artifact.sha256, verifiedAt: new Date(this.now()).toISOString() };
    } catch (error) {
      await handle?.close().catch(() => undefined);
      await this.hooks.beforeCleanup?.().catch(() => undefined);
      await this.safeRemovePart(directoryIdentity, part, partIdentity);
      if (error instanceof UpdateError) throw error;
      if (signal.aborted) throw new UpdateError("CANCELLED", "已取消下载", { cause: error });
      throw new UpdateError("IO_ERROR", "无法保存安装包", { retryable: true, cause: error });
    }
  }

  async reverify(record: VerifiedArtifact): Promise<void> {
    await this.ensureDirectory();
    const expected = this.safePath(record.name);
    if (record.path !== expected || basename(record.path) !== record.name) {
      throw new UpdateError("INTEGRITY_FAILED", "已下载安装包路径不受信任");
    }
    if (!/^anjing-scribe-\d+\.\d+\.\d+-macos-(?:arm64|x64)\.dmg$/.test(record.name)) {
      throw new UpdateError("INTEGRITY_FAILED", "安装包名称不符合发行契约");
    }
    const metadata = await lstat(record.path).catch((error) => {
      throw new UpdateError("INTEGRITY_FAILED", "已下载安装包不存在", { cause: error });
    });
    if (metadata.isSymbolicLink() || !metadata.isFile() || metadata.size !== record.size) throw new UpdateError("INTEGRITY_FAILED", "已下载安装包大小或类型已改变");
    let handle: Awaited<ReturnType<typeof open>>;
    try {
      await this.beforeSecureOpen();
      handle = await open(record.path, constants.O_RDONLY | constants.O_NOFOLLOW);
    } catch (error) {
      throw new UpdateError("INTEGRITY_FAILED", "已下载安装包不能安全打开", { cause: error });
    }
    const hash = createHash("sha256");
    try {
      const opened = await handle.stat();
      if (!opened.isFile() || opened.size !== record.size || opened.dev !== metadata.dev || opened.ino !== metadata.ino) {
        throw new UpdateError("INTEGRITY_FAILED", "已下载安装包在校验期间被替换");
      }
      const buffer = Buffer.allocUnsafe(1024 * 1024);
      let position = 0;
      while (position < record.size) {
        const { bytesRead } = await handle.read(buffer, 0, Math.min(buffer.length, record.size - position), position);
        if (bytesRead === 0) break;
        hash.update(buffer.subarray(0, bytesRead));
        position += bytesRead;
      }
      if (position !== record.size || hash.digest("hex") !== record.sha256) {
        throw new UpdateError("INTEGRITY_FAILED", "已下载安装包校验失败");
      }
      const after = await handle.stat();
      if (after.size !== opened.size || after.dev !== opened.dev || after.ino !== opened.ino) {
        throw new UpdateError("INTEGRITY_FAILED", "已下载安装包在校验期间发生变化");
      }
    } finally {
      await handle.close();
    }
  }

  async remove(record: VerifiedArtifact | undefined): Promise<void> {
    if (!record) return;
    try {
      await this.validateExistingDirectory();
      if (!/^anjing-scribe-\d+\.\d+\.\d+-macos-(?:arm64|x64)\.dmg$/.test(record.name)) return;
      if (record.path !== this.safePath(record.name)) return;
      const before = await lstat(record.path);
      if (before.isSymbolicLink() || !before.isFile()) return;
      await this.validateExistingDirectory();
      const immediatelyBefore = await lstat(record.path);
      if (
        immediatelyBefore.isSymbolicLink() || !immediatelyBefore.isFile() ||
        immediatelyBefore.dev !== before.dev || immediatelyBefore.ino !== before.ino
      ) return;
      await unlink(record.path);
      await this.validateExistingDirectory();
    } catch {
      // Fail closed: never clean when directory or target identity is uncertain.
    }
  }

  private async ensureDirectory(): Promise<DirectoryIdentity> {
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    return this.captureDirectoryIdentity();
  }

  private async captureDirectoryIdentity(): Promise<DirectoryIdentity> {
    const metadata = await lstat(this.directory);
    const expectedRealPath = join(await realpath(dirname(this.directory)), basename(this.directory));
    const actualRealPath = await realpath(this.directory);
    if (metadata.isSymbolicLink() || !metadata.isDirectory() || actualRealPath !== expectedRealPath) {
      throw new UpdateError("IO_ERROR", "更新临时目录不安全");
    }
    return { dev: metadata.dev, ino: metadata.ino, size: metadata.size, realPath: actualRealPath };
  }

  private async validateExistingDirectory(): Promise<void> {
    await this.captureDirectoryIdentity();
  }

  private async validateSameDirectory(expected: DirectoryIdentity): Promise<void> {
    const current = await this.captureDirectoryIdentity();
    if (current.dev !== expected.dev || current.ino !== expected.ino || current.realPath !== expected.realPath) {
      throw new UpdateError("IO_ERROR", "更新临时目录在操作期间被替换");
    }
  }

  private async safeRemovePart(
    directoryIdentity: DirectoryIdentity,
    part: string,
    identity: FileIdentity | undefined,
  ): Promise<void> {
    if (!identity) return;
    try {
      await this.validateSameDirectory(directoryIdentity);
      const candidate = await lstat(part);
      if (
        candidate.isSymbolicLink() || !candidate.isFile() ||
        candidate.dev !== identity.dev || candidate.ino !== identity.ino
      ) return;
      await this.validateSameDirectory(directoryIdentity);
      await unlink(part);
    } catch {
      // Fail closed if either directory or part identity is uncertain.
    }
  }

  private safePath(name: string): string {
    if (!name || name !== basename(name) || name.includes("\0") || name.includes("/") || name.includes("\\")) {
      throw new UpdateError("INTEGRITY_FAILED", "安装包文件名不安全");
    }
    const path = resolve(this.directory, name);
    if (resolve(this.directory, basename(name)) !== path || !path.startsWith(`${resolve(this.directory)}/`)) {
      throw new UpdateError("INTEGRITY_FAILED", "安装包路径越界");
    }
    return path;
  }
}

function assertMacDmg(version: string, artifact: ManifestArtifact): void {
  if (artifact.platform !== "darwin" || (artifact.arch !== "arm64" && artifact.arch !== "x64")) {
    throw new UpdateError("UNSUPPORTED_PLATFORM", "当前只支持 macOS arm64/x64 更新包");
  }
  if (artifact.name !== `anjing-scribe-${version}-macos-${artifact.arch}.dmg`) {
    throw new UpdateError("INTEGRITY_FAILED", "安装包名称不符合发行契约");
  }
}
