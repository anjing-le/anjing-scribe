import { randomUUID } from "node:crypto";

import type {
  AppError,
  UpdateCheckSource,
  UpdateErrorReason,
  UpdateReleaseSummary,
  UpdateStatus,
} from "../../shared/contracts";
import { ServiceError } from "../errors";
import { GitHubReleaseProvider } from "./github-provider";
import { UpdateChecker } from "./update-checker";
import { UpdateStateStore, type PersistedUpdateState } from "./update-state-store";
import { UpdateError, type UpdateCheckResult } from "./types";

const CAPABILITIES = Object.freeze({ check: true as const, download: "unavailable" as const, installation: "manual" as const });

export interface UpdateServiceOptions {
  userDataPath: string;
  appVersion: string;
  platform: string;
  arch: string;
  fetch: typeof globalThis.fetch;
  openExternal: (url: string) => Promise<void>;
  now?: () => number;
  setTimer?: (callback: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clearTimer?: (timer: ReturnType<typeof setTimeout>) => void;
}

export class UpdateService {
  private readonly provider: GitHubReleaseProvider;
  private readonly store: UpdateStateStore;
  private readonly appVersion: string;
  private readonly platform: string;
  private readonly arch: string;
  private readonly openExternal: (url: string) => Promise<void>;
  private readonly now: () => number;
  private readonly setTimer: NonNullable<UpdateServiceOptions["setTimer"]>;
  private readonly clearTimer: NonNullable<UpdateServiceOptions["clearTimer"]>;
  private checker!: UpdateChecker;
  private persisted!: PersistedUpdateState;
  private status: UpdateStatus = { state: "idle", operationId: randomUUID(), capabilities: CAPABILITIES, lastCheckedAt: null };
  private readonly listeners = new Set<(status: UpdateStatus) => void>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private timerEpoch = 0;
  private disposed = false;

  constructor(options: UpdateServiceOptions) {
    this.provider = new GitHubReleaseProvider({ fetch: options.fetch, appVersion: options.appVersion });
    this.store = new UpdateStateStore(options.userDataPath);
    this.appVersion = options.appVersion;
    this.platform = options.platform;
    this.arch = options.arch;
    this.openExternal = options.openExternal;
    this.now = options.now ?? Date.now;
    this.setTimer = options.setTimer ?? setTimeout;
    this.clearTimer = options.clearTimer ?? clearTimeout;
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

  dispose(): void {
    this.disposed = true;
    this.timerEpoch += 1;
    if (this.timer) this.clearTimer(this.timer);
    this.timer = null;
    this.provider.dispose();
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
  } as const;
  const [code, reason] = mapping[updateError.code];
  return { reason, error: { code, message: updateError.message, retryable: updateError.retryable, ...(updateError.details ? { details: updateError.details } : {}) } };
}
