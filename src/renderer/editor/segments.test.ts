import { Text } from "@codemirror/state";
import { describe, expect, it } from "vitest";

import { inactiveVisibleRanges } from "./focusExtension";
import {
  focusRangeAtDocument,
  paragraphRangeAt,
  sentenceRangeAt,
  splitSentenceRanges,
} from "./segments";

function slices(text: string): string[] {
  return splitSentenceRanges(text).map((range) =>
    text.slice(range.from, range.to),
  );
}

describe("splitSentenceRanges", () => {
  it("segments continuous Chinese without losing whitespace", () => {
    const text = "今天下雨。  我们在窗边写字！下一句还在吗？";
    expect(slices(text)).toEqual([
      "今天下雨。  ",
      "我们在窗边写字！",
      "下一句还在吗？",
    ]);
    expect(slices(text).join("")).toBe(text);
  });

  it("handles Chinese, Japanese and English punctuation together", () => {
    const text =
      "先写中文。次は日本語です！ Then English? 最后一句没有标点";
    expect(slices(text)).toEqual([
      "先写中文。",
      "次は日本語です！ ",
      "Then English? ",
      "最后一句没有标点",
    ]);
  });

  it("keeps closing quotes and repeated punctuation with the sentence", () => {
    const text = "她说：“就这样吧！” 下一句……真的。";
    expect(slices(text)).toEqual([
      "她说：“就这样吧！” ",
      "下一句……",
      "真的。",
    ]);
  });

  it("does not split decimal numbers", () => {
    const text = "位置约为 0.45。Version 1.2 works.";
    expect(slices(text)).toEqual(["位置约为 0.45。", "Version 1.2 works."]);
  });
});

describe("paragraph and active range boundaries", () => {
  const text = "第一段第一行。\n第一段第二行。\n\n第二段。\n仍是第二段。";

  it("uses blank Markdown lines as paragraph boundaries", () => {
    const secondParagraph = paragraphRangeAt(text, text.indexOf("第二段"));
    expect(text.slice(secondParagraph.from, secondParagraph.to)).toBe(
      "第二段。\n仍是第二段。",
    );

    const blankLine = paragraphRangeAt(text, text.indexOf("\n\n") + 1);
    expect(blankLine.from).toBe(blankLine.to);
  });

  it("selects the sentence at a Chinese cursor position", () => {
    const range = sentenceRangeAt(text, text.indexOf("第二行"));
    expect(text.slice(range.from, range.to)).toBe("第一段第二行。");
  });

  it("moves to the next sentence at an exact range boundary", () => {
    const boundaryText = "第一句。第二句。";
    const range = sentenceRangeAt(boundaryText, boundaryText.indexOf("第二句"));
    expect(boundaryText.slice(range.from, range.to)).toBe("第二句。");
  });

  it("finds ranges from CodeMirror Text without flattening the document", () => {
    const document = Text.of(text.split("\n"));
    const paragraph = focusRangeAtDocument(
      document,
      text.indexOf("仍是"),
      "paragraph",
    );
    const sentence = focusRangeAtDocument(
      document,
      text.indexOf("仍是"),
      "sentence",
    );

    expect(document.sliceString(paragraph!.from, paragraph!.to)).toBe(
      "第二段。\n仍是第二段。",
    );
    expect(document.sliceString(sentence!.from, sentence!.to)).toBe(
      "仍是第二段。",
    );
    expect(focusRangeAtDocument(document, 0, "off")).toBeNull();
  });
});

describe("inactiveVisibleRanges", () => {
  it("dims only visible content outside the active range", () => {
    expect(
      inactiveVisibleRanges(
        [
          { from: 0, to: 40 },
          { from: 60, to: 100 },
        ],
        { from: 15, to: 75 },
      ),
    ).toEqual([
      { from: 0, to: 15 },
      { from: 75, to: 100 },
    ]);
  });

  it("returns full visible ranges when the active sentence is off screen", () => {
    expect(
      inactiveVisibleRanges([{ from: 100, to: 150 }], { from: 0, to: 20 }),
    ).toEqual([{ from: 100, to: 150 }]);
  });
});
