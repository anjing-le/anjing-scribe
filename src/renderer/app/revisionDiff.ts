export const REVISION_DIFF_LIMITS = {
  maxCombinedCharacters: 12_000,
  maxTokensPerSide: 1_200,
  maxMatrixCells: 300_000,
} as const;

export type RevisionDiffPart = {
  type: "equal" | "insert" | "delete";
  text: string;
};

export type RevisionDiffResult =
  | { mode: "diff"; parts: RevisionDiffPart[] }
  | {
      mode: "comparison";
      source: string;
      result: string;
      reason: "character-limit" | "token-limit" | "complexity-limit";
    };

// Keep words together for Latin-script prose, but split CJK text by character so
// a short wording change does not make the whole sentence look replaced.
const TOKEN_PATTERN = /(\s+|[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]|[\p{L}\p{N}]+(?:['’\-][\p{L}\p{N}]+)*|.)/gu;

function tokenize(text: string): string[] {
  return text.match(TOKEN_PATTERN) ?? [];
}

function comparison(
  source: string,
  result: string,
  reason: Extract<RevisionDiffResult, { mode: "comparison" }>["reason"],
): RevisionDiffResult {
  return { mode: "comparison", source, result, reason };
}

function compact(parts: RevisionDiffPart[]): RevisionDiffPart[] {
  const compacted: RevisionDiffPart[] = [];

  for (const part of parts) {
    const previous = compacted.at(-1);
    if (previous?.type === part.type) {
      previous.text += part.text;
    } else if (part.text) {
      compacted.push({ ...part });
    }
  }

  return compacted;
}

export function buildRevisionDiff(source: string, result: string): RevisionDiffResult {
  if (source === result) {
    return { mode: "diff", parts: source ? [{ type: "equal", text: source }] : [] };
  }

  if (source.length + result.length > REVISION_DIFF_LIMITS.maxCombinedCharacters) {
    return comparison(source, result, "character-limit");
  }

  const sourceTokens = tokenize(source);
  const resultTokens = tokenize(result);

  if (
    sourceTokens.length > REVISION_DIFF_LIMITS.maxTokensPerSide
    || resultTokens.length > REVISION_DIFF_LIMITS.maxTokensPerSide
  ) {
    return comparison(source, result, "token-limit");
  }

  const columns = resultTokens.length + 1;
  const matrixCells = (sourceTokens.length + 1) * columns;
  if (matrixCells > REVISION_DIFF_LIMITS.maxMatrixCells) {
    return comparison(source, result, "complexity-limit");
  }

  const matrix = new Uint32Array(matrixCells);
  for (let sourceIndex = 1; sourceIndex <= sourceTokens.length; sourceIndex += 1) {
    const row = sourceIndex * columns;
    const previousRow = (sourceIndex - 1) * columns;
    for (let resultIndex = 1; resultIndex <= resultTokens.length; resultIndex += 1) {
      if (sourceTokens[sourceIndex - 1] === resultTokens[resultIndex - 1]) {
        matrix[row + resultIndex] = matrix[previousRow + resultIndex - 1]! + 1;
      } else {
        matrix[row + resultIndex] = Math.max(
          matrix[previousRow + resultIndex]!,
          matrix[row + resultIndex - 1]!,
        );
      }
    }
  }

  const reversed: RevisionDiffPart[] = [];
  let sourceIndex = sourceTokens.length;
  let resultIndex = resultTokens.length;

  while (sourceIndex > 0 && resultIndex > 0) {
    const sourceToken = sourceTokens[sourceIndex - 1]!;
    const resultToken = resultTokens[resultIndex - 1]!;
    if (sourceToken === resultToken) {
      reversed.push({ type: "equal", text: sourceToken });
      sourceIndex -= 1;
      resultIndex -= 1;
      continue;
    }

    const above = matrix[(sourceIndex - 1) * columns + resultIndex]!;
    const left = matrix[sourceIndex * columns + resultIndex - 1]!;
    if (above > left) {
      reversed.push({ type: "delete", text: sourceToken });
      sourceIndex -= 1;
    } else {
      reversed.push({ type: "insert", text: resultToken });
      resultIndex -= 1;
    }
  }

  while (sourceIndex > 0) {
    reversed.push({ type: "delete", text: sourceTokens[sourceIndex - 1]! });
    sourceIndex -= 1;
  }
  while (resultIndex > 0) {
    reversed.push({ type: "insert", text: resultTokens[resultIndex - 1]! });
    resultIndex -= 1;
  }

  return { mode: "diff", parts: compact(reversed.reverse()) };
}
