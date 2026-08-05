import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { UpdateStatus } from "../../../shared/contracts";
import { UpdateNotice } from "./UpdateNotice";

const capabilities = { check: true, download: "unavailable", installation: "manual" } as const;
const handlers = {
  actionError: null,
  onCancelDownload: vi.fn(),
  onCheck: vi.fn(),
  onDefer: vi.fn(),
  onDownload: vi.fn(),
  onIgnore: vi.fn(),
  onOpenDownloaded: vi.fn(),
  onOpenReleasePage: vi.fn(),
  onRetry: vi.fn(),
};

const release = {
  version: "0.2.0",
  publishedAt: "2026-08-05T12:00:00Z",
  notes: "更安静。",
  releasePageUrl: "https://github.com/anjing-le/anjing-scribe/releases/tag/v0.2.0",
  asset: { platform: "macos", architecture: "arm64", name: "scribe.dmg", sizeBytes: 2 * 1024 * 1024 },
} as const;

describe("UpdateNotice", () => {
  it("renders release notes as inert text and does not claim download support", () => {
    const status: UpdateStatus = {
      state: "available",
      operationId: "check-1",
      capabilities,
      source: "manual",
      checkedAt: "2026-08-05T12:00:00Z",
      release: {
        version: "0.2.0",
        publishedAt: "2026-08-05T12:00:00Z",
        notes: "## 更新\n<img src=x onerror=alert(1)>",
        releasePageUrl: "https://github.com/anjing-le/anjing-scribe/releases/tag/v0.2.0",
        asset: { platform: "macos", architecture: "arm64", name: "scribe.dmg", sizeBytes: 2 * 1024 * 1024 },
      },
    };
    const { container } = render(<UpdateNotice busy={false} status={status} {...handlers} />);
    expect(screen.getByText(/<img src=x/)).toBeTruthy();
    expect(container.querySelector("img")).toBeNull();
    expect(screen.getByText(/2.0 MB/)).toBeTruthy();
    expect(screen.getByText(/待下载的安装包未签名、未公证/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "下载更新（下一阶段）" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "打开 Release 页面" }));
    expect(handlers.onOpenReleasePage).toHaveBeenCalled();
  });

  it("shows up-to-date and error states without a modal", () => {
    const { rerender } = render(
      <UpdateNotice
        busy={false}
        status={{
          state: "up-to-date",
          operationId: "check-1",
          capabilities,
          source: "manual",
          checkedAt: "2026-08-05T12:00:00Z",
        }}
        {...handlers}
      />,
    );
    expect(screen.getByText("已是最新版本")).toBeTruthy();
    rerender(
      <UpdateNotice
        busy={false}
        status={{
          state: "error",
          operationId: "check-2",
          capabilities,
          source: "manual",
          failedAt: "2026-08-05T12:00:00Z",
          reason: "offline",
          error: { code: "NETWORK_ERROR", message: "当前离线", retryable: true },
        }}
        {...handlers}
      />,
    );
    expect(screen.getByText(/当前离线/)).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "重试" }));
    expect(handlers.onRetry).toHaveBeenCalled();
  });

  it("shows download progress and allows cancellation", () => {
    render(
      <UpdateNotice
        busy={false}
        status={{
          state: "downloading",
          operationId: "download-1",
          capabilities: { ...capabilities, download: "available" },
          release,
          receivedBytes: 512 * 1024,
          totalBytes: 2 * 1024 * 1024,
        }}
        {...handlers}
      />,
    );
    expect(screen.getByText("25%")).toBeTruthy();
    expect(screen.getByText("512.0 KB / 2.0 MB")).toBeTruthy();
    expect((screen.getByRole("progressbar", { name: "更新下载进度" }) as HTMLProgressElement).value).toBe(512 * 1024);
    fireEvent.click(screen.getByRole("button", { name: "取消下载" }));
    expect(handlers.onCancelDownload).toHaveBeenCalled();
  });

  it("locks actions while verifying", () => {
    render(
      <UpdateNotice
        busy={false}
        status={{
          state: "verifying",
          operationId: "download-1",
          capabilities: { ...capabilities, download: "available" },
          release,
        }}
        {...handlers}
      />,
    );
    expect(screen.getByText(/正在核对文件大小与 SHA-256/)).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("gives safe manual installation guidance and keeps package opening distinct from Release", () => {
    const { container } = render(
      <UpdateNotice
        {...handlers}
        actionError="无法打开安装包"
        busy={false}
        status={{
          state: "ready-to-install",
          operationId: "download-1",
          capabilities: { ...capabilities, download: "available" },
          installation: "manual",
          release,
        }}
      />,
    );
    expect(screen.getByText(/退出当前旧版静写/)).toBeTruthy();
    expect(screen.getByText(/这个安装包未签名、未公证/)).toBeTruthy();
    expect(screen.getByText(/拖入 Applications/)).toBeTruthy();
    expect(screen.getByText(/系统设置 → 隐私与安全性/)).toBeTruthy();
    expect(screen.getByText(/仍要打开/)).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toContain("无法打开安装包");
    expect(container.textContent).not.toMatch(/xattr|终端命令/iu);
    fireEvent.click(screen.getByRole("button", { name: "打开安装包" }));
    expect(handlers.onOpenDownloaded).toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "查看 Release 页面" }));
    expect(handlers.onOpenReleasePage).toHaveBeenCalled();
  });
});
