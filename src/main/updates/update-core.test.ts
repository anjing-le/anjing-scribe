import { describe, expect, it, vi } from "vitest";

import { GitHubReleaseProvider, type ProviderResult } from "./github-provider";
import { parseReleaseManifest, parseStableRelease, selectArtifact } from "./parser";
import { UpdateChecker } from "./update-checker";
import { UpdateError, type ReleaseManifest, type StableRelease } from "./types";

const sha = "a".repeat(64);
const releaseUrl = "https://github.com/anjing-le/anjing-scribe/releases/tag/v0.2.0";
const dmgName = "anjing-scribe-0.2.0-macos-arm64.dmg";
const dmgUrl = `https://github.com/anjing-le/anjing-scribe/releases/download/v0.2.0/${dmgName}`;
const manifestUrl = "https://github.com/anjing-le/anjing-scribe/releases/download/v0.2.0/release-manifest-v1.json";

function githubRelease(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    tag_name: "v0.2.0",
    html_url: releaseUrl,
    published_at: "2026-08-05T12:00:00Z",
    body: "## 更新\n\n更安静。",
    draft: false,
    prerelease: false,
    assets: [
      { name: dmgName, size: 42, browser_download_url: dmgUrl, digest: `sha256:${sha}` },
      { name: "release-manifest-v1.json", size: 500, browser_download_url: manifestUrl, digest: null },
    ],
    ...overrides,
  };
}

function manifest(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schemaVersion: 1,
    version: "0.2.0",
    releaseUrl,
    artifacts: [{ platform: "darwin", arch: "arm64", name: dmgName, size: 42, sha256: sha, downloadUrl: dmgUrl }],
    ...overrides,
  };
}

function parsed(): { release: StableRelease; manifest: ReleaseManifest } {
  const release = parseStableRelease(githubRelease());
  return { release, manifest: parseReleaseManifest(manifest(), release) };
}

function jsonResponse(value: unknown, init: ResponseInit = {}): Response {
  return new Response(JSON.stringify(value), { status: 200, ...init });
}

describe("release parser", () => {
  it("parses a stable release and selects an exact platform asset", () => {
    const { release, manifest: parsedManifest } = parsed();
    expect(release.version).toBe("0.2.0");
    expect(selectArtifact(parsedManifest, "darwin", "arm64").name).toBe(dmgName);
  });

  it.each([
    ["draft", { draft: true }],
    ["prerelease", { prerelease: true }],
    ["prerelease tag", { tag_name: "v0.2.0-beta.1", html_url: "https://github.com/anjing-le/anjing-scribe/releases/tag/v0.2.0-beta.1" }],
    ["malformed", { assets: "wrong" }],
    ["tag mismatch", { tag_name: "v0.2.1" }],
  ])("rejects %s releases", (_label, overrides) => {
    expect(() => parseStableRelease(githubRelease(overrides))).toThrow(UpdateError);
  });

  it.each([
    ["version mismatch", { version: "0.2.1" }],
    ["tag URL mismatch", { releaseUrl: "https://github.com/anjing-le/anjing-scribe/releases/tag/v0.2.1" }],
    ["asset mismatch", { artifacts: [{ platform: "darwin", arch: "arm64", name: dmgName, size: 43, sha256: sha, downloadUrl: dmgUrl }] }],
    ["malformed hash", { artifacts: [{ platform: "darwin", arch: "arm64", name: dmgName, size: 42, sha256: "bad", downloadUrl: dmgUrl }] }],
    ["obsolete publishedAt field", { publishedAt: "2026-08-05T12:00:00Z" }],
  ])("rejects manifests with %s", (_label, overrides) => {
    const release = parseStableRelease(githubRelease());
    expect(() => parseReleaseManifest(manifest(overrides), release)).toThrowError(expect.objectContaining({ code: "MANIFEST_INVALID" }));
  });

  it("uses GitHub published_at independently from the draft-first manifest", () => {
    const release = parseStableRelease(githubRelease({ published_at: "2026-09-01T08:00:00Z" }));
    const parsedManifest = parseReleaseManifest(manifest(), release);
    expect(parsedManifest).not.toHaveProperty("publishedAt");
    expect(release.publishedAt).toBe("2026-09-01T08:00:00Z");
  });

  it("rejects an unknown architecture", () => {
    expect(() => selectArtifact(parsed().manifest, "darwin", "riscv64")).toThrowError(
      expect.objectContaining({ code: "UNSUPPORTED_PLATFORM" }),
    );
  });
});

