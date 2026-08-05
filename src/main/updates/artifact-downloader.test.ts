import { createHash } from "node:crypto";
import { mkdtemp, readFile, readdir, rename, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { ArtifactDownloader, writeFully, type VerifiedArtifact } from "./artifact-downloader";
import type { ManifestArtifact } from "./types";

const roots: string[] = [];
afterEach(async () => Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))));

async function root(): Promise<string> {
  const value = await mkdtemp(join(tmpdir(), "scribe-artifact-"));
  roots.push(value);
  return value;
}

function artifact(bytes: Uint8Array, overrides: Partial<ManifestArtifact> = {}): ManifestArtifact {
  const name = "anjing-scribe-0.2.0-macos-arm64.dmg";
  return {
    platform: "darwin",
    arch: "arm64",
    name,
    size: bytes.byteLength,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    downloadUrl: `https://github.com/anjing-le/anjing-scribe/releases/download/v0.2.0/${name}`,
    ...overrides,
  };
}

function response(bytes: Uint8Array, headers?: Record<string, string>): Response {
  return new Response(bytes, { status: 200, headers });
}

describe("ArtifactDownloader", () => {
  it("retries short writes until the complete chunk is stored", async () => {
    const calls: number[] = [];
    await writeFully({
      write: async (_buffer, _offset, length) => {
        const bytesWritten = Math.min(2, length);
        calls.push(bytesWritten);
        return { bytesWritten };
      },
    }, new Uint8Array(5));
    expect(calls).toEqual([2, 2, 1]);
    await expect(writeFully({ write: async () => ({ bytesWritten: 0 }) }, new Uint8Array(1))).rejects.toMatchObject({ code: "IO_ERROR" });
  });
  it("streams, verifies, fsyncs and atomically publishes a DMG", async () => {
    const bytes = new TextEncoder().encode("verified dmg");
    const progress: number[] = [];
    const downloader = new ArtifactDownloader({ tempPath: await root(), fetch: vi.fn<typeof fetch>().mockResolvedValue(response(bytes, { "content-length": String(bytes.length) })), appVersion: "0.1.0" });
    const verified = await downloader.download("0.2.0", artifact(bytes), new AbortController().signal, (count) => progress.push(count));
    expect(await readFile(verified.path)).toEqual(Buffer.from(bytes));
    expect(progress.at(-1)).toBe(bytes.length);
    await expect(downloader.reverify(verified)).resolves.toBeUndefined();
  });

  it("follows the allowed GitHub CDN chain and strips headers each hop", async () => {
    const bytes = new TextEncoder().encode("dmg");
    const cdn = "https://release-assets.githubusercontent.com/github-production-release-asset/123/file";
    const fetchMock = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: cdn } }))
      .mockResolvedValueOnce(response(bytes));
    const downloader = new ArtifactDownloader({ tempPath: await root(), fetch: fetchMock, appVersion: "0.1.0" });
    await downloader.download("0.2.0", artifact(bytes), new AbortController().signal, vi.fn());
    expect(fetchMock.mock.calls[1]?.[1]).toEqual(expect.objectContaining({ redirect: "manual", headers: { "User-Agent": "anjing-scribe/0.1.0" } }));
  });

  it.each([
    ["content length", (bytes: Uint8Array) => artifact(bytes), { "content-length": "999" }],
    ["actual size", (bytes: Uint8Array) => artifact(bytes, { size: bytes.length - 1 }), undefined],
    ["hash", (bytes: Uint8Array) => artifact(bytes, { sha256: "b".repeat(64) }), undefined],
  ])("deletes partial data after %s mismatch", async (_label, makeArtifact, headers) => {
    const temp = await root();
    const bytes = new TextEncoder().encode("corrupt");
    const downloader = new ArtifactDownloader({ tempPath: temp, fetch: vi.fn<typeof fetch>().mockResolvedValue(response(bytes, headers)), appVersion: "0.1.0" });
    await expect(downloader.download("0.2.0", makeArtifact(bytes), new AbortController().signal, vi.fn())).rejects.toMatchObject({ code: "INTEGRITY_FAILED" });
    const directory = join(temp, "anjing-scribe-updates");
    await expect(readFile(join(directory, "anjing-scribe-0.2.0-macos-arm64.dmg"))).rejects.toBeTruthy();
  });

  it.each([
    ["path traversal", { name: "../evil.dmg" }],
    ["wrong extension", { name: "anjing-scribe-0.2.0-macos-arm64.zip" }],
    ["windows", { platform: "win32" }],
    ["unknown architecture", { arch: "x64", name: "anjing-scribe-0.2.0-macos-arm64.dmg" }],
  ])("fails closed for %s", async (_label, overrides) => {
    const bytes = new Uint8Array([1]);
    const downloader = new ArtifactDownloader({ tempPath: await root(), fetch: vi.fn(), appVersion: "0.1.0" });
    await expect(downloader.download("0.2.0", artifact(bytes, overrides as Partial<ManifestArtifact>), new AbortController().signal, vi.fn())).rejects.toBeInstanceOf(Error);
  });

  it("cancels an active request without publishing a target", async () => {
    const temp = await root();
    const controller = new AbortController();
    let markStarted!: () => void;
    const started = new Promise<void>((resolve) => { markStarted = resolve; });
    const fetchMock = vi.fn<typeof fetch>((_url, init) => new Promise((_resolve, reject) => {
      markStarted();
      init?.signal?.addEventListener("abort", () => reject(new DOMException("abort", "AbortError")));
    }));
    const downloader = new ArtifactDownloader({ tempPath: temp, fetch: fetchMock, appVersion: "0.1.0" });
    const pending = downloader.download("0.2.0", artifact(new Uint8Array([1])), controller.signal, vi.fn());
    await started;
    controller.abort();
    await expect(pending).rejects.toMatchObject({ code: "CANCELLED" });
  });

  it("rechecks size and hash before open and rejects tampering/outside paths", async () => {
    const temp = await root();
    const bytes = new TextEncoder().encode("original");
    const downloader = new ArtifactDownloader({ tempPath: temp, fetch: vi.fn<typeof fetch>().mockResolvedValue(response(bytes)), appVersion: "0.1.0" });
    const verified = await downloader.download("0.2.0", artifact(bytes), new AbortController().signal, vi.fn());
    await writeFile(verified.path, "tampered");
    await expect(downloader.reverify(verified)).rejects.toMatchObject({ code: "INTEGRITY_FAILED" });
    const outside: VerifiedArtifact = { ...verified, path: join(temp, verified.name) };
    await expect(downloader.reverify(outside)).rejects.toMatchObject({ code: "INTEGRITY_FAILED" });
  });

  it("never overwrites a path outside its dedicated directory", async () => {
    const temp = await root();
    const sentinel = join(temp, "sentinel");
    await writeFile(sentinel, "keep");
    const downloader = new ArtifactDownloader({ tempPath: temp, fetch: vi.fn(), appVersion: "0.1.0" });
    await expect(downloader.download("0.2.0", artifact(new Uint8Array([1]), { name: "../sentinel" }), new AbortController().signal, vi.fn())).rejects.toBeTruthy();
    await expect(readFile(sentinel, "utf8")).resolves.toBe("keep");
  });

  it("rejects a symlinked dedicated directory", async () => {
    const temp = await root();
    const outside = await root();
    await symlink(outside, join(temp, "anjing-scribe-updates"));
    const bytes = new Uint8Array([1]);
    const downloader = new ArtifactDownloader({ tempPath: temp, fetch: vi.fn<typeof fetch>().mockResolvedValue(response(bytes)), appVersion: "0.1.0" });
    await expect(downloader.download("0.2.0", artifact(bytes), new AbortController().signal, vi.fn())).rejects.toMatchObject({ code: "IO_ERROR" });
  });

  it("detects an lstat-to-open symlink exchange and never follows it", async () => {
    const temp = await root();
    const outside = join(temp, "outside.dmg");
    await writeFile(outside, "outside");
    const bytes = new TextEncoder().encode("original");
    let target = "";
    const initial = new ArtifactDownloader({ tempPath: temp, fetch: vi.fn<typeof fetch>().mockResolvedValue(response(bytes)), appVersion: "0.1.0" });
    const record = await initial.download("0.2.0", artifact(bytes), new AbortController().signal, vi.fn());
    target = record.path;
    const guarded = new ArtifactDownloader({
      tempPath: temp,
      fetch: vi.fn(),
      appVersion: "0.1.0",
      beforeSecureOpen: async () => {
        await rm(target);
        await symlink(outside, target);
      },
    });
    await expect(guarded.reverify(record)).rejects.toMatchObject({ code: "INTEGRITY_FAILED" });
    await expect(readFile(outside, "utf8")).resolves.toBe("outside");
  });

  it("rejects a directory exchange during fetch without touching an outside target", async () => {
    const temp = await root();
    const outside = await root();
    const bytes = new TextEncoder().encode("download");
    const target = join(outside, "anjing-scribe-0.2.0-macos-arm64.dmg");
    await writeFile(target, "outside sentinel");
    const downloader = new ArtifactDownloader({
      tempPath: temp,
      fetch: vi.fn<typeof fetch>().mockResolvedValue(response(bytes)),
      appVersion: "0.1.0",
      hooks: { afterFetch: async () => {
        await rm(join(temp, "anjing-scribe-updates"), { recursive: true });
        await symlink(outside, join(temp, "anjing-scribe-updates"));
      } },
    });
    await expect(downloader.download("0.2.0", artifact(bytes), new AbortController().signal, vi.fn())).rejects.toMatchObject({ code: "IO_ERROR" });
    await expect(readFile(target, "utf8")).resolves.toBe("outside sentinel");
  });

  it("rejects a directory exchange before rename and leaves outside entries unchanged", async () => {
    const temp = await root();
    const outside = await root();
    const backup = join(temp, "original-update-directory");
    const bytes = new TextEncoder().encode("download");
    const target = join(outside, "anjing-scribe-0.2.0-macos-arm64.dmg");
    await writeFile(target, "outside sentinel");
    const downloader = new ArtifactDownloader({
      tempPath: temp,
      fetch: vi.fn<typeof fetch>().mockResolvedValue(response(bytes)),
      appVersion: "0.1.0",
      hooks: { beforeRename: async () => {
        await rename(join(temp, "anjing-scribe-updates"), backup);
        await symlink(outside, join(temp, "anjing-scribe-updates"));
      } },
    });
    await expect(downloader.download("0.2.0", artifact(bytes), new AbortController().signal, vi.fn())).rejects.toMatchObject({ code: "IO_ERROR" });
    await expect(readFile(target, "utf8")).resolves.toBe("outside sentinel");
    expect((await readdir(backup)).some((name) => name.endsWith(".part"))).toBe(true);
  });

  it("never cleans an outside part after directory exchange in the catch path", async () => {
    const temp = await root();
    const outside = await root();
    const backup = join(temp, "original-update-directory");
    const bytes = new TextEncoder().encode("bad hash");
    let outsidePart = "";
    const downloader = new ArtifactDownloader({
      tempPath: temp,
      fetch: vi.fn<typeof fetch>().mockResolvedValue(response(bytes)),
      appVersion: "0.1.0",
      hooks: { beforeCleanup: async () => {
        await rename(join(temp, "anjing-scribe-updates"), backup);
        const partName = (await readdir(backup)).find((name) => name.endsWith(".part"))!;
        outsidePart = join(outside, partName);
        await writeFile(outsidePart, "outside part sentinel");
        await symlink(outside, join(temp, "anjing-scribe-updates"));
      } },
    });
    await expect(downloader.download("0.2.0", artifact(bytes, { sha256: "b".repeat(64) }), new AbortController().signal, vi.fn())).rejects.toMatchObject({ code: "INTEGRITY_FAILED" });
    await expect(readFile(outsidePart, "utf8")).resolves.toBe("outside part sentinel");
  });
});
