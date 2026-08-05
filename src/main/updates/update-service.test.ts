import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { UpdateService } from "./update-service";
import { UpdateStateStore } from "./update-state-store";

const roots: string[] = [];
const sha = "a".repeat(64);

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function temporaryRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "scribe-update-"));
  roots.push(root);
  return root;
}

function release(version: string): Record<string, unknown> {
  const tag = `v${version}`;
  const base = `https://github.com/anjing-le/anjing-scribe/releases`;
  const dmg = `anjing-scribe-${version}-macos-arm64.dmg`;
  return {
    tag_name: tag,
    html_url: `${base}/tag/${tag}`,
    published_at: "2026-08-05T12:00:00Z",
    body: `Release ${version}`,
    draft: false,
    prerelease: false,
    assets: [
      { name: dmg, size: 42, browser_download_url: `${base}/download/${tag}/${dmg}`, digest: `sha256:${sha}` },
      { name: "release-manifest-v1.json", size: 500, browser_download_url: `${base}/download/${tag}/release-manifest-v1.json`, digest: null },
    ],
  };
}

function manifest(version: string): Record<string, unknown> {
  const tag = `v${version}`;
  const base = `https://github.com/anjing-le/anjing-scribe/releases`;
  const dmg = `anjing-scribe-${version}-macos-arm64.dmg`;
  return {
    schemaVersion: 1,
    version,
    publishedAt: "2026-08-05T12:00:00Z",
    releaseUrl: `${base}/tag/${tag}`,
    artifacts: [{ platform: "darwin", arch: "arm64", name: dmg, size: 42, sha256: sha, downloadUrl: `${base}/download/${tag}/${dmg}` }],
  };
}

function json(value: unknown): Response {
  return new Response(JSON.stringify(value), { status: 200 });
}

function downloadable(bytes: Uint8Array): { release: Record<string, unknown>; manifest: Record<string, unknown> } {
  const digest = createHash("sha256").update(bytes).digest("hex");
  const releaseValue = release("0.2.0");
  const assets = releaseValue.assets as Array<Record<string, unknown>>;
  assets[0] = { ...assets[0], size: bytes.length, digest: `sha256:${digest}` };
  const manifestValue = manifest("0.2.0");
  const artifacts = manifestValue.artifacts as Array<Record<string, unknown>>;
  artifacts[0] = { ...artifacts[0], size: bytes.length, sha256: digest };
  return { release: releaseValue, manifest: manifestValue };
}

async function createService(fetchMock: typeof fetch, openExternal = vi.fn().mockResolvedValue(undefined)): Promise<UpdateService> {
  const root = await temporaryRoot();
  const service = new UpdateService({
    userDataPath: root,
    tempPath: root,
    appVersion: "0.1.0",
    platform: "darwin",
    arch: "arm64",
    fetch: fetchMock,
    openExternal,
    openPath: vi.fn().mockResolvedValue(""),
    setTimer: () => ({}) as ReturnType<typeof setTimeout>,
    clearTimer: () => undefined,
  });
  await service.initialize(false);
  return service;
}

describe("UpdateStateStore", () => {
  it("falls back safely when update-state.json is corrupt", async () => {
    const root = await temporaryRoot();
    await writeFile(join(root, "update-state.json"), "not-json");
    await expect(new UpdateStateStore(root).read()).resolves.toMatchObject({ autoCheck: true, ignoredVersion: "", cache: { checkedAtMs: 0 } });
  });

  it.each([
    ["old schema", { version: 0, autoCheck: false, ignoredVersion: "", cache: { checkedAtMs: 1 } }],
    ["illegal ignored version", { version: 1, autoCheck: false, ignoredVersion: "latest", cache: { checkedAtMs: 1 } }],
    ["partial cache", { version: 1, autoCheck: false, ignoredVersion: "", cache: { checkedAtMs: 1, release: {} } }],
    ["untrusted cached release URL", {
      version: 1,
      autoCheck: false,
      ignoredVersion: "",
      cache: {
        checkedAtMs: 1,
        release: {
          version: "0.2.0",
          tagName: "v0.2.0",
          releaseUrl: "https://evil.example/v0.2.0",
          publishedAt: "2026-08-05T12:00:00Z",
          notes: "bad",
          assets: [],
        },
        manifest: manifest("0.2.0"),
      },
    }],
  ])("revalidates and discards %s state", async (_label, fixture) => {
    const root = await temporaryRoot();
    await writeFile(join(root, "update-state.json"), JSON.stringify(fixture));
    await expect(new UpdateStateStore(root).read()).resolves.toEqual(expect.objectContaining({
      autoCheck: true,
      ignoredVersion: "",
      cache: { checkedAtMs: 0 },
    }));
  });
});

