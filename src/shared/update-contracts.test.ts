import { describe, expect, it } from "vitest";

import type {
  CheckForUpdatesRequest,
  UpdateCapabilities,
  UpdateStatus,
  UpdateVersionRequest,
} from "./contracts";
import { IPC } from "./ipc";

const CHECK_ONLY = {
  check: true,
  download: "unavailable",
  installation: "manual",
} satisfies UpdateCapabilities;

const RELEASE = {
  version: "0.1.1",
  publishedAt: "2026-08-05T12:00:00.000Z",
  notes: "修复保存体验。",
  releasePageUrl: "https://github.com/anjing-le/anjing-scribe/releases/tag/v0.1.1",
  asset: {
    platform: "macos",
    architecture: "arm64",
    name: "anjing-scribe-0.1.1-macos-arm64.dmg",
    sizeBytes: 123_456,
  },
} as const;

describe("update contracts", () => {
  it("represents every check state with an operation id", () => {
    const fixtures: UpdateStatus[] = [
      { state: "idle", operationId: "initial", capabilities: CHECK_ONLY, lastCheckedAt: null },
      { state: "checking", operationId: "check-1", capabilities: CHECK_ONLY, source: "automatic" },
      {
        state: "up-to-date",
        operationId: "check-2",
        capabilities: CHECK_ONLY,
        source: "manual",
        checkedAt: "2026-08-05T12:00:00.000Z",
      },
      {
        state: "available",
        operationId: "check-3",
        capabilities: CHECK_ONLY,
        source: "manual",
        checkedAt: "2026-08-05T12:00:00.000Z",
        release: RELEASE,
      },
      {
        state: "ignored",
        operationId: "check-4",
        capabilities: CHECK_ONLY,
        source: "automatic",
        checkedAt: "2026-08-05T12:00:00.000Z",
        release: RELEASE,
        ignoredVersion: "0.1.1",
      },
      {
        state: "error",
        operationId: "check-5",
        capabilities: CHECK_ONLY,
        source: "manual",
        failedAt: "2026-08-05T12:00:00.000Z",
        reason: "rate-limited",
        error: { code: "UPDATE_RATE_LIMITED", message: "稍后重试", retryable: true },
      },
    ];

    expect(fixtures.map((fixture) => fixture.state)).toEqual([
      "idle",
      "checking",
      "up-to-date",
      "available",
      "ignored",
      "error",
    ]);
    expect(fixtures.every((fixture) => fixture.operationId.length > 0)).toBe(true);
  });

  it("reserves transfer states without advertising download in check-only capabilities", () => {
    const fixture: UpdateStatus = {
      state: "downloading",
      operationId: "download-1",
      capabilities: { ...CHECK_ONLY, download: "available" },
      release: RELEASE,
      receivedBytes: 64,
      totalBytes: RELEASE.asset.sizeBytes,
    };
    expect(fixture.state).toBe("downloading");
    expect(CHECK_ONLY.download).toBe("unavailable");
  });

  it("limits renderer requests to intent identifiers", () => {
    const check = { source: "manual" } satisfies CheckForUpdatesRequest;
    const version = { version: "0.1.1" } satisfies UpdateVersionRequest;
    expect(Object.keys(check)).toEqual(["source"]);
    expect(Object.keys(version)).toEqual(["version"]);

    // @ts-expect-error Renderer requests must never inject a download URL.
    const unsafeUrl: UpdateVersionRequest = { version: "0.1.1", url: "https://example.test/file" };
    // @ts-expect-error Renderer requests must never inject a local path, hash, or size.
    const unsafeArtifact: UpdateVersionRequest = { version: "0.1.1", path: "/tmp/file", sha256: "x", size: 1 };
    expect(unsafeUrl.version).toBe(unsafeArtifact.version);
  });

  it("uses unique, namespaced update IPC channels", () => {
    const channels = Object.values(IPC.updates);
    expect(new Set(channels).size).toBe(channels.length);
    expect(channels.every((channel) => channel.startsWith("updates:"))).toBe(true);
  });
});
