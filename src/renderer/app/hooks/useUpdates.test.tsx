import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { ScribeDesktopApi, UpdateStatus, UpdatesApi } from "../../../shared/contracts";
import { useUpdates } from "./useUpdates";

const capabilities = { check: true, download: "unavailable", installation: "manual" } as const;
const transferCapabilities = { ...capabilities, download: "available" } as const;
const release = {
  version: "0.2.0",
  publishedAt: "2026-08-05T12:00:00Z",
  notes: "更安静。",
  releasePageUrl: "https://github.com/anjing-le/anjing-scribe/releases/tag/v0.2.0",
  asset: { platform: "macos", architecture: "arm64", name: "scribe.dmg", sizeBytes: 1024 },
} as const;

function available(operationId: string, version: string = release.version): UpdateStatus {
  return {
    state: "available",
    operationId,
    capabilities,
    source: "manual",
    checkedAt: "2026-08-05T12:00:01Z",
    release: { ...release, version },
  };
}

function installUpdates(initial: UpdateStatus) {
  let listener: ((status: UpdateStatus) => void) | null = null;
  const updates = {
    getStatus: vi.fn().mockResolvedValue({ ok: true, value: initial }),
    check: vi.fn().mockResolvedValue({ ok: true, value: initial }),
    defer: vi.fn().mockResolvedValue({
      ok: true,
      value: { state: "idle", operationId: "defer-1", capabilities, lastCheckedAt: null },
    }),
    ignore: vi.fn().mockResolvedValue({
      ok: true,
      value: {
        state: "ignored",
        operationId: "ignore-1",
        capabilities,
        source: "manual",
        checkedAt: "2026-08-05T12:00:01Z",
        release,
        ignoredVersion: release.version,
      },
    }),
    download: vi.fn().mockResolvedValue({
      ok: true,
      value: {
        state: "downloading",
        operationId: "download-1",
        capabilities: transferCapabilities,
        release,
        receivedBytes: 0,
        totalBytes: release.asset.sizeBytes,
      },
    }),
    cancelDownload: vi.fn().mockResolvedValue({ ok: true, value: initial }),
    openDownloaded: vi.fn().mockResolvedValue({ ok: true, value: undefined }),
    openReleasePage: vi.fn().mockResolvedValue({ ok: true, value: undefined }),
    onStatus: vi.fn((next: (status: UpdateStatus) => void) => {
      listener = next;
      return vi.fn();
    }),
  } as unknown as UpdatesApi;
  window.scribe = { updates } as unknown as ScribeDesktopApi;
  return { updates, emit: (status: UpdateStatus) => listener?.(status) };
}

afterEach(() => {
  window.scribe = undefined;
});

