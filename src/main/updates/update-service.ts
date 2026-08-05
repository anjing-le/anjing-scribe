import { randomUUID } from "node:crypto";
import { gt } from "semver";

import type {
  AppError,
  UpdateCheckSource,
  UpdateErrorReason,
  UpdateReleaseSummary,
  UpdateStatus,
} from "../../shared/contracts";
import { ServiceError } from "../errors";
import { ArtifactDownloader } from "./artifact-downloader";
import { GitHubReleaseProvider } from "./github-provider";
import { UpdateChecker } from "./update-checker";
import { UpdateStateStore, type PersistedUpdateState } from "./update-state-store";
import { UpdateError, type ManifestArtifact, type UpdateCheckResult } from "./types";

const CAPABILITIES = Object.freeze({ check: true as const, download: "available" as const, installation: "manual" as const });

export interface UpdateServiceOptions {
  userDataPath: string;
  tempPath: string;
  appVersion: string;
  platform: string;
  arch: string;
  fetch: typeof globalThis.fetch;
  openExternal: (url: string) => Promise<void>;
  openPath: (path: string) => Promise<string>;
  now?: () => number;
  setTimer?: (callback: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clearTimer?: (timer: ReturnType<typeof setTimeout>) => void;
  beforeOpenPath?: () => Promise<void>;
}

export class UpdateService {
  private readonly provider: GitHubReleaseProvider;
  private readonly store: UpdateStateStore;
  private readonly appVersion: string;
  private readonly platform: string;
  private readonly arch: string;
  private readonly openExternal: (url: string) => Promise<void>;
  private readonly openPath: (path: string) => Promise<string>;
  private readonly downloader: ArtifactDownloader;
  private readonly now: () => number;
  private readonly setTimer: NonNullable<UpdateServiceOptions["setTimer"]>;
  private readonly clearTimer: NonNullable<UpdateServiceOptions["clearTimer"]>;
  private readonly beforeOpenPath: () => Promise<void>;
  private checker!: UpdateChecker;
  private persisted!: PersistedUpdateState;
  private status: UpdateStatus = { state: "idle", operationId: randomUUID(), capabilities: CAPABILITIES, lastCheckedAt: null };
  private readonly listeners = new Set<(status: UpdateStatus) => void>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private timerEpoch = 0;
  private disposed = false;
  private downloadController: AbortController | null = null;
  private downloadPromise: Promise<UpdateStatus> | null = null;

  constructor(options: UpdateServiceOptions) {
    this.provider = new GitHubReleaseProvider({ fetch: options.fetch, appVersion: options.appVersion });
    this.store = new UpdateStateStore(options.userDataPath);
    this.appVersion = options.appVersion;
    this.platform = options.platform;
    this.arch = options.arch;
    this.openExternal = options.openExternal;
    this.openPath = options.openPath;
    this.downloader = new ArtifactDownloader({ tempPath: options.tempPath, fetch: options.fetch, appVersion: options.appVersion, now: options.now });
    this.now = options.now ?? Date.now;
    this.setTimer = options.setTimer ?? setTimeout;
    this.clearTimer = options.clearTimer ?? clearTimeout;
    this.beforeOpenPath = options.beforeOpenPath ?? (() => Promise.resolve());
  }

  async initialize(autoCheck: boolean): Promise<void> {
    this.persisted = await this.store.read();
    this.persisted.autoCheck = autoCheck;
    this.createChecker();
    this.status = {
      state: "idle",
      operationId: randomUUID(),
      capabilities: CAPABILITIES,
      lastCheckedAt: this.persisted.cache.checkedAtMs > 0 ? new Date(this.persisted.cache.checkedAtMs).toISOString() : null,
    };
    if (this.persisted.verifiedArtifact) {
      try {
        const record = this.persisted.verifiedArtifact;
        if (!gt(record.version, this.appVersion)) throw new Error("verified artifact is not newer");
        const artifact = this.currentArtifact(record.version);
        const release = this.releaseSummaryFromCache(record.version, artifact);
        if (record.name !== artifact.name || record.size !== artifact.size || record.sha256 !== artifact.sha256) throw new Error("stale verified artifact");
        await this.downloader.reverify(record);
        this.status = { state: "ready-to-install", operationId: randomUUID(), capabilities: CAPABILITIES, release, installation: "manual" };
      } catch {
        await this.downloader.remove(this.persisted.verifiedArtifact);
        delete this.persisted.verifiedArtifact;
      }
    }
    await this.persist();
    if (autoCheck) this.scheduleAutomaticCheck();
  }

