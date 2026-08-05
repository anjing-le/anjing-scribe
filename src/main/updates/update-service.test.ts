import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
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

async function createService(fetchMock: typeof fetch, openExternal = vi.fn().mockResolvedValue(undefined)): Promise<UpdateService> {
  const service = new UpdateService({
    userDataPath: await temporaryRoot(),
    appVersion: "0.1.0",
    platform: "darwin",
    arch: "arm64",
    fetch: fetchMock,
    openExternal,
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
      appVersion: "0.1.0",
      platform: "darwin",
      arch: "arm64",
      fetch: fetchMock,
      openExternal: vi.fn(),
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
    const service = new UpdateService({
      userDataPath: await temporaryRoot(),
      appVersion: "0.1.0",
      platform: "darwin",
      arch: "arm64",
      fetch: fetchMock,
      openExternal: vi.fn(),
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
});
