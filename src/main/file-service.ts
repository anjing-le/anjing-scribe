import { createHash, randomUUID } from "node:crypto";
import { readFile, readdir, stat, unlink } from "node:fs/promises";
import { basename, extname, join } from "node:path";

import { BrowserWindow, dialog } from "electron";

import type {
  DocumentRevision,
  MarkdownDocument,
  RecentFile,
  RecoverySnapshot,
  SaveDocumentRequest,
  SaveDocumentResult,
} from "../shared/contracts";
import { atomicWriteFile, pathExists } from "./atomic-file";
import { ServiceError } from "./errors";
import {
  assertAbsolutePath,
  assertBoolean,
  assertIdentifier,
  assertNumber,
  assertRecord,
  assertString,
} from "./validation";

const MAX_DOCUMENT_BYTES = 32 * 1024 * 1024;
const MAX_RECENT_FILES = 16;
const MARKDOWN_EXTENSIONS = new Set([".md", ".markdown", ".mdown", ".mkd", ".txt"]);

interface StoredRecentFile {
  path: string;
  openedAt: string;
}

export class FileService {
  private readonly recoveryDirectory: string;
  private readonly recentFilePath: string;
  private recentWrite = Promise.resolve();
  private readonly recoveryEpochs = new Map<string, number>();
  private readonly recoveryOperations = new Map<string, Promise<void>>();

  constructor(
    userDataPath: string,
    private readonly getWindow: () => BrowserWindow | null,
  ) {
    this.recoveryDirectory = join(userDataPath, "recovery");
    this.recentFilePath = join(userDataPath, "recent-files.json");
  }

  async create(): Promise<MarkdownDocument> {
    return {
      id: randomUUID(),
      path: null,
      title: "未命名",
      content: "",
      lastSavedAt: null,
      recovered: false,
      revision: null,
    };
  }

  async open(request: unknown): Promise<MarkdownDocument> {
    let requestedPath: string | undefined;
    if (request !== undefined) {
      assertRecord(request, "打开文稿参数");
      if (request.path !== undefined) requestedPath = assertAbsolutePath(request.path);
    }

    const path = requestedPath ?? (await this.chooseOpenPath());
    this.assertMarkdownPath(path);
    const fileStat = await stat(path);
    if (!fileStat.isFile()) throw new ServiceError("INVALID_ARGUMENT", "请选择一个 Markdown 文件");
    if (fileStat.size > MAX_DOCUMENT_BYTES) {
      throw new ServiceError("FILE_TOO_LARGE", "文稿超过 32 MB，暂时无法打开", {
        details: { size: fileStat.size, maximum: MAX_DOCUMENT_BYTES },
      });
    }

    const contents = await readFile(path);
    const content = contents.toString("utf8");
    const revision = this.createRevision(contents, fileStat.mtimeMs);
    const openedAt = fileStat.mtime.toISOString();
    // Recent-file metadata is convenient, but must never make a successfully read
    // document look as if opening it failed.
    await this.touchRecent(path, openedAt).catch(() => undefined);
    return {
      id: randomUUID(),
      path,
      title: this.titleFromPath(path),
      content,
      lastSavedAt: openedAt,
      recovered: false,
      revision,
    };
  }

  async save(request: unknown): Promise<SaveDocumentResult> {
    assertRecord(request, "保存文稿参数");
    const id = assertIdentifier(request.id);
    const content = assertString(request.content, "文稿内容", { max: MAX_DOCUMENT_BYTES });
    if (Buffer.byteLength(content, "utf8") > MAX_DOCUMENT_BYTES) {
      throw new ServiceError("FILE_TOO_LARGE", "文稿超过 32 MB，暂时无法保存");
    }
    const saveAs = request.saveAs === undefined ? false : assertBoolean(request.saveAs, "另存为");
    const overwrite = request.overwrite === undefined ? false : assertBoolean(request.overwrite, "覆盖文件");
    const expectedRevision = request.expectedRevision === null
      ? null
      : this.parseRevision(request.expectedRevision, "文件版本");
    const recoveryEpoch = this.parseRecoveryEpoch(request.recoveryEpoch);
    let path = request.path === null ? null : assertAbsolutePath(request.path);
    const choosesNewPath = !path || saveAs;

    if (!path || saveAs) path = await this.chooseSavePath(path);
    if (!extname(path)) path = `${path}.md`;
    this.assertMarkdownPath(path);

    if (!choosesNewPath && !overwrite) {
      if (!expectedRevision) {
        throw new ServiceError("FILE_CONFLICT", "无法确认磁盘文件是否仍是当前版本，请重新载入或明确覆盖", {
          details: { path },
        });
      }
      let actualRevision: DocumentRevision;
      try {
        actualRevision = await this.readRevision(path);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") {
          throw new ServiceError("FILE_CONFLICT", "磁盘文件已被移动或删除，请另存为或明确重新创建", {
            details: { path },
          });
        }
        throw error;
      }
      if (!this.sameContents(expectedRevision, actualRevision)) {
        throw new ServiceError("FILE_CONFLICT", "磁盘文件已被其他应用修改，请重新载入、另存为或明确覆盖", {
          details: { path },
        });
      }
    }