  getStatus(): UpdateStatus {
    return structuredClone(this.status);
  }

  onStatus(listener: (status: UpdateStatus) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async setAutoCheck(enabled: boolean): Promise<void> {
    this.persisted.autoCheck = enabled;
    await this.persist();
    if (!enabled && this.timer) {
      this.timerEpoch += 1;
      this.clearTimer(this.timer);
      this.timer = null;
    } else if (enabled && !this.timer) {
      this.scheduleAutomaticCheck();
    }
  }

  async check(source: UpdateCheckSource): Promise<UpdateStatus> {
    this.assertActive();
    const operationId = randomUUID();
    this.publish({ state: "checking", operationId, capabilities: CAPABILITIES, source });
    try {
      const result = await this.checker.check({ force: source === "manual" });
      if (this.disposed || this.status.operationId !== operationId) return this.getStatus();
      this.persisted.cache = this.checker.snapshot();
      const checkedAt = new Date(this.now()).toISOString();
      const next = this.toStatus(result, source, operationId, checkedAt);
      this.publish(next);
      await this.persist();
      return this.getStatus();
    } catch (error) {
      if (this.disposed || this.status.operationId !== operationId) return this.getStatus();
      const mapped = mapUpdateError(error);
      const next: UpdateStatus = {
        state: "error",
        operationId,
        capabilities: CAPABILITIES,
        source,
        failedAt: new Date(this.now()).toISOString(),
        reason: mapped.reason,
        error: mapped.error,
      };
      this.publish(next);
      this.persisted.cache = this.checker.snapshot();
      await this.persist();
      return this.getStatus();
    }
  }

  async defer(version: string): Promise<UpdateStatus> {
    const release = this.assertCurrentRelease(version);
    this.publish({
      state: "idle",
      operationId: randomUUID(),
      capabilities: CAPABILITIES,
      lastCheckedAt: new Date(this.persisted.cache.checkedAtMs).toISOString(),
    });
    void release;
    return this.getStatus();
  }

  async ignore(version: string): Promise<UpdateStatus> {
    const release = this.assertCurrentRelease(version);
    this.persisted.ignoredVersion = version;
    const current = this.status;
    if (current.state !== "available") throw new ServiceError("INVALID_ARGUMENT", "当前没有可忽略的更新");
    this.publish({
      state: "ignored",
      operationId: randomUUID(),
      capabilities: CAPABILITIES,
      source: "manual",
      checkedAt: new Date(this.persisted.cache.checkedAtMs).toISOString(),
      release,
      ignoredVersion: version,
    });
    await this.persist();
    return this.getStatus();
  }

  async openReleasePage(version: string): Promise<void> {
    const release = this.assertCurrentRelease(version);
    await this.openExternal(release.releasePageUrl);
  }

  download(version: string): Promise<UpdateStatus> {
    if (this.downloadPromise) return this.downloadPromise;
    this.downloadPromise = this.performDownload(version).finally(() => {
      this.downloadPromise = null;
      this.downloadController = null;
    });
    return this.downloadPromise;
  }

  async cancelDownload(operationId: string): Promise<UpdateStatus> {
    if (!this.downloadController || this.status.state !== "downloading" || this.status.operationId !== operationId) {
      throw new ServiceError("INVALID_ARGUMENT", "下载操作已经失效");
    }
    this.downloadController.abort();
    return this.downloadPromise ?? this.getStatus();
  }

  async openDownloaded(version: string): Promise<void> {
    this.assertActive();
    if (this.status.state !== "ready-to-install" || this.status.release.version !== version) {
      throw new ServiceError("INVALID_ARGUMENT", "当前没有可安装的已验证更新");
    }
    const record = this.persisted.verifiedArtifact;
    const artifact = this.currentArtifact(version);
    if (!record || record.version !== version || record.name !== artifact.name || record.size !== artifact.size || record.sha256 !== artifact.sha256) {
      throw new ServiceError("UPDATE_INTEGRITY_FAILED", "已下载安装包记录已经失效");
    }
    try {
      await this.downloader.reverify(record);
      await this.beforeOpenPath();
      // Recheck after any UI/main scheduling gap immediately before handing the
      // path to the OS. shell.openPath is path-based, so a same-user attacker
      // can still race after this point; O_NOFOLLOW prevents static symlinks.
      await this.downloader.reverify(record);
    } catch (error) {
      const stale = this.persisted.verifiedArtifact;
      delete this.persisted.verifiedArtifact;
      await this.downloader.remove(stale);
      await this.persist();
      if (error instanceof ServiceError) throw error;
      const mapped = mapUpdateError(error);
      throw new ServiceError(mapped.error.code, mapped.error.message, { retryable: mapped.error.retryable, details: mapped.error.details });
    }
    const errorMessage = await this.openPath(record.path);
    if (errorMessage) throw new ServiceError("UPDATE_DOWNLOAD_FAILED", `无法打开安装包：${errorMessage}`);
  }

  dispose(): void {
    this.disposed = true;
    this.timerEpoch += 1;
    if (this.timer) this.clearTimer(this.timer);
    this.timer = null;
    this.provider.dispose();
    this.downloadController?.abort();
    this.listeners.clear();
  }

  private createChecker(): void {
    this.checker = new UpdateChecker({
      provider: this.provider,
      currentVersion: this.appVersion,
      platform: this.platform,
      arch: this.arch,
      cache: this.persisted.cache,
      now: this.now,
      // Interactive checks must never wait through the long policy backoff.
      // A future background scheduler may perform separate bounded retries.
      retryDelaysMs: [],
    });
  }

  private scheduleAutomaticCheck(): void {
    const epoch = ++this.timerEpoch;
    this.timer = this.setTimer(() => {
      if (epoch !== this.timerEpoch) return;
      this.timer = null;
      if (!this.disposed && this.persisted.autoCheck) void this.check("automatic");
    }, 30_000);
  }

  private toStatus(result: UpdateCheckResult, source: UpdateCheckSource, operationId: string, checkedAt: string): UpdateStatus {
    if (result.status === "up-to-date") return { state: "up-to-date", operationId, capabilities: CAPABILITIES, source, checkedAt };
    const release = summarize(result);
    if (this.persisted.ignoredVersion === release.version) {
      return { state: "ignored", operationId, capabilities: CAPABILITIES, source, checkedAt, release, ignoredVersion: release.version };
    }
    return { state: "available", operationId, capabilities: CAPABILITIES, source, checkedAt, release };
  }

  private assertCurrentRelease(version: string): UpdateReleaseSummary {
    if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) throw new ServiceError("INVALID_ARGUMENT", "更新版本格式不正确");
    if ((this.status.state !== "available" && this.status.state !== "ignored") || this.status.release.version !== version) {
      throw new ServiceError("INVALID_ARGUMENT", "更新版本已经失效，请重新检查");
    }
    return this.status.release;
  }

