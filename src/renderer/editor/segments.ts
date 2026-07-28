import type { Text } from "@codemirror/state";

import type { FocusMode, TextRange } from "./types";

const SENTENCE_TERMINATORS = new Set([
  ".",
  "!",
  "?",
  "。",
  "！",
  "？",
  "｡",
  "．",
  "…",
]);

const SENTENCE_CLOSERS = new Set([
  '"',
  "'",
  "”",
  "’",
  "」",
  "』",
  "】",
  "》",
  "〉",
  "〕",
  "〗",
  "〙",
  "〛",
  ")",
  "）",
  "]",
  "］",
  "}",
  "｝",
]);

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value));
}

function isBlank(value: string): boolean {
  return /^\s*$/.test(value);
}

function isDecimalPoint(text: string, index: number): boolean {
  return (
    text.charAt(index) === "." &&
    index > 0 &&
    index + 1 < text.length &&
    /\d/.test(text.charAt(index - 1)) &&
    /\d/.test(text.charAt(index + 1))
  );
}

function rangeContainingPosition(
  ranges: readonly TextRange[],
  position: number,
): TextRange | undefined {
  return ranges.find((range, index) => {
    const isLast = index === ranges.length - 1;
    return (
      position >= range.from &&
      (position < range.to || (isLast && position === range.to))
    );
  });
}

/**
 * Splits a block into stable UTF-16 ranges. Whitespace following punctuation is
 * kept with the preceding sentence, so the ranges cover the input without gaps.
 */
export function splitSentenceRanges(text: string): TextRange[] {
  if (text.length === 0) return [];

  const ranges: TextRange[] = [];
  let sentenceStart = 0;
  let index = 0;

  while (index < text.length) {
    const character = text.charAt(index);
    if (!SENTENCE_TERMINATORS.has(character) || isDecimalPoint(text, index)) {
      index += 1;
      continue;
    }

    // Repeated punctuation and ellipses belong to the same sentence ending.
    let sentenceEnd = index + 1;
    while (
      sentenceEnd < text.length &&
      SENTENCE_TERMINATORS.has(text.charAt(sentenceEnd))
    ) {
      sentenceEnd += 1;
    }
    while (
      sentenceEnd < text.length &&
      SENTENCE_CLOSERS.has(text.charAt(sentenceEnd))
    ) {
      sentenceEnd += 1;
    }
    while (sentenceEnd < text.length && /\s/.test(text.charAt(sentenceEnd))) {
      sentenceEnd += 1;
    }

    ranges.push({ from: sentenceStart, to: sentenceEnd });
    sentenceStart = sentenceEnd;
    index = sentenceEnd;
  }

  if (sentenceStart < text.length) {
    ranges.push({ from: sentenceStart, to: text.length });
  }

  return ranges;
}

interface LineRange extends TextRange {
  blank: boolean;
}

function stringLineRanges(text: string): LineRange[] {
  const lines: LineRange[] = [];
  let from = 0;

  for (let index = 0; index <= text.length; index += 1) {
    if (index !== text.length && text[index] !== "\n") continue;
    const lineText = text.slice(from, index).replace(/\r$/, "");
    lines.push({ from, to: index, blank: isBlank(lineText) });
    from = index + 1;
  }

  return lines;
}

/** Returns the Markdown paragraph containing position, using blank lines as boundaries. */
export function paragraphRangeAt(text: string, position: number): TextRange {
  const safePosition = clamp(position, 0, text.length);
  const lines = stringLineRanges(text);
  let lineIndex = lines.findIndex((line, index) => {
    if (safePosition <= line.to) return true;
    return index === lines.length - 1;
  });
  if (lineIndex < 0) lineIndex = Math.max(0, lines.length - 1);

  const currentLine = lines[lineIndex];
  if (!currentLine) return { from: safePosition, to: safePosition };
  if (currentLine.blank) {
    return { from: currentLine.from, to: currentLine.to };
  }

  let first = lineIndex;
  let last = lineIndex;
  while (first > 0 && !lines[first - 1]?.blank) first -= 1;
  while (last + 1 < lines.length && !lines[last + 1]?.blank) last += 1;

  return {
    from: lines[first]?.from ?? currentLine.from,
    to: lines[last]?.to ?? currentLine.to,
  };
}

/**
 * Text variant used by the editor. It scans only neighboring lines instead of
 * flattening the complete document on every cursor move.
 */
export function paragraphRangeAtDocument(
  document: Text,
  position: number,
): TextRange {
  const safePosition = clamp(position, 0, document.length);
  const line = document.lineAt(safePosition);
  if (isBlank(line.text)) return { from: line.from, to: line.to };

  let firstLine = line;
  let lastLine = line;

  while (firstLine.number > 1) {
    const previous = document.line(firstLine.number - 1);
    if (isBlank(previous.text)) break;
    firstLine = previous;
  }

  while (lastLine.number < document.lines) {
    const next = document.line(lastLine.number + 1);
    if (isBlank(next.text)) break;
    lastLine = next;
  }

  return { from: firstLine.from, to: lastLine.to };
}

export function sentenceRangeAt(text: string, position: number): TextRange {
  if (text.length === 0) return { from: 0, to: 0 };

  const safePosition = clamp(position, 0, text.length);
  const paragraph = paragraphRangeAt(text, safePosition);
  const paragraphText = text.slice(paragraph.from, paragraph.to);
  const sentenceRanges = splitSentenceRanges(paragraphText);

  if (sentenceRanges.length === 0) return paragraph;

  const localPosition = safePosition - paragraph.from;
  const sentence =
    rangeContainingPosition(sentenceRanges, localPosition) ??
    sentenceRanges[sentenceRanges.length - 1];

  if (!sentence) return paragraph;

  return {
    from: paragraph.from + sentence.from,
    to: paragraph.from + sentence.to,
  };
}

export function focusRangeAtDocument(
  document: Text,
  position: number,
  mode: FocusMode,
): TextRange | null {
  if (mode === "off") return null;

  const paragraph = paragraphRangeAtDocument(document, position);
  if (mode === "paragraph" || paragraph.from === paragraph.to) {
    return paragraph;
  }

  const paragraphText = document.sliceString(paragraph.from, paragraph.to);
  const localPosition = clamp(position - paragraph.from, 0, paragraphText.length);
  const sentenceRanges = splitSentenceRanges(paragraphText);
  const sentence =
    rangeContainingPosition(sentenceRanges, localPosition) ??
    sentenceRanges[sentenceRanges.length - 1];

  if (!sentence) return paragraph;
  return {
    from: paragraph.from + sentence.from,
    to: paragraph.from + sentence.to,
  };
}