describe("GitHubReleaseProvider", () => {
  it("uses fixed headers and parses release plus manifest", async () => {
    const fetchMock = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse(githubRelease(), { headers: { etag: '"abc"' } }))
      .mockResolvedValueOnce(jsonResponse(manifest()));
    const provider = new GitHubReleaseProvider({ fetch: fetchMock, appVersion: "0.1.0" });
    const result = await provider.fetchLatest();
    expect(result.release?.version).toBe("0.2.0");
    expect(fetchMock.mock.calls[0]?.[0]).toBe("https://api.github.com/repos/anjing-le/anjing-scribe/releases/latest");
    expect(fetchMock.mock.calls[0]?.[1]).toEqual(expect.objectContaining({
      redirect: "manual",
      headers: expect.objectContaining({ Accept: "application/vnd.github+json", "User-Agent": "anjing-scribe/0.1.0" }),
    }));
  });

  it("follows a normal GitHub release asset redirect without forwarding API headers", async () => {
    const cdnUrl = "https://release-assets.githubusercontent.com/github-production-release-asset/123/manifest.json?token=public";
    const fetchMock = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse(githubRelease()))
      .mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: cdnUrl } }))
      .mockResolvedValueOnce(jsonResponse(manifest()));
    await expect(new GitHubReleaseProvider({ fetch: fetchMock, appVersion: "0.1.0" }).fetchLatest()).resolves.toMatchObject({ notModified: false });
    expect(fetchMock.mock.calls[2]?.[0]).toBe(cdnUrl);
    expect(fetchMock.mock.calls[2]?.[1]?.headers).toEqual({ "User-Agent": "anjing-scribe/0.1.0" });
  });

  it.each([
    ["missing Location", undefined],
    ["relative path escape", "../../evil"],
    ["HTTP downgrade", "http://release-assets.githubusercontent.com/file"],
    ["evil host", "https://evil.example/file"],
    ["broad githubusercontent subdomain", "https://attacker.githubusercontent.com/file"],
    ["unexpected CDN path", "https://release-assets.githubusercontent.com/unrelated/file"],
    ["userinfo", "https://user:pass@release-assets.githubusercontent.com/file"],
    ["non-default port", "https://release-assets.githubusercontent.com:8443/file"],
  ])("rejects release asset redirect: %s", async (_label, location) => {
    const headers = location ? { location } : undefined;
    const fetchMock = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse(githubRelease()))
      .mockResolvedValueOnce(new Response(null, { status: 302, headers }));
    await expect(new GitHubReleaseProvider({ fetch: fetchMock, appVersion: "0.1.0" }).fetchLatest()).rejects.toMatchObject({ code: "NETWORK_ERROR" });
  });

  it("rejects redirect loops", async () => {
    const cdnUrl = "https://release-assets.githubusercontent.com/github-production-release-asset/file";
    const fetchMock = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse(githubRelease()))
      .mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: cdnUrl } }))
      .mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: cdnUrl } }));
    await expect(new GitHubReleaseProvider({ fetch: fetchMock, appVersion: "0.1.0" }).fetchLatest()).rejects.toThrow("循环跳转");
  });

  it("rejects more than five redirects", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(jsonResponse(githubRelease()));
    for (let index = 0; index < 6; index += 1) {
      fetchMock.mockResolvedValueOnce(new Response(null, {
        status: 302,
        headers: { location: `https://release-assets.githubusercontent.com/github-production-release-asset/file-${index}` },
      }));
    }
    await expect(new GitHubReleaseProvider({ fetch: fetchMock, appVersion: "0.1.0" }).fetchLatest()).rejects.toThrow("跳转次数过多");
  });

  it("does not allow the fixed API endpoint to redirect", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, {
      status: 302,
      headers: { location: "https://api.github.com/repos/anjing-le/anjing-scribe/releases/1" },
    }));
    await expect(new GitHubReleaseProvider({ fetch: fetchMock, appVersion: "0.1.0" }).fetchLatest()).rejects.toMatchObject({ code: "NETWORK_ERROR" });
  });

  it("handles 304 with an ETag", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 304, headers: { etag: '"abc"' } }));
    const result = await new GitHubReleaseProvider({ fetch: fetchMock, appVersion: "0.1.0" }).fetchLatest('"old"');
    expect(result).toEqual(expect.objectContaining({ notModified: true, etag: '"abc"' }));
    expect(fetchMock.mock.calls[0]?.[1]).toEqual(expect.objectContaining({ headers: expect.objectContaining({ "If-None-Match": '"old"' }) }));
  });

  it.each([403, 429])("maps HTTP %s to a rate-limit error", async (status) => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status, headers: { "retry-after": "60" } }));
    await expect(new GitHubReleaseProvider({ fetch: fetchMock, appVersion: "0.1.0" }).fetchLatest()).rejects.toMatchObject({ code: "RATE_LIMITED" });
  });

  it("times out an unresponsive fetch", async () => {
    const fetchMock = vi.fn<typeof fetch>((_input, init) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
    }));
    const provider = new GitHubReleaseProvider({ fetch: fetchMock, appVersion: "0.1.0", timeoutMs: 5 });
    await expect(provider.fetchLatest()).rejects.toMatchObject({ code: "TIMEOUT", retryable: true });
  });
});

