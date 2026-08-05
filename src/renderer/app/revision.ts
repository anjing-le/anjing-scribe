import { analyzeLocalWriting } from "../analysis/localRules";

export interface LocalSuggestion {
  id: string;
  from: number;
  to: number;
  original: string;
  replacement: string;
  label: string;
  explanation: string;
}

export function findLocalSuggestions(text: string): LocalSuggestion[] {
  const labels = {
    filler: "口述痕迹",
    repetition: "重复表达",
    wording: "表达可更准",
  } as const;

  return analyzeLocalWriting(text).slice(0, 24).map((issue) => ({
    id: issue.id,
    from: issue.from,
    to: issue.to,
    original: issue.excerpt,
    replacement: issue.replacements[0] ?? "",
    label: labels[issue.kind],
    explanation: issue.message,
  }));
}

/**
 * Revalidates a debounced suggestion against the editor's latest document.
 * Matching the old slice alone is insufficient because unchanged text can
 * become protected Markdown (for example, by replacing its surrounding
 * characters with backticks) without moving the suggestion range.
 */
export function isLocalSuggestionCurrent(
  text: string,
  suggestion: LocalSuggestion,
): boolean {
  if (
    suggestion.from < 0
    || suggestion.to < suggestion.from
    || suggestion.to > text.length
    || text.slice(suggestion.from, suggestion.to) !== suggestion.original
  ) {
    return false;
  }

  return analyzeLocalWriting(text).some((issue) => (
    issue.id === suggestion.id
    && issue.from === suggestion.from
    && issue.to === suggestion.to
    && issue.excerpt === suggestion.original
    && (issue.replacements[0] ?? "") === suggestion.replacement
  ));
}

export interface AiRevisionState {
  status: "idle" | "streaming" | "ready" | "error";
  source: string;
  result: string;
  message?: string;
}

export interface RevisionSelection {
  from: number;
  to: number;
  head: number;
}

export interface RevisionTarget {
  from: number;
  to: number;
  documentText: string;
}

export interface RevisionSource {
  text: string;
  target: RevisionTarget;
}

const paragraphSeparator = /\r?\n(?:[^\S\r\n]*\r?\n)+/g;

function clampPosition(position: number, documentLength: number): number {
  return Math.max(0, Math.min(position, documentLength));
}

/**
 * Resolves the selected text, or the Markdown paragraph around the cursor.
 * A whitespace-only line is a paragraph separator for both LF and CRLF text.
 */
export function resolveRevisionSource(
  documentText: string,
  selection: RevisionSelection,
): RevisionSource {
  const from = clampPosition(Math.min(selection.from, selection.to), documentText.length);
  const to = clampPosition(Math.max(selection.from, selection.to), documentText.length);
  if (from !== to) {
    return {
      text: documentText.slice(from, to),
      target: { from, to, documentText },
    };
  }

  const cursor = clampPosition(selection.head, documentText.length);
  let paragraphFrom = 0;
  let paragraphTo = documentText.length;

  paragraphSeparator.lastIndex = 0;
  for (let match = paragraphSeparator.exec(documentText); match; match = paragraphSeparator.exec(documentText)) {
    const separatorFrom = match.index;
    const separatorTo = separatorFrom + match[0].length;

    if (cursor > separatorFrom && cursor < separatorTo) {
      return {
        text: "",
        target: { from: cursor, to: cursor, documentText },
      };
    }
    if (separatorTo <= cursor) {
      paragraphFrom = separatorTo;
      continue;
    }
    if (separatorFrom >= cursor) {
      paragraphTo = separatorFrom;
      break;
    }
  }

  return {
    text: documentText.slice(paragraphFrom, paragraphTo),
    target: { from: paragraphFrom, to: paragraphTo, documentText },
  };
}

/**
 * A revision is valid only against the exact document snapshot it was created
 * from. Checking the selected slice alone is unsafe when the document contains
 * repeated text and an edit shifts the original range.
 */
export function isRevisionTargetCurrent(
  currentDocumentText: string,
  target: RevisionTarget,
  source: string,
): boolean {
  return currentDocumentText === target.documentText
    && currentDocumentText.slice(target.from, target.to) === source;
}
