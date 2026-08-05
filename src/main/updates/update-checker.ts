import { compare, valid } from "semver";

import { selectArtifact } from "./parser";
import type { GitHubReleaseProvider } from "./github-provider";
import {
  UpdateError,
  type UpdateCache,
  type UpdateCheckResult,
  type UpdatePlatform,
  type UpdateArchitecture,
} from "./types";

export interface UpdateCheckerOptions {
  provider: Pick<GitHubReleaseProvider, "fetchLatest">;
  currentVersion: string;
  platform: UpdatePlatform | string;
  arch: UpdateArchitecture | string;
  cache?: UpdateCache;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  ttlMs?: number;
  retryDelaysMs?: readonly number[];
}

export class UpdateChecker {
  private readonly provider: Pick<GitHubReleaseProvider, "fetchLatest">;
  private readonly currentVersion: string;
  private readonly platform: string;
  private readonly arch: string;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly ttlMs: number;
  private readonly retryDelaysMs: readonly number[];
  private cache: UpdateCache;
  private inFlight: Promise<UpdateCheckResult> | null = null;

  constructor(options: UpdateCheckerOptions) {
    if (!valid(options.currentVersion)) throw new UpdateError("RELEASE_INVALID", "当前应用版本无效");
    this.provider = options.provider;
    this.currentVersion = options.currentVersion;
    this.platform = options.platform;
    this.arch = options.arch;
    this.cache = options.cache ?? { checkedAtMs: 0 };
    this.now = options.now ?? Date.now;
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.ttlMs = options.ttlMs ?? 24 * 60 * 60 * 1000;
    this.retryDelaysMs = options.retryDelaysMs ?? [60_000, 5 * 60_000, 30 * 60_000];
  }

  check(options: { force?: boolean } = {}): Promise<UpdateCheckResult> {
    if (this.inFlight) return this.inFlight;
    this.inFlight = this.performCheck(options.force ?? false).finally(() => {
      this.inFlight = null;
    });
    return this.inFlight;
  }

  snapshot(): UpdateCache {
    return structuredClone(this.cache);
  }

  private async performCheck(force: boolean): Promise<UpdateCheckResult> {
    const now = this.now();
    if (this.cache.rateLimitResetAtMs && now < this.cache.rateLimitResetAtMs) {
      throw new UpdateError("RATE_LIMITED", "更新服务仍在限流，请稍后再试", {
        retryable: true,
        details: { retryAtMs: this.cache.rateLimitResetAtMs },
      });
    }
    if (!force && now - this.cache.checkedAtMs < this.ttlMs && this.cache.release && this.cache.manifest) {
      return this.evaluate(this.cache.release, this.cache.manifest, "cache");
    }

    let lastError: unknown;
    for (let attempt = 0; attempt <= this.retryDelaysMs.length; attempt += 1) {
      try {
        const result = await this.provider.fetchLatest(this.cache.etag);
        if (result.notModified) {
          if (!this.cache.release || !this.cache.manifest) {
            throw new UpdateError("RELEASE_INVALID", "服务器返回未修改，但本地没有可用缓存");
          }
          const cachedRelease = this.cache.release;
          const cachedManifest = this.cache.manifest;
          this.cache = { ...this.cache, checkedAtMs: this.now(), etag: result.etag ?? this.cache.etag };
          return this.evaluate(cachedRelease, cachedManifest, "cache");
        }
        if (!result.release || !result.manifest) throw new UpdateError("RELEASE_INVALID", "更新响应缺少 Release 数据");
        this.cache = {
          checkedAtMs: this.now(),
          ...(result.etag ? { etag: result.etag } : {}),
          ...(result.rateLimitResetAtMs ? { rateLimitResetAtMs: result.rateLimitResetAtMs } : {}),
          release: result.release,
          manifest: result.manifest,
        };
        return this.evaluate(result.release, result.manifest, "network");
      } catch (error) {
        lastError = error;
        if (error instanceof UpdateError && error.code === "RATE_LIMITED") {
          const retryAtMs = error.details?.retryAtMs;
          if (typeof retryAtMs === "number") this.cache.rateLimitResetAtMs = retryAtMs;
          throw error;
        }
        if (!(error instanceof UpdateError) || !error.retryable || attempt === this.retryDelaysMs.length) throw error;
        await this.sleep(this.retryDelaysMs[attempt]!);
      }
    }
    throw lastError;
  }

  private evaluate(
    release: NonNullable<UpdateCache["release"]>,
    manifest: NonNullable<UpdateCache["manifest"]>,
    source: "network" | "cache",
  ): UpdateCheckResult {
    if (compare(release.version, this.currentVersion) <= 0) {
      return { status: "up-to-date", latestVersion: release.version, source };
    }
    const artifact = selectArtifact(manifest, this.platform, this.arch);
    return {
      status: "available",
      source,
      update: {
        version: release.version,
        releaseUrl: release.releaseUrl,
        publishedAt: release.publishedAt,
        notes: release.notes,
        artifact,
      },
    };
  }
}
