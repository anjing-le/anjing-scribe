import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { FileConflictDialog, LeaveDocumentDialog } from "./DocumentDecisionDialog";

describe("document decision dialogs", () => {
  beforeEach(() => vi.clearAllMocks());

  it("keeps save, discard, and cancel as separate explicit decisions", () => {
    const onCancel = vi.fn();
    const onDiscard = vi.fn();
    const onSave = vi.fn();
    render(
      <LeaveDocumentDialog
        busy={false}
        closing
        onCancel={onCancel}
        onDiscard={onDiscard}
        onSave={onSave}
      />,
    );

    expect(screen.getByRole("alertdialog").getAttribute("aria-modal")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    fireEvent.click(screen.getByRole("button", { name: "不保存" }));
    fireEvent.click(screen.getByRole("button", { name: "保存" }));

    expect(onCancel).toHaveBeenCalledOnce();
    expect(onDiscard).toHaveBeenCalledOnce();
    expect(onSave).toHaveBeenCalledOnce();
  });

  it("offers non-destructive choices before an external-file overwrite", () => {
    const onCancel = vi.fn();
    const onOverwrite = vi.fn();
    const onReload = vi.fn();
    const onSaveAs = vi.fn();
    render(
      <FileConflictDialog
        busy={false}
        message="磁盘文件已被其他应用修改"
        onCancel={onCancel}
        onOverwrite={onOverwrite}
        onReload={onReload}
        onSaveAs={onSaveAs}
        path="/稿件/长篇.md"
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    fireEvent.click(screen.getByRole("button", { name: "重新载入磁盘版本" }));
    fireEvent.click(screen.getByRole("button", { name: "仍然覆盖" }));
    fireEvent.click(screen.getByRole("button", { name: "另存为…" }));

    expect(onCancel).toHaveBeenCalledOnce();
    expect(onReload).toHaveBeenCalledOnce();
    expect(onOverwrite).toHaveBeenCalledOnce();
    expect(onSaveAs).toHaveBeenCalledOnce();
  });
});
