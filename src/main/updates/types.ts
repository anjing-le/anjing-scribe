export const UPDATE_REPOSITORY = Object.freeze({ owner: "anjing-le", repo: "anjing-scribe" });
export const RELEASE_MANIFEST_NAME = "release-manifest-v1.json";

export type UpdatePlatform = "darwin" | "win32";
export type UpdateArchitecture = "arm64" | "x64";

export type UpdateErrorCode =
  | "CANCELLED"
  | "DOWNLOAD_FAILED"
  | "INTEGRITY_FAILED"
  | "IO_ERROR"
  | "NETWORK_ERROR"
  | "TIMEOUT"
  | "RATE_LIMITED"
  | "RELEASE_INVALID"
  | "MANIFEST_INVALID"
  | "ASSET_MISSING"
  | "UNSUPPORTED_PLATFORM";

export class UpdateError extends Error {
  readonly code: UpdateErrorCode;
  readonly retryable: boolean;
  readonly details?: Record<string, string | number | boolean>;

  constructor(
    code: UpdateErrorCode,
    message: string,
    options: { retryable?: boolean; details?: Record<string, string | number | boolean>; cause?: unknown } = {},
  ) {
    super(message, { cause: options.cause });
    this.name = "UpdateError";
    this.code = code;
    this.retryable = options.retryable ?? false;
    this.details = options.details;
  }
}

export interface GitHubReleaseAsset {
  name: string;
  size: number;
  downloadUrl: string;
  digest: string | null;
}

export interface StableRelease {
  version: string;
  tagName: string;
  releaseUrl: string;
  publishedAt: string;
  notes: string;
  assets: GitHubReleaseAsset[];
}

export interface ManifestArtifact {
  platform: UpdatePlatform;
  arch: UpdateArchitecture;
  name: string;
  size: number;
  sha256: string;
  downloadUrl: string;
}

export interface ReleaseManifest {
  schemaVersion: 1;
  version: string;
  publishedAt: string;
  releaseUrl: string;
  artifacts: ManifestArtifact[];
}

export interface AvailableUpdate {
  version: string;
  releaseUrl: string;
  publishedAt: string;
  notes: string;
  artifact: ManifestArtifact;
}

export type UpdateCheckResult =
  | { status: "available"; update: AvailableUpdate; source: "network" | "cache" }
  | { status: "up-to-date"; latestVersion: string; source: "network" | "cache" };

export interface UpdateCache {
  checkedAtMs: number;
  etag?: string;
  rateLimitResetAtMs?: number;
  release?: StableRelease;
  manifest?: ReleaseManifest;
}
