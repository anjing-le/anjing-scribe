import { clean, prerelease, valid } from "semver";

import {
  RELEASE_MANIFEST_NAME,
  UPDATE_REPOSITORY,
  UpdateError,
  type GitHubReleaseAsset,
  type ManifestArtifact,
  type ReleaseManifest,
  type StableRelease,
  type UpdateArchitecture,
  type UpdatePlatform,
} from "./types";

const SHA256 = /^[a-f0-9]{64}$/;
const PLATFORMS: readonly UpdatePlatform[] = ["darwin", "win32"];
const ARCHITECTURES: readonly UpdateArchitecture[] = ["arm64", "x64"];

function record(value: unknown, label: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new UpdateError("RELEASE_INVALID", `${label} 格式不正确`);
  }
  return value as Record<string, unknown>;
}

function string(value: unknown, label: string, max = 16_384): string {
  if (typeof value !== "string" || value.length === 0 || value.length > max) {
    throw new UpdateError("RELEASE_INVALID", `${label} 格式不正确`);
  }
  return value;
}

function integer(value: unknown, label: string): number {
  if (!Number.isSafeInteger(value) || (value as number) < 0) {
    throw new UpdateError("RELEASE_INVALID", `${label} 格式不正确`);
  }
  return value as number;
}

function exactVersion(tagName: string): string {
  if (!/^v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(tagName)) {
    throw new UpdateError("RELEASE_INVALID", "Release Tag 必须使用 vX.Y.Z 格式");
  }
  const version = clean(tagName);
  if (!version || !valid(version) || tagName !== `v${version}`) {
    throw new UpdateError("RELEASE_INVALID", "Release Tag 不是规范的语义化版本");
  }
  if (prerelease(version) !== null) {
    throw new UpdateError("RELEASE_INVALID", "稳定通道不接受预发布版本 Tag");
  }
  return version;
}

function expectedReleaseUrl(tagName: string): string {
  return `https://github.com/${UPDATE_REPOSITORY.owner}/${UPDATE_REPOSITORY.repo}/releases/tag/${tagName}`;
}

function expectedDownloadUrl(tagName: string, name: string): string {
  return `https://github.com/${UPDATE_REPOSITORY.owner}/${UPDATE_REPOSITORY.repo}/releases/download/${tagName}/${name}`;
}

export function parseStableRelease(value: unknown): StableRelease {
  const input = record(value, "GitHub Release");
  if (input.draft !== false || input.prerelease !== false) {
    throw new UpdateError("RELEASE_INVALID", "只支持已发布的稳定 Release");
  }
  const tagName = string(input.tag_name, "Release Tag", 128);
  const version = exactVersion(tagName);
  const releaseUrl = string(input.html_url, "Release URL", 2048);
  if (releaseUrl !== expectedReleaseUrl(tagName)) {
    throw new UpdateError("RELEASE_INVALID", "Release URL 与固定仓库或 Tag 不一致");
  }
  const publishedAt = string(input.published_at, "发布日期", 64);
  if (!Number.isFinite(Date.parse(publishedAt))) throw new UpdateError("RELEASE_INVALID", "发布日期无效");
  if (typeof input.body !== "string" || input.body.length > 200_000) {
    throw new UpdateError("RELEASE_INVALID", "更新说明格式不正确");
  }
  if (!Array.isArray(input.assets) || input.assets.length > 100) {
    throw new UpdateError("RELEASE_INVALID", "Release 资产格式不正确");
  }
  const assets: GitHubReleaseAsset[] = input.assets.map((raw, index) => {
    const asset = record(raw, `Release 资产 ${index + 1}`);
    const name = string(asset.name, "资产名称", 256);
    const downloadUrl = string(asset.browser_download_url, "资产下载地址", 2048);
    if (downloadUrl !== expectedDownloadUrl(tagName, name)) {
      throw new UpdateError("RELEASE_INVALID", "资产下载地址与固定仓库、Tag 或名称不一致");
    }
    if (asset.digest !== null && asset.digest !== undefined && typeof asset.digest !== "string") {
      throw new UpdateError("RELEASE_INVALID", "资产摘要格式不正确");
    }
    return { name, size: integer(asset.size, "资产大小"), downloadUrl, digest: (asset.digest as string | null) ?? null };
  });
  if (new Set(assets.map((asset) => asset.name)).size !== assets.length) {
    throw new UpdateError("RELEASE_INVALID", "Release 包含重复资产名称");
  }
  return { version, tagName, releaseUrl, publishedAt, notes: input.body, assets };
}

