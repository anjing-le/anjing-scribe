import { findManifestAsset, parseReleaseManifest, parseStableRelease } from "./parser";
import { UPDATE_REPOSITORY, UpdateError, type ReleaseManifest, type StableRelease } from "./types";

const API_URL = `https://api.github.com/repos/${UPDATE_REPOSITORY.owner}/${UPDATE_REPOSITORY.repo}/releases/latest`;
const DEFAULT_MAX_RESPONSE_BYTES = 1024 * 1024;
const MAX_REDIRECTS = 5;
const RELEASE_ASSET_HOSTS = new Set(["github.com", "release-assets.githubusercontent.com"]);

export interface ProviderResult {
  notModified: boolean;
  etag?: string;
  rateLimitResetAtMs?: number;
  release?: StableRelease;
  manifest?: ReleaseManifest;
}

export interface GitHubReleaseProviderOptions {
  fetch: typeof globalThis.fetch;
  appVersion: string;
  timeoutMs?: number;
  maxResponseBytes?: number;
}

export class GitHubReleaseProvider {
  private readonly fetchImpl: typeof globalThis.fetch;
  private readonly timeoutMs: number;
  private readonly maxResponseBytes: number;
  private readonly headers: Record<string, string>;
  private readonly activeControllers = new Set<AbortController>();

  constructor(options: GitHubReleaseProviderOptions) {
    this.fetchImpl = options.fetch;
    this.timeoutMs = options.timeoutMs ?? 15_000;
    this.maxResponseBytes = options.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES;
    this.headers = {
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": `anjing-scribe/${options.appVersion}`,
    };
  }

  async fetchLatest(etag?: string): Promise<ProviderResult> {
    const releaseResponse = await this.request(API_URL, "api", etag ? { "If-None-Match": etag } : undefined);
    const responseEtag = releaseResponse.headers.get("etag") ?? undefined;
    const resetAt = parseRateLimitReset(releaseResponse.headers);
    if (releaseResponse.status === 304) return { notModified: true, etag: responseEtag ?? etag, rateLimitResetAtMs: resetAt };
    await assertSuccess(releaseResponse, resetAt);
    const release = parseStableRelease(await readJsonLimited(releaseResponse, this.maxResponseBytes));
    const manifestAsset = findManifestAsset(release);
    const manifestResponse = await this.request(manifestAsset.downloadUrl, "release-asset");
    await assertSuccess(manifestResponse, parseRateLimitReset(manifestResponse.headers));
    const manifest = parseReleaseManifest(await readJsonLimited(manifestResponse, this.maxResponseBytes), release);
    return { notModified: false, etag: responseEtag, rateLimitResetAtMs: resetAt, release, manifest };
  }

  dispose(): void {
    for (const controller of this.activeControllers) controller.abort();
    this.activeControllers.clear();
  }

  private async request(
    url: string,
    purpose: "api" | "release-asset",
    additionalHeaders?: Record<string, string>,
  ): Promise<Response> {
    const controller = new AbortController();
    this.activeControllers.add(controller);
    const timeout = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      let currentUrl = validateInitialUrl(url, purpose);
      const visited = new Set<string>();
      for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects += 1) {
        if (visited.has(currentUrl)) throw new UpdateError("NETWORK_ERROR", "更新地址出现循环跳转");
        visited.add(currentUrl);
        const sameOriginAsInitial = new URL(currentUrl).origin === new URL(url).origin;
        const response = await this.fetchImpl(currentUrl, {
          method: "GET",
          // Never forward conditional or API-specific headers across origins.
          headers: sameOriginAsInitial ? { ...this.headers, ...additionalHeaders } : { "User-Agent": this.headers["User-Agent"]! },
          redirect: "manual",
          signal: controller.signal,
        });
        if (!isRedirect(response.status)) {
          validateHopUrl(currentUrl, purpose, redirects > 0);
          return response;
        }
        if (redirects === MAX_REDIRECTS) throw new UpdateError("NETWORK_ERROR", "更新地址跳转次数过多");
        const location = response.headers.get("location");
        if (!location) throw new UpdateError("NETWORK_ERROR", "更新地址跳转缺少 Location");
        if (!/^https:\/\//i.test(location)) {
          throw new UpdateError("NETWORK_ERROR", "更新地址不接受相对或非 HTTPS 跳转");
        }
        currentUrl = validateHopUrl(location, purpose, true);
      }
      throw new UpdateError("NETWORK_ERROR", "更新地址跳转次数过多");
    } catch (error) {
      if (error instanceof UpdateError) throw error;
      if (controller.signal.aborted || (error instanceof Error && error.name === "AbortError")) {
        throw new UpdateError("TIMEOUT", "检查更新超时", { retryable: true, cause: error });
      }
      throw new UpdateError("NETWORK_ERROR", "暂时无法连接更新服务", { retryable: true, cause: error });
    } finally {
      clearTimeout(timeout);
      this.activeControllers.delete(controller);
    }
  }
}

function isRedirect(status: number): boolean {
  return status === 301 || status === 302 || status === 303 || status === 307 || status === 308;
}