    await atomicWriteFile(path, content);
    const writtenStat = await stat(path);
    const revision = this.createRevision(content, writtenStat.mtimeMs);
    const savedAt = writtenStat.mtime.toISOString();
    // Once the atomic write has completed the save succeeded. Metadata cleanup is
    // best-effort and is retried by later renderer/file-service operations.
    await Promise.all([
      this.touchRecent(path, savedAt).catch(() => undefined),
      this.discardRecovery({ id, recoveryEpoch }).catch(() => undefined),
    ]);
    return { path, title: this.titleFromPath(path), savedAt, revision };
  }

  async recent(): Promise<RecentFile[]> {
    const stored = await this.readRecent();
    return Promise.all(
      stored.map(async (item) => ({
        ...item,
        title: this.titleFromPath(item.path),
        missing: !(await pathExists(item.path)),
      })),
    );
  }

  async writeRecovery(request: unknown): Promise<void> {
    assertRecord(request, "自动恢复参数");
    const id = assertIdentifier(request.id);
    const path = request.path === null ? null : assertAbsolutePath(request.path);
    const title = assertString(request.title, "文稿标题", { max: 256, trim: true });
    const content = assertString(request.content, "文稿内容", { max: MAX_DOCUMENT_BYTES });
    if (Buffer.byteLength(content, "utf8") > MAX_DOCUMENT_BYTES) {
      throw new ServiceError("FILE_TOO_LARGE", "恢复稿超过 32 MB，暂时无法写入");
    }
    const revision = request.revision === null
      ? null
      : this.parseRevision(request.revision, "恢复稿文件版本");
    const recoveryEpoch = this.parseRecoveryEpoch(request.recoveryEpoch);
    const snapshot: RecoverySnapshot = {
      id,
      path,
      title: title || "未命名",
      content,
      updatedAt: new Date().toISOString(),
      revision,
    };
    const currentEpoch = this.recoveryEpochs.get(id) ?? 0;
    if (recoveryEpoch < currentEpoch) return;
    if (recoveryEpoch > currentEpoch) this.recoveryEpochs.set(id, recoveryEpoch);
    await this.enqueueRecovery(id, async () => {
      if ((this.recoveryEpochs.get(id) ?? 0) !== recoveryEpoch) return;
      await atomicWriteFile(this.recoveryPath(id), JSON.stringify(snapshot));
    });
  }

  async recoveries(): Promise<RecoverySnapshot[]> {
    let entries: string[];
    try {
      entries = await readdir(this.recoveryDirectory);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw error;
    }

    const snapshots = await Promise.all(
      entries
        .filter((entry) => entry.endsWith(".json"))
        .map(async (entry): Promise<RecoverySnapshot | null> => {
          try {
            const raw: unknown = JSON.parse(await readFile(join(this.recoveryDirectory, entry), "utf8"));
            return this.parseRecovery(raw);
          } catch {
            // A corrupt recovery entry must not prevent access to the remaining drafts.
            return null;
          }
        }),
    );
    return snapshots
      .filter((snapshot): snapshot is RecoverySnapshot => snapshot !== null)
      .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
  }

  async discardRecovery(request: unknown): Promise<void> {
    assertRecord(request, "丢弃恢复稿参数");
    const id = assertIdentifier(request.id);
    const recoveryEpoch = this.parseRecoveryEpoch(request.recoveryEpoch);
    const currentEpoch = this.recoveryEpochs.get(id) ?? 0;
    if (recoveryEpoch < currentEpoch) return;
    this.recoveryEpochs.set(id, recoveryEpoch);
    await this.enqueueRecovery(id, async () => {
      if ((this.recoveryEpochs.get(id) ?? 0) !== recoveryEpoch) return;
      await unlink(this.recoveryPath(id)).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") throw error;
      });
    });
  }

  private async chooseOpenPath(): Promise<string> {
    const window = this.getWindow();
    const options: Electron.OpenDialogOptions = {
      title: "打开 Markdown 文稿",
      properties: ["openFile"],
      filters: [
        { name: "Markdown", extensions: ["md", "markdown", "mdown", "mkd"] },
        { name: "文本", extensions: ["txt"] },
      ],
    };
    const selection = window
      ? await dialog.showOpenDialog(window, options)
      : await dialog.showOpenDialog(options);
    if (selection.canceled || selection.filePaths.length === 0) {
      throw new ServiceError("CANCELLED", "已取消打开文稿");
    }
    return assertAbsolutePath(selection.filePaths[0]);
  }

  private async chooseSavePath(currentPath: string | null): Promise<string> {
    const window = this.getWindow();
    const options: Electron.SaveDialogOptions = {
      title: "保存 Markdown 文稿",
      defaultPath: currentPath ?? "未命名.md",
      filters: [{ name: "Markdown", extensions: ["md"] }],
      properties: ["createDirectory", "showOverwriteConfirmation"],
    };
    const selection = window
      ? await dialog.showSaveDialog(window, options)
      : await dialog.showSaveDialog(options);
    if (selection.canceled || !selection.filePath) {
      throw new ServiceError("CANCELLED", "已取消保存文稿");
    }
    return assertAbsolutePath(selection.filePath);
  }

  private assertMarkdownPath(path: string): void {
    if (!MARKDOWN_EXTENSIONS.has(extname(path).toLowerCase())) {
      throw new ServiceError("INVALID_ARGUMENT", "仅支持 Markdown 或纯文本文件");
    }
  }

  private titleFromPath(path: string): string {
    return basename(path, extname(path)) || "未命名";
  }

  private recoveryPath(id: string): string {
    return join(this.recoveryDirectory, `${id}.json`);
  }

  private parseRecovery(value: unknown): RecoverySnapshot {
    assertRecord(value, "恢复记录");
    const id = assertIdentifier(value.id);
    return {
      id,
      path: value.path === null ? null : assertAbsolutePath(value.path),
      title: assertString(value.title, "恢复记录标题", { max: 256 }),
      content: assertString(value.content, "恢复记录内容", { max: MAX_DOCUMENT_BYTES }),
      updatedAt: assertString(value.updatedAt, "恢复记录时间", { min: 1, max: 64 }),
      revision: value.revision === undefined || value.revision === null
        ? null
        : this.parseRevision(value.revision, "恢复记录文件版本"),
    };
  }

  private createRevision(contents: string | Uint8Array, modifiedAtMs: number): DocumentRevision {
    const bytes = typeof contents === "string" ? Buffer.from(contents, "utf8") : Buffer.from(contents);
    return {
      modifiedAtMs,
      size: bytes.byteLength,
      sha256: createHash("sha256").update(bytes).digest("hex"),
    };
  }

  private async readRevision(path: string): Promise<DocumentRevision> {
    const contents = await readFile(path);
    const fileStat = await stat(path);
    if (!fileStat.isFile()) throw new ServiceError("FILE_CONFLICT", "磁盘路径不再是文件", { details: { path } });
    return this.createRevision(contents, fileStat.mtimeMs);
  }

  private parseRevision(value: unknown, name: string): DocumentRevision {
    assertRecord(value, name);
    const sha256 = assertString(value.sha256, `${name}摘要`, { min: 64, max: 64, trim: true }).toLowerCase();
    if (!/^[a-f0-9]{64}$/.test(sha256)) {
      throw new ServiceError("INVALID_ARGUMENT", `${name}摘要格式不正确`);
    }
    return {
      modifiedAtMs: assertNumber(value.modifiedAtMs, `${name}修改时间`, {
        min: 0,
        max: Number.MAX_SAFE_INTEGER,
      }),
      size: assertNumber(value.size, `${name}大小`, {
        min: 0,
        max: MAX_DOCUMENT_BYTES,
        integer: true,
      }),
      sha256,
    };
  }

  private parseRecoveryEpoch(value: unknown): number {
    return assertNumber(value, "恢复稿版本", {
      min: 0,
      max: Number.MAX_SAFE_INTEGER,
      integer: true,
    });
  }

  private sameContents(left: DocumentRevision, right: DocumentRevision): boolean {
    return left.size === right.size && left.sha256 === right.sha256;
  }

  private enqueueRecovery(id: string, operation: () => Promise<void>): Promise<void> {
    const previous = this.recoveryOperations.get(id) ?? Promise.resolve();
    const next = previous.catch(() => undefined).then(operation);
    this.recoveryOperations.set(id, next);
    void next.finally(() => {
      if (this.recoveryOperations.get(id) === next) this.recoveryOperations.delete(id);
    }).catch(() => undefined);
    return next;
  }

  private async touchRecent(path: string, openedAt: string): Promise<void> {
    const next = this.recentWrite.catch(() => undefined).then(async () => {
      const previous = await this.readRecent();
      const next: StoredRecentFile[] = [
        { path, openedAt },
        ...previous.filter((item) => item.path !== path),
      ].slice(0, MAX_RECENT_FILES);
      await atomicWriteFile(this.recentFilePath, JSON.stringify({ version: 1, files: next }));
    });
    this.recentWrite = next.catch(() => undefined);
    return next;
  }

  private async readRecent(): Promise<StoredRecentFile[]> {
    try {
      const parsed: unknown = JSON.parse(await readFile(this.recentFilePath, "utf8"));
      if (typeof parsed !== "object" || parsed === null || !("files" in parsed) || !Array.isArray(parsed.files)) return [];
      return parsed.files.flatMap((entry): StoredRecentFile[] => {
        try {
          assertRecord(entry, "最近文件记录");
          return [
            {
              path: assertAbsolutePath(entry.path),
              openedAt: assertString(entry.openedAt, "最近打开时间", { min: 1, max: 64 }),
            },
          ];
        } catch {
          return [];
        }
      });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT" || error instanceof SyntaxError) return [];
      throw error;
    }
  }
}