  private currentArtifact(version: string) {
    const release = this.persisted.cache.release;
    const manifest = this.persisted.cache.manifest;
    if (!release || !manifest || release.version !== version || manifest.version !== version) {
      throw new ServiceError("INVALID_ARGUMENT", "更新版本缓存已经失效，请重新检查");
    }
    const artifact = manifest.artifacts.find((candidate) => candidate.platform === this.platform && candidate.arch === this.arch);
    if (!artifact) throw new ServiceError("UPDATE_ASSET_MISSING", "当前设备没有可用安装包");
    return artifact;
  }

  private releaseSummaryFromCache(version: string, artifact: ManifestArtifact): UpdateReleaseSummary {
    const release = this.persisted.cache.release;
    if (!release || release.version !== version) throw new ServiceError("INVALID_ARGUMENT", "更新版本缓存已经失效");
    return {
      version,
      publishedAt: release.publishedAt,
      notes: release.notes,
      releasePageUrl: release.releaseUrl,
      asset: {
        platform: "macos",
        architecture: artifact.arch,
        name: artifact.name,
        sizeBytes: artifact.size,
      },
    };
  }

  private async performDownload(version: string): Promise<UpdateStatus> {
    this.assertActive();
    const release = this.assertCurrentRelease(version);
    const artifact = this.currentArtifact(version);
    const operationId = randomUUID();
    const controller = new AbortController();
    this.downloadController = controller;
    let lastProgressAt = 0;
    this.publish({ state: "downloading", operationId, capabilities: CAPABILITIES, release, receivedBytes: 0, totalBytes: artifact.size });
    try {
      await this.downloader.remove(this.persisted.verifiedArtifact);
      delete this.persisted.verifiedArtifact;
      const verified = await this.downloader.download(version, artifact, controller.signal, (received) => {
        const now = this.now();
        if (received !== artifact.size && now - lastProgressAt < 100) return;
        lastProgressAt = now;
        if (!this.disposed && this.status.operationId === operationId) {
          this.publish({ state: "downloading", operationId, capabilities: CAPABILITIES, release, receivedBytes: received, totalBytes: artifact.size });
        }
      });
      if (this.disposed || this.status.operationId !== operationId) return this.getStatus();
      this.publish({ state: "verifying", operationId, capabilities: CAPABILITIES, release });
      this.persisted.verifiedArtifact = verified;
      await this.persist();
      this.publish({ state: "ready-to-install", operationId, capabilities: CAPABILITIES, release, installation: "manual" });
      return this.getStatus();
    } catch (error) {
      if (this.disposed || this.status.operationId !== operationId) return this.getStatus();
      if (error instanceof UpdateError && error.code === "CANCELLED") {
        this.publish({ state: "available", operationId: randomUUID(), capabilities: CAPABILITIES, source: "manual", checkedAt: new Date(this.persisted.cache.checkedAtMs).toISOString(), release });
        return this.getStatus();
      }
      const mapped = mapUpdateError(error);
      this.publish({ state: "error", operationId, capabilities: CAPABILITIES, source: "download", failedAt: new Date(this.now()).toISOString(), reason: mapped.reason, error: mapped.error });
      return this.getStatus();
    }
  }