describe("UpdateService", () => {
  it("maps a network failure into a non-throwing update error status", async () => {
    const service = await createService(vi.fn<typeof fetch>().mockRejectedValue(new Error("offline")));
    await expect(service.check("manual")).resolves.toMatchObject({ state: "error", reason: "offline", error: { code: "NETWORK_ERROR" } });
    service.dispose();
  });

  it("ignores only the exact release and surfaces a newer one", async () => {
    const fetchMock = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(json(release("0.2.0")))
      .mockResolvedValueOnce(json(manifest("0.2.0")))
      .mockResolvedValueOnce(json(release("0.3.0")))
      .mockResolvedValueOnce(json(manifest("0.3.0")));
    const service = await createService(fetchMock);
    await expect(service.check("manual")).resolves.toMatchObject({ state: "available", release: { version: "0.2.0" } });
    await expect(service.ignore("0.2.0")).resolves.toMatchObject({ state: "ignored", ignoredVersion: "0.2.0" });
    await expect(service.check("manual")).resolves.toMatchObject({ state: "available", release: { version: "0.3.0" } });
    service.dispose();
  });

  it("deduplicates network work while only the latest operation publishes", async () => {
    let resolveRelease!: (response: Response) => void;
    const fetchMock = vi.fn<typeof fetch>()
      .mockImplementationOnce(() => new Promise((resolve) => { resolveRelease = resolve; }))
      .mockResolvedValueOnce(json(manifest("0.2.0")));
    const service = await createService(fetchMock);
    const first = service.check("manual");
    const firstOperation = service.getStatus().operationId;
    const second = service.check("manual");
    const secondOperation = service.getStatus().operationId;
    expect(secondOperation).not.toBe(firstOperation);
    resolveRelease(json(release("0.2.0")));
    await Promise.all([first, second]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(service.getStatus()).toMatchObject({ state: "available", operationId: secondOperation });
    service.dispose();
  });

  it("rejects stale or unverified version requests and opens only the validated URL", async () => {
    const openExternal = vi.fn().mockResolvedValue(undefined);
    const fetchMock = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(json(release("0.2.0")))
      .mockResolvedValueOnce(json(manifest("0.2.0")));
    const service = await createService(fetchMock, openExternal);
    await service.check("manual");
    await expect(service.openReleasePage("0.2.1")).rejects.toMatchObject({ code: "INVALID_ARGUMENT" });
    await service.openReleasePage("0.2.0");
    expect(openExternal).toHaveBeenCalledWith("https://github.com/anjing-le/anjing-scribe/releases/tag/v0.2.0");
    service.dispose();
  });

  it("persists cache, ignore choice and auto-check atomically", async () => {
    const root = await temporaryRoot();
    const fetchMock = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(json(release("0.2.0")))
      .mockResolvedValueOnce(json(manifest("0.2.0")));
    const service = new UpdateService({
      userDataPath: root,
      tempPath: root,
      appVersion: "0.1.0",
      platform: "darwin",
      arch: "arm64",
      fetch: fetchMock,
      openExternal: vi.fn(),
      openPath: vi.fn().mockResolvedValue(""),
      setTimer: () => ({}) as ReturnType<typeof setTimeout>,
      clearTimer: () => undefined,
    });
    await service.initialize(false);
    await service.check("manual");
    await service.ignore("0.2.0");
    await service.setAutoCheck(true);
    const saved = JSON.parse(await readFile(join(root, "update-state.json"), "utf8")) as Record<string, unknown>;
    expect(saved).toMatchObject({ autoCheck: true, ignoredVersion: "0.2.0", cache: { release: { version: "0.2.0" } } });
    service.dispose();
  });

  it("aborts an active fetch and suppresses late publication after dispose", async () => {
    const fetchMock = vi.fn<typeof fetch>((_input, init) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
    }));
    const service = await createService(fetchMock);
    const events: unknown[] = [];
    service.onStatus((status) => events.push(status));
    const check = service.check("manual");
    service.dispose();
    await check;
    expect(events).toHaveLength(1);
    expect(fetchMock.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  });

  it("keeps one automatic timer and makes fired callbacks respect disable and dispose", async () => {
    const callbacks: Array<() => void> = [];
    const cleared: unknown[] = [];
    const fetchMock = vi.fn<typeof fetch>();
    const root = await temporaryRoot();
    const service = new UpdateService({
      userDataPath: root,
      tempPath: root,
      appVersion: "0.1.0",
      platform: "darwin",
      arch: "arm64",
      fetch: fetchMock,
      openExternal: vi.fn(),
      openPath: vi.fn().mockResolvedValue(""),
      setTimer: (callback) => {
        callbacks.push(callback);
        return { id: callbacks.length } as unknown as ReturnType<typeof setTimeout>;
      },
      clearTimer: (timer) => { cleared.push(timer); },
    });
    await service.initialize(false);
    await service.setAutoCheck(true);
    await service.setAutoCheck(true);
    expect(callbacks).toHaveLength(1);
    await service.setAutoCheck(false);
    expect(cleared).toHaveLength(1);
    callbacks[0]!();
    await Promise.resolve();
    expect(fetchMock).not.toHaveBeenCalled();

    await service.setAutoCheck(true);
    expect(callbacks).toHaveLength(2);
    service.dispose();
    callbacks[1]!();
    await Promise.resolve();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("downloads only the current verified release and opens it after revalidation", async () => {
    const root = await temporaryRoot();
    const bytes = new TextEncoder().encode("installable dmg");
    const fixture = downloadable(bytes);
    const fetchMock = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(json(fixture.release))
      .mockResolvedValueOnce(json(fixture.manifest))
      .mockResolvedValueOnce(new Response(bytes));
    const openPath = vi.fn().mockResolvedValue("");
    const service = new UpdateService({ userDataPath: root, tempPath: root, appVersion: "0.1.0", platform: "darwin", arch: "arm64", fetch: fetchMock, openExternal: vi.fn(), openPath });
    await service.initialize(false);
    await service.check("manual");
    await expect(service.download("0.2.1")).rejects.toMatchObject({ code: "INVALID_ARGUMENT" });
    await expect(service.download("0.2.0")).resolves.toMatchObject({ state: "ready-to-install", installation: "manual" });
    await service.openDownloaded("0.2.0");
    expect(openPath).toHaveBeenCalledWith(expect.stringMatching(/anjing-scribe-updates\/anjing-scribe-0\.2\.0-macos-arm64\.dmg$/));
    service.dispose();
  });

  it("cancels the exact active operation and returns to available", async () => {
    const root = await temporaryRoot();
    const fixture = downloadable(new Uint8Array([1]));
    let startDownload!: () => void;
    const downloading = new Promise<void>((resolve) => { startDownload = resolve; });
    const fetchMock = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(json(fixture.release))
      .mockResolvedValueOnce(json(fixture.manifest))
      .mockImplementationOnce((_url, init) => new Promise((_resolve, reject) => {
        startDownload();
        init?.signal?.addEventListener("abort", () => reject(new DOMException("abort", "AbortError")));
      }));
    const service = new UpdateService({ userDataPath: root, tempPath: root, appVersion: "0.1.0", platform: "darwin", arch: "arm64", fetch: fetchMock, openExternal: vi.fn(), openPath: vi.fn() });
    await service.initialize(false);
    await service.check("manual");
    const pending = service.download("0.2.0");
    await downloading;
    const operationId = service.getStatus().operationId;
    await expect(service.cancelDownload("stale-operation")).rejects.toMatchObject({ code: "INVALID_ARGUMENT" });
    await expect(service.cancelDownload(operationId)).resolves.toMatchObject({ state: "available" });
    await expect(pending).resolves.toMatchObject({ state: "available" });
    service.dispose();
  });

  it("recovers a verified artifact after restart but refuses a later tampered file", async () => {
    const root = await temporaryRoot();
    const bytes = new TextEncoder().encode("persistent dmg");
    const fixture = downloadable(bytes);
    const first = new UpdateService({
      userDataPath: root, tempPath: root, appVersion: "0.1.0", platform: "darwin", arch: "arm64",
      fetch: vi.fn<typeof fetch>().mockResolvedValueOnce(json(fixture.release)).mockResolvedValueOnce(json(fixture.manifest)).mockResolvedValueOnce(new Response(bytes)),
      openExternal: vi.fn(), openPath: vi.fn().mockResolvedValue(""),
    });
    await first.initialize(false);
    await first.check("manual");
    await first.download("0.2.0");
    first.dispose();

    const openPath = vi.fn().mockResolvedValue("");
    const second = new UpdateService({ userDataPath: root, tempPath: root, appVersion: "0.1.0", platform: "darwin", arch: "arm64", fetch: vi.fn(), openExternal: vi.fn(), openPath });
    await second.initialize(false);
    expect(second.getStatus()).toMatchObject({ state: "ready-to-install", release: { version: "0.2.0" } });
    const saved = JSON.parse(await readFile(join(root, "update-state.json"), "utf8")) as { verifiedArtifact: { path: string } };
    await writeFile(saved.verifiedArtifact.path, "tampered");
    await expect(second.openDownloaded("0.2.0")).rejects.toMatchObject({ code: "UPDATE_INTEGRITY_FAILED" });
    expect(openPath).not.toHaveBeenCalled();
    second.dispose();
  });

  it("does not delete an outside sentinel when the dedicated directory is replaced by a symlink", async () => {
    const root = await temporaryRoot();
    const outside = await temporaryRoot();
    const bytes = new TextEncoder().encode("persistent dmg");
    const fixture = downloadable(bytes);
    const first = new UpdateService({
      userDataPath: root, tempPath: root, appVersion: "0.1.0", platform: "darwin", arch: "arm64",
      fetch: vi.fn<typeof fetch>().mockResolvedValueOnce(json(fixture.release)).mockResolvedValueOnce(json(fixture.manifest)).mockResolvedValueOnce(new Response(bytes)),
      openExternal: vi.fn(), openPath: vi.fn(),
    });
    await first.initialize(false);
    await first.check("manual");
    await first.download("0.2.0");
    first.dispose();
    const name = "anjing-scribe-0.2.0-macos-arm64.dmg";
    await rm(join(root, "anjing-scribe-updates"), { recursive: true });
    await writeFile(join(outside, name), "outside sentinel");
    await symlink(outside, join(root, "anjing-scribe-updates"));

    const second = new UpdateService({ userDataPath: root, tempPath: root, appVersion: "0.1.0", platform: "darwin", arch: "arm64", fetch: vi.fn(), openExternal: vi.fn(), openPath: vi.fn() });
    await second.initialize(false);
    expect(second.getStatus().state).toBe("idle");
    await expect(readFile(join(outside, name), "utf8")).resolves.toBe("outside sentinel");
    second.dispose();
  });

  it("detects a reverify-to-openPath exchange and does not invoke shell", async () => {
    const root = await temporaryRoot();
    const bytes = new TextEncoder().encode("installable dmg");
    const fixture = downloadable(bytes);
    const openPath = vi.fn().mockResolvedValue("");
    let recordPath = "";
    const service = new UpdateService({
      userDataPath: root, tempPath: root, appVersion: "0.1.0", platform: "darwin", arch: "arm64",
      fetch: vi.fn<typeof fetch>().mockResolvedValueOnce(json(fixture.release)).mockResolvedValueOnce(json(fixture.manifest)).mockResolvedValueOnce(new Response(bytes)),
      openExternal: vi.fn(), openPath,
      beforeOpenPath: async () => {
        const saved = JSON.parse(await readFile(join(root, "update-state.json"), "utf8")) as { verifiedArtifact: { path: string } };
        recordPath = saved.verifiedArtifact.path;
        const outside = join(root, "outside.dmg");
        await writeFile(outside, "outside");
        await rm(recordPath);
        await symlink(outside, recordPath);
      },
    });
    await service.initialize(false);
    await service.check("manual");
    await service.download("0.2.0");
    await expect(service.openDownloaded("0.2.0")).rejects.toMatchObject({ code: "UPDATE_INTEGRITY_FAILED" });
    expect(openPath).not.toHaveBeenCalled();
    expect(recordPath).not.toBe("");
    service.dispose();
  });

  it("keeps a verified artifact when shell.openPath reports an ordinary error", async () => {
    const root = await temporaryRoot();
    const bytes = new TextEncoder().encode("retryable dmg");
    const fixture = downloadable(bytes);
    const openPath = vi.fn().mockResolvedValueOnce("Finder unavailable").mockResolvedValueOnce("");
    const service = new UpdateService({
      userDataPath: root, tempPath: root, appVersion: "0.1.0", platform: "darwin", arch: "arm64",
      fetch: vi.fn<typeof fetch>().mockResolvedValueOnce(json(fixture.release)).mockResolvedValueOnce(json(fixture.manifest)).mockResolvedValueOnce(new Response(bytes)),
      openExternal: vi.fn(), openPath,
    });
    await service.initialize(false);
    await service.check("manual");
    await service.download("0.2.0");
    await expect(service.openDownloaded("0.2.0")).rejects.toMatchObject({ code: "UPDATE_DOWNLOAD_FAILED" });
    const saved = JSON.parse(await readFile(join(root, "update-state.json"), "utf8")) as { verifiedArtifact?: { path: string } };
    expect(saved.verifiedArtifact).toBeDefined();
    await expect(readFile(saved.verifiedArtifact!.path)).resolves.toEqual(Buffer.from(bytes));
    await expect(service.openDownloaded("0.2.0")).resolves.toBeUndefined();
    service.dispose();
  });
});
