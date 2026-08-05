import { describe, expect, it } from "vitest";

import { buildRevisionDiff, REVISION_DIFF_LIMITS, type RevisionDiffPart } from "./revisionDiff";

function project(parts: RevisionDiffPart[], side: "source" | "result") {
  return parts
    .filter((part) => side === "source" ? part.type !== "insert" : part.type !== "delete")
    .map((part) => part.text)
    .join("");
}

describe("buildRevisionDiff", () => {
  it("keeps English words readable and preserves both exact versions", () => {
    const source = "We really need more words.";
    const result = "We need clearer words.";
    const diff = buildRevisionDiff(source, result);

    expect(diff.mode).toBe("diff");
    if (diff.mode !== "diff") return;

    expect(project(diff.parts, "source")).toBe(source);
    expect(project(diff.parts, "result")).toBe(result);
    expect(diff.parts.filter((part) => part.type === "delete").map((part) => part.text).join(""))
      .toContain("really");
    expect(diff.parts.filter((part) => part.type === "insert").map((part) => part.text).join(""))
      .toContain("clearer");
  });

  it("shows localized Chinese character changes instead of replacing a whole sentence", () => {
    const source = "我觉得这个事情很好。";
    const result = "我觉得这件事很好。";
    const diff = buildRevisionDiff(source, result);

    expect(diff.mode).toBe("diff");
    if (diff.mode !== "diff") return;

    expect(project(diff.parts, "source")).toBe(source);
    expect(project(diff.parts, "result")).toBe(result);
    expect(diff.parts.some((part) => part.type === "equal" && part.text.includes("很好。"))).toBe(true);
    expect(diff.parts.some((part) => part.type === "delete")).toBe(true);
    expect(diff.parts.some((part) => part.type === "insert")).toBe(true);
  });

  it("returns one unchanged span for identical text without building a matrix", () => {
    const text = "中英文 mixed prose.\n第二段。";
    expect(buildRevisionDiff(text, text)).toEqual({
      mode: "diff",
      parts: [{ type: "equal", text }],
    });
  });

  it("falls back to bounded comparison before an expensive diff", () => {
    const sideLength = Math.floor(Math.sqrt(REVISION_DIFF_LIMITS.maxMatrixCells)) + 1;
    const source = "甲".repeat(sideLength);
    const result = "乙".repeat(sideLength);
    const diff = buildRevisionDiff(source, result);

    expect(diff).toEqual({
      mode: "comparison",
      source,
      result,
      reason: "complexity-limit",
    });
  });
});
