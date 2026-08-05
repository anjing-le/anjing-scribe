import { describe, expect, it } from "vitest";

import {
  findLocalSuggestions,
  isLocalSuggestionCurrent,
  isRevisionTargetCurrent,
  resolveRevisionSource,
} from "./revision";

describe("isLocalSuggestionCurrent", () => {
  it("rejects a stale range that became protected Markdown before the debounce updates", () => {
    const originalText = "x很开心x";
    const protectedText = "`很开心`";
    const suggestion = findLocalSuggestions(originalText).find((item) => item.original === "很开心");

    expect(suggestion).toBeDefined();
    expect(protectedText.slice(suggestion!.from, suggestion!.to)).toBe(suggestion!.original);
    expect(isLocalSuggestionCurrent(protectedText, suggestion!)).toBe(false);
  });

  it("accepts a suggestion that still exists in the latest Markdown analysis", () => {
    const text = "今晚很开心。";
    const suggestion = findLocalSuggestions(text).find((item) => item.original === "很开心");

    expect(suggestion).toBeDefined();
    expect(isLocalSuggestionCurrent(text, suggestion!)).toBe(true);
  });
});

describe("resolveRevisionSource", () => {
  it("treats a whitespace-only LF line as a paragraph separator", () => {
    const documentText = "第一段\n \n第二段";
    const from = documentText.indexOf("第二段");

    expect(resolveRevisionSource(documentText, {
      from: from + 1,
      to: from + 1,
      head: from + 1,
    })).toEqual({
      text: "第二段",
      target: { from, to: documentText.length, documentText },
    });
  });

  it("supports CRLF, tabs, and consecutive blank lines", () => {
    const documentText = "alpha\r\n\t\r\nbeta\r\n \r\n\r\ngamma";
    const from = documentText.indexOf("beta");

    expect(resolveRevisionSource(documentText, {
      from: from + 2,
      to: from + 2,
      head: from + 2,
    }).text).toBe("beta");
  });

  it("keeps an explicit selection exact", () => {
    const documentText = "第一段\n \n第二段";

    expect(resolveRevisionSource(documentText, {
      from: 1,
      to: 4,
      head: 4,
    })).toEqual({
      text: "一段\n",
      target: { from: 1, to: 4, documentText },
    });
  });

  it("does not select surrounding paragraphs while the cursor is inside a separator", () => {
    const documentText = "first\n \nsecond";
    const cursor = documentText.indexOf(" ");

    expect(resolveRevisionSource(documentText, {
      from: cursor,
      to: cursor,
      head: cursor,
    }).text).toBe("");
  });
});

describe("isRevisionTargetCurrent", () => {
  it("accepts the exact document snapshot and selected source", () => {
    const documentText = "foo foo foo";
    const target = { from: 4, to: 7, documentText };

    expect(isRevisionTargetCurrent(documentText, target, "foo")).toBe(true);
  });

  it("rejects a shifted repeated string even when the old range still matches", () => {
    const documentText = "foo foo foo";
    const target = { from: 4, to: 7, documentText };
    const changedDocumentText = `foo ${documentText}`;

    expect(changedDocumentText.slice(target.from, target.to)).toBe("foo");
    expect(isRevisionTargetCurrent(changedDocumentText, target, "foo")).toBe(false);
  });

  it("rejects a changed source inside an otherwise matching range", () => {
    const documentText = "foo foo foo";
    const target = { from: 4, to: 7, documentText };

    expect(isRevisionTargetCurrent(documentText, target, "bar")).toBe(false);
  });
});