describe("UpdateChecker", () => {
  it.each([
    ["newer", "0.1.0", "available"],
    ["equal", "0.2.0", "up-to-date"],
    ["older release", "0.3.0", "up-to-date"],
  ])("classifies a %s version", async (_label, currentVersion, expected) => {
    const data = parsed();
    const provider = { fetchLatest: vi.fn().mockResolvedValue({ notModified: false, ...data }) };
    const checker = new UpdateChecker({ provider, currentVersion, platform: "darwin", arch: "arm64", retryDelaysMs: [] });
    expect((await checker.check()).status).toBe(expected);
  });

  it("reuses a fresh 24-hour cache without a request", async () => {
    const data = parsed();
    const provider = { fetchLatest: vi.fn() };
    const checker = new UpdateChecker({
      provider,
      currentVersion: "0.1.0",
      platform: "darwin",
      arch: "arm64",
      now: () => 1_000,
      cache: { checkedAtMs: 900, ...data },
    });
    expect(await checker.check()).toMatchObject({ status: "available", source: "cache" });
    expect(provider.fetchLatest).not.toHaveBeenCalled();
  });

  it("reuses validated cache after 304", async () => {
    const data = parsed();
    const provider = { fetchLatest: vi.fn().mockResolvedValue({ notModified: true, etag: '"same"' }) };
    const checker = new UpdateChecker({
      provider,
      currentVersion: "0.1.0",
      platform: "darwin",
      arch: "arm64",
      now: () => 100_000_000,
      cache: { checkedAtMs: 1, etag: '"old"', ...data },
    });
    expect(await checker.check()).toMatchObject({ status: "available", source: "cache" });
    expect(checker.snapshot().etag).toBe('"same"');
  });

  it("deduplicates concurrent checks", async () => {
    const data = parsed();
    let resolve!: (value: ProviderResult) => void;
    const provider = { fetchLatest: vi.fn(() => new Promise<ProviderResult>((done) => { resolve = done; })) };
    const checker = new UpdateChecker({ provider, currentVersion: "0.1.0", platform: "darwin", arch: "arm64", retryDelaysMs: [] });
    const first = checker.check({ force: true });
    const second = checker.check({ force: true });
    expect(first).toBe(second);
    resolve({ notModified: false, ...data });
    await expect(first).resolves.toMatchObject({ status: "available" });
    expect(provider.fetchLatest).toHaveBeenCalledTimes(1);
  });

  it("uses bounded retry delays for retryable failures", async () => {
    const data = parsed();
    const provider = { fetchLatest: vi.fn()
      .mockRejectedValueOnce(new UpdateError("NETWORK_ERROR", "offline", { retryable: true }))
      .mockResolvedValueOnce({ notModified: false, ...data }) };
    const sleep = vi.fn().mockResolvedValue(undefined);
    const checker = new UpdateChecker({ provider, currentVersion: "0.1.0", platform: "darwin", arch: "arm64", retryDelaysMs: [10], sleep });
    await expect(checker.check({ force: true })).resolves.toMatchObject({ status: "available" });
    expect(sleep).toHaveBeenCalledWith(10);
    expect(provider.fetchLatest).toHaveBeenCalledTimes(2);
  });

  it("persists rate-limit reset and suppresses later calls", async () => {
    const provider = { fetchLatest: vi.fn().mockRejectedValue(new UpdateError("RATE_LIMITED", "limited", { retryable: true, details: { retryAtMs: 2_000 } })) };
    const checker = new UpdateChecker({ provider, currentVersion: "0.1.0", platform: "darwin", arch: "arm64", now: () => 1_000 });
    await expect(checker.check({ force: true })).rejects.toMatchObject({ code: "RATE_LIMITED" });
    await expect(checker.check({ force: true })).rejects.toMatchObject({ code: "RATE_LIMITED" });
    expect(provider.fetchLatest).toHaveBeenCalledTimes(1);
  });
});
