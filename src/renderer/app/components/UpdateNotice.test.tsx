import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { UpdateStatus } from "../../../shared/contracts";
import { UpdateNotice } from "./UpdateNotice";

const capabilities = { check: true, download: "unavailable", installation: "manual" } as const;
const handlers = {
  onCheck: vi.fn(),
  onDefer: vi.fn(),
  onDownload: vi.fn(),
  onIgnore: vi.fn(),
  onOpenReleasePage: vi.fn(),
};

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
    expect(screen.getByText(/未签名/)).toBeTruthy();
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
  });
});
