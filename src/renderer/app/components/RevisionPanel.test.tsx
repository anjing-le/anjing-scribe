import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { RevisionPanel } from "./RevisionPanel";

const callbacks = {
  onClose: vi.fn(),
  onApplySuggestion: vi.fn(),
  onIgnoreSuggestion: vi.fn(),
  onStartRevision: vi.fn(),
  onCancelRevision: vi.fn(),
  onApplyRevision: vi.fn(),
  onOpenSettings: vi.fn(),
};

describe("RevisionPanel AI revision", () => {
  it("renders a semantic, readable diff once the revision is ready", () => {
    const { container } = render(
      <RevisionPanel
        {...callbacks}
        aiRevision={{
          status: "ready",
          source: "We really need more words.",
          result: "We need clearer words.",
        }}
        ignoredSuggestionIds={new Set()}
        open
        providerReady
        suggestions={[]}
      />,
    );

    expect(screen.getByLabelText("修订差异")).not.toBeNull();
    expect(container.querySelector(".ai-revision__diff-content del")?.textContent).toContain("really");
    expect(container.querySelector(".ai-revision__diff-content ins")?.textContent).toContain("clearer");
  });

  it("keeps the streamed text view while a revision is in progress", () => {
    render(
      <RevisionPanel
        {...callbacks}
        aiRevision={{
          status: "streaming",
          source: "原文",
          result: "正在生成的建议",
        }}
        ignoredSuggestionIds={new Set()}
        open
        providerReady
        suggestions={[]}
      />,
    );

    expect(screen.getByText("正在生成的建议")).not.toBeNull();
    expect(screen.queryByLabelText("修订差异")).toBeNull();
    expect(screen.queryByLabelText("修订前后对照")).toBeNull();
  });
});