export function parseReleaseManifest(value: unknown, release: StableRelease): ReleaseManifest {
  let input: Record<string, unknown>;
  try {
    input = record(value, "更新清单");
  } catch (error) {
    throw manifestError(error);
  }
  try {
    const exactKeys = ["schemaVersion", "version", "releaseUrl", "artifacts"];
    const actualKeys = Object.keys(input).sort();
    if (actualKeys.length !== exactKeys.length || actualKeys.some((key, index) => key !== [...exactKeys].sort()[index])) {
      throw new Error("unknown or missing manifest fields");
    }
    if (input.schemaVersion !== 1) throw new Error("schemaVersion");
    const version = string(input.version, "清单版本", 128);
    if (!valid(version) || version !== release.version) throw new Error("version");
    const releaseUrl = string(input.releaseUrl, "清单 Release URL", 2048);
    if (releaseUrl !== release.releaseUrl) throw new Error("releaseUrl");
    if (!Array.isArray(input.artifacts) || input.artifacts.length === 0 || input.artifacts.length > 20) {
      throw new Error("artifacts");
    }
    const artifacts: ManifestArtifact[] = input.artifacts.map((raw) => parseManifestArtifact(raw, release));
    const keys = artifacts.map((artifact) => `${artifact.platform}:${artifact.arch}`);
    if (new Set(keys).size !== keys.length || new Set(artifacts.map((artifact) => artifact.name)).size !== artifacts.length) {
      throw new Error("duplicate artifacts");
    }
    return { schemaVersion: 1, version, releaseUrl, artifacts };
  } catch (error) {
    throw manifestError(error);
  }
}

function parseManifestArtifact(raw: unknown, release: StableRelease): ManifestArtifact {
  const input = record(raw, "清单资产");
  const platform = string(input.platform, "平台", 16) as UpdatePlatform;
  const arch = string(input.arch, "架构", 16) as UpdateArchitecture;
  if (!PLATFORMS.includes(platform) || !ARCHITECTURES.includes(arch)) throw new Error("platform/arch");
  const name = string(input.name, "资产名称", 256);
  const expectedName = platform === "darwin"
    ? `anjing-scribe-${release.version}-macos-${arch}.dmg`
    : `anjing-scribe-${release.version}-windows-${arch}.exe`;
  if (name !== expectedName) throw new Error("artifact name mismatch");
  const size = integer(input.size, "资产大小");
  const sha256 = string(input.sha256, "SHA-256", 64);
  if (!SHA256.test(sha256)) throw new Error("sha256");
  const downloadUrl = string(input.downloadUrl, "下载地址", 2048);
  if (downloadUrl !== expectedDownloadUrl(release.tagName, name)) throw new Error("downloadUrl");
  const releaseAsset = release.assets.find((asset) => asset.name === name);
  if (!releaseAsset || releaseAsset.size !== size || releaseAsset.downloadUrl !== downloadUrl) throw new Error("release asset mismatch");
  if (releaseAsset.digest !== null && releaseAsset.digest !== `sha256:${sha256}`) throw new Error("digest mismatch");
  return { platform, arch, name, size, sha256, downloadUrl };
}

export function findManifestAsset(release: StableRelease): GitHubReleaseAsset {
  const asset = release.assets.find((candidate) => candidate.name === RELEASE_MANIFEST_NAME);
  if (!asset) throw new UpdateError("ASSET_MISSING", "Release 缺少更新清单");
  return asset;
}

export function selectArtifact(
  manifest: ReleaseManifest,
  platform: string,
  arch: string,
): ManifestArtifact {
  if (!PLATFORMS.includes(platform as UpdatePlatform) || !ARCHITECTURES.includes(arch as UpdateArchitecture)) {
    throw new UpdateError("UNSUPPORTED_PLATFORM", "当前平台或架构尚不支持更新", { details: { platform, arch } });
  }
  const artifact = manifest.artifacts.find((item) => item.platform === platform && item.arch === arch);
  if (!artifact) throw new UpdateError("ASSET_MISSING", "Release 没有适合当前设备的安装包", { details: { platform, arch } });
  return artifact;
}

function manifestError(cause: unknown): UpdateError {
  if (cause instanceof UpdateError && cause.code === "MANIFEST_INVALID") return cause;
  return new UpdateError("MANIFEST_INVALID", "更新清单与 Release 不一致", { cause });
}