function validateInitialUrl(raw: string, purpose: "api" | "release-asset"): string {
  const url = validateSecureUrl(raw);
  if (purpose === "api") {
    if (url.href !== API_URL) throw new UpdateError("NETWORK_ERROR", "更新 API 地址不受信任");
  } else if (
    url.hostname !== "github.com" ||
    !url.pathname.startsWith(`/${UPDATE_REPOSITORY.owner}/${UPDATE_REPOSITORY.repo}/releases/download/`)
  ) {
    throw new UpdateError("NETWORK_ERROR", "Release 资产地址不受信任");
  }
  return url.href;
}

function validateHopUrl(raw: string, purpose: "api" | "release-asset", redirected: boolean): string {
  const url = validateSecureUrl(raw);
  if (purpose === "api") {
    if (url.href !== API_URL) throw new UpdateError("NETWORK_ERROR", "更新 API 不允许跳转到其他地址");
    return url.href;
  }
  if (!RELEASE_ASSET_HOSTS.has(url.hostname)) throw new UpdateError("NETWORK_ERROR", "Release 资产跳转主机不受信任");
  if (url.hostname === "github.com") {
    if (redirected || !url.pathname.startsWith(`/${UPDATE_REPOSITORY.owner}/${UPDATE_REPOSITORY.repo}/releases/download/`)) {
      throw new UpdateError("NETWORK_ERROR", "Release 资产跳转路径不受信任");
    }
  } else if (!redirected || !url.pathname.startsWith("/github-production-release-asset/")) {
    throw new UpdateError("NETWORK_ERROR", "Release 资产 CDN 路径不受信任");
  }
  return url.href;
}

function validateSecureUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch (error) {
    throw new UpdateError("NETWORK_ERROR", "更新地址格式不正确", { cause: error });
  }
  if (url.protocol !== "https:" || url.username || url.password || url.port !== "") {
    throw new UpdateError("NETWORK_ERROR", "更新地址必须是无用户信息、默认端口的 HTTPS 地址");
  }
  if (url.hash) throw new UpdateError("NETWORK_ERROR", "更新地址不能包含片段");
  return url;
}

export async function fetchReleaseAssetResponse(
  fetchImpl: typeof globalThis.fetch,
  rawUrl: string,
  signal: AbortSignal,
  userAgent: string,
): Promise<Response> {
  let currentUrl = validateInitialUrl(rawUrl, "release-asset");
  const visited = new Set<string>();
  for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects += 1) {
    if (visited.has(currentUrl)) throw new UpdateError("DOWNLOAD_FAILED", "下载地址出现循环跳转");
    visited.add(currentUrl);
    let response: Response;
    try {
      response = await fetchImpl(currentUrl, {
        method: "GET",
        headers: { "User-Agent": userAgent },
        redirect: "manual",
        signal,
      });
    } catch (error) {
      if (signal.aborted) throw new UpdateError("CANCELLED", "已取消下载", { cause: error });
      throw new UpdateError("DOWNLOAD_FAILED", "下载安装包时网络连接失败", { retryable: true, cause: error });
    }
    if (!isRedirect(response.status)) {
      validateHopUrl(currentUrl, "release-asset", redirects > 0);
      return response;
    }
    if (redirects === MAX_REDIRECTS) throw new UpdateError("DOWNLOAD_FAILED", "下载地址跳转次数过多");
    const location = response.headers.get("location");
    if (!location || !/^https:\/\//i.test(location)) {
      throw new UpdateError("DOWNLOAD_FAILED", "下载地址包含不安全的跳转");
    }
    currentUrl = validateHopUrl(location, "release-asset", true);
  }
  throw new UpdateError("DOWNLOAD_FAILED", "下载地址跳转次数过多");
}

async function assertSuccess(response: Response, resetAt?: number): Promise<void> {
  if (response.status === 403 || response.status === 429) {
    const retryAfter = response.headers.get("retry-after");
    const retryAtMs = retryAfter && /^\d+$/.test(retryAfter)
      ? Date.now() + Number(retryAfter) * 1000
      : resetAt;
    throw new UpdateError("RATE_LIMITED", "更新服务请求过于频繁，请稍后再试", {
      retryable: true,
      details: retryAtMs ? { retryAtMs } : undefined,
    });
  }
  if (!response.ok) {
    throw new UpdateError("NETWORK_ERROR", `更新服务返回 HTTP ${response.status}`, {
      retryable: response.status >= 500,
      details: { status: response.status },
    });
  }
}

function parseRateLimitReset(headers: Headers): number | undefined {
  const value = headers.get("x-ratelimit-reset");
  return value && /^\d+$/.test(value) ? Number(value) * 1000 : undefined;
}

async function readJsonLimited(response: Response, limit: number): Promise<unknown> {
  const declared = response.headers.get("content-length");
  if (declared && /^\d+$/.test(declared) && Number(declared) > limit) {
    throw new UpdateError("RELEASE_INVALID", "更新响应超过大小限制");
  }
  if (!response.body) throw new UpdateError("RELEASE_INVALID", "更新响应为空");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      throw new UpdateError("RELEASE_INVALID", "更新响应超过大小限制");
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch (error) {
    throw new UpdateError("RELEASE_INVALID", "更新响应不是有效 JSON", { cause: error });
  }
}