describe("useUpdates", () => {
  it("quietly degrades when no desktop update API exists", async () => {
    const hook = renderHook(() => useUpdates());
    expect(hook.result.current.available).toBe(false);
    await expect(hook.result.current.check()).resolves.toBe(false);
    expect(hook.result.current.status).toBeNull();
  });

  it("exposes available status and sends only the exact version for actions", async () => {
    const { updates } = installUpdates(available("check-1"));
    const hook = renderHook(() => useUpdates());
    await waitFor(() => expect(hook.result.current.status?.state).toBe("available"));

    await act(async () => { await hook.result.current.openReleasePage(); });
    await act(async () => { await hook.result.current.ignore(); });
    expect(updates.openReleasePage).toHaveBeenCalledWith({ version: "0.2.0" });
    expect(updates.ignore).toHaveBeenCalledWith({ version: "0.2.0" });
    expect(hook.result.current.status?.state).toBe("ignored");
  });

  it("defers an available release without dismissing unrelated app work", async () => {
    const { updates } = installUpdates(available("check-1"));
    const hook = renderHook(() => useUpdates());
    await waitFor(() => expect(hook.result.current.status?.state).toBe("available"));
    await act(async () => { await hook.result.current.defer(); });
    expect(updates.defer).toHaveBeenCalledWith({ version: "0.2.0" });
    expect(hook.result.current.status?.state).toBe("idle");
  });

  it("ignores a terminal event from an older operation", async () => {
    const { emit } = installUpdates(available("check-old", "0.2.0"));
    const hook = renderHook(() => useUpdates());
    await waitFor(() => expect(hook.result.current.status?.operationId).toBe("check-old"));

    act(() => emit({ state: "checking", operationId: "check-new", capabilities, source: "manual" }));
    act(() => emit(available("check-old", "0.2.0")));
    act(() => emit({ state: "checking", operationId: "check-old", capabilities, source: "automatic" }));
    expect(hook.result.current.status?.operationId).toBe("check-new");
    expect(hook.result.current.status?.state).toBe("checking");

    act(() => emit(available("check-new", "0.3.0")));
    expect(hook.result.current.status?.state).toBe("available");
    expect(hook.result.current.status && "release" in hook.result.current.status
      ? hook.result.current.status.release.version
      : null).toBe("0.3.0");
  });

  it("cancels the active download by operation id and surfaces open failures", async () => {
    const { updates } = installUpdates(available("check-1"));
    const hook = renderHook(() => useUpdates());
    await waitFor(() => expect(hook.result.current.status?.state).toBe("available"));
    await act(async () => { await hook.result.current.download(); });
    expect(hook.result.current.status?.state).toBe("downloading");
    await act(async () => { await hook.result.current.cancelDownload(); });
    expect(updates.cancelDownload).toHaveBeenCalledWith({ operationId: "download-1" });

    updates.openDownloaded = vi.fn().mockResolvedValue({
      ok: false,
      error: { code: "IO_ERROR", message: "安装包无法打开", retryable: true },
    });
    await act(async () => { await hook.result.current.openDownloaded(); });
    expect(hook.result.current.actionError).toBe("安装包无法打开");
  });

  it("unlocks cancellation from progress events while the main download promise is pending", async () => {
    const { updates, emit } = installUpdates(available("check-1"));
    updates.download = vi.fn<UpdatesApi["download"]>(() => new Promise(() => undefined));
    const hook = renderHook(() => useUpdates());
    await waitFor(() => expect(hook.result.current.status?.state).toBe("available"));
    await act(async () => { await hook.result.current.download(); });
    expect(hook.result.current.busy).toBe(true);

    act(() => emit({
      state: "downloading",
      operationId: "download-pending",
      capabilities: transferCapabilities,
      release,
      receivedBytes: 1,
      totalBytes: release.asset.sizeBytes,
    }));
    expect(hook.result.current.busy).toBe(false);
    await act(async () => { await hook.result.current.cancelDownload(); });
    expect(updates.cancelDownload).toHaveBeenCalledWith({ operationId: "download-pending" });
  });

  it("does not let an old download overwrite a newer transfer operation", async () => {
    const { emit } = installUpdates(available("check-1"));
    const hook = renderHook(() => useUpdates());
    await waitFor(() => expect(hook.result.current.status?.state).toBe("available"));
    act(() => emit({
      state: "downloading",
      operationId: "download-old",
      capabilities: transferCapabilities,
      release,
      receivedBytes: 10,
      totalBytes: 100,
    }));
    act(() => emit({
      state: "downloading",
      operationId: "download-new",
      capabilities: transferCapabilities,
      release,
      receivedBytes: 20,
      totalBytes: 100,
    }));
    act(() => emit({
      state: "ready-to-install",
      operationId: "download-old",
      capabilities: transferCapabilities,
      release,
      installation: "manual",
    }));
    expect(hook.result.current.status?.operationId).toBe("download-new");
    expect(hook.result.current.status?.state).toBe("downloading");
    act(() => emit({
      state: "ready-to-install",
      operationId: "download-new",
      capabilities: transferCapabilities,
      release,
      installation: "manual",
    }));
    expect(hook.result.current.status?.state).toBe("ready-to-install");
  });
});