  private publish(status: UpdateStatus): void {
    if (this.disposed) return;
    this.status = status;
    for (const listener of this.listeners) listener(this.getStatus());
  }

  private async persist(): Promise<void> {
    try {
      await this.store.write(this.persisted);
    } catch {
      // Update metadata must never make writing unavailable.
    }
  }

  private assertActive(): void {
    if (this.disposed) throw new ServiceError("INTERNAL_ERROR", "更新服务已经停止");
  }
}

function summarize(result: Extract<UpdateCheckResult, { status: "available" }>): UpdateReleaseSummary {
  return {
    version: result.update.version,
    publishedAt: result.update.publishedAt,
    notes: result.update.notes,
    releasePageUrl: result.update.releaseUrl,
    asset: {
      platform: result.update.artifact.platform === "darwin" ? "macos" : "windows",
      architecture: result.update.artifact.arch,
      name: result.update.artifact.name,
      sizeBytes: result.update.artifact.size,
    },
  };
}

function mapUpdateError(error: unknown): { reason: UpdateErrorReason; error: AppError & { code: import("../../shared/contracts").UpdateErrorCode } } {
  const updateError = error instanceof UpdateError ? error : new UpdateError("NETWORK_ERROR", "检查更新失败", { retryable: true, cause: error });
  const mapping = {
    NETWORK_ERROR: ["NETWORK_ERROR", "offline"],
    TIMEOUT: ["NETWORK_ERROR", "offline"],
    RATE_LIMITED: ["UPDATE_RATE_LIMITED", "rate-limited"],
    RELEASE_INVALID: ["UPDATE_SCHEMA_INVALID", "invalid-release"],
    MANIFEST_INVALID: ["UPDATE_SCHEMA_INVALID", "invalid-release"],
    ASSET_MISSING: ["UPDATE_ASSET_MISSING", "asset-missing"],
    UNSUPPORTED_PLATFORM: ["UNSUPPORTED_PLATFORM", "unsupported-platform"],
    CANCELLED: ["UPDATE_DOWNLOAD_FAILED", "download-failed"],
    DOWNLOAD_FAILED: ["UPDATE_DOWNLOAD_FAILED", "download-failed"],
    INTEGRITY_FAILED: ["UPDATE_INTEGRITY_FAILED", "integrity-failed"],
    IO_ERROR: ["UPDATE_DOWNLOAD_FAILED", "download-failed"],
  } as const;
  const [code, reason] = mapping[updateError.code];
  return { reason, error: { code, message: updateError.message, retryable: updateError.retryable, ...(updateError.details ? { details: updateError.details } : {}) } };
}
