export type LocalWritingIssueKind = "filler" | "repetition" | "wording";

export interface LocalWritingIssue {
  id: string;
  kind: LocalWritingIssueKind;
  from: number;
  to: number;
  excerpt: string;
  message: string;
  replacements: string[];
}

export interface LocalRuleOptions {
  fillers?: boolean;
  repetitions?: boolean;
  wording?: boolean;
}

interface Rule {
  pattern: RegExp;
  message: string;
  replacements: string[];
}

interface Range {
  from: number;
  to: number;
}

const fillerRules: Rule[] = [
  { pattern: /其实/gu, message: "如果不影响原意，可以删去这个口头连接词。", replacements: [] },
  { pattern: /然后/gu, message: "连续叙述时，可以换成更明确的动作或直接删去。", replacements: ["接着", "随后"] },
  { pattern: /就是/gu, message: "这里可能保留了口述痕迹，试着直接说结论。", replacements: [] },
  { pattern: /(?:那个|这个)(?:，|,)?(?:嗯|呃)?/gu, message: "这里像是思考停顿，可以在成稿中删去。", replacements: [] },
  { pattern: /(?:嗯|呃|额|啊)(?:……|…|，|,)?/gu, message: "这是常见的语音填充词。", replacements: [] },
  { pattern: /\b(?:actually|basically|literally|you know)\b/giu, message: "This may be a spoken filler; remove it if the sentence stays clear.", replacements: [] },
];

const wordingRules: Rule[] = [
  { pattern: /很开心/gu, message: "可以换成更具体的情绪。", replacements: ["欣喜", "雀跃", "兴奋"] },
  { pattern: /很难过/gu, message: "可以换成更具体的情绪。", replacements: ["失落", "悲伤", "沮丧"] },
  { pattern: /很害怕/gu, message: "可以换成更具体的感受。", replacements: ["恐惧", "忐忑", "不安"] },
  { pattern: /很多/gu, message: "可以让数量或程度更准确。", replacements: ["许多", "大量", "丰富"] },
  { pattern: /很快/gu, message: "可以使用更凝练的表达。", replacements: ["迅速", "很快地", "不久"] },
  { pattern: /想想/gu, message: "可以明确是在回顾、反思还是设想。", replacements: ["反思", "回顾", "设想"] },
  { pattern: /\bvery\s+(?:good|bad|happy|sad)\b/giu, message: "A more precise adjective may carry the tone better.", replacements: [] },
];

const commonReduplications = new Set([
  "安安静静",
  "断断续续",
  "高高兴兴",
  "清清楚楚",
  "认认真真",
  "时时刻刻",
  "许许多多",
  "隐隐约约",
]);

function collectProtectedRanges(text: string): Range[] {
  const ranges: Range[] = [];
  const patterns = [
    /(^|\n)[ \t]*(?:```|~~~)[^\n]*\n[\s\S]*?(?:\n[ \t]*(?:```|~~~)(?=\n|$)|$)/g,
    /`[^`\n]+`/g,
    /!?(?:\[[^\]\n]*\])\([^\n)]+\)/g,
  ];

  for (const pattern of patterns) {
    for (const match of text.matchAll(pattern)) {
      const from = match.index ?? 0;
      ranges.push({ from, to: from + match[0].length });
    }
  }

  return ranges.sort((left, right) => left.from - right.from);
}

function overlapsProtected(from: number, to: number, ranges: Range[]): boolean {
  return ranges.some((range) => from < range.to && to > range.from);
}

function issueId(kind: LocalWritingIssueKind, from: number, to: number, excerpt: string): string {
  let hash = 2166136261;
  for (const character of excerpt) {
    hash ^= character.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 16777619);
  }
  return `${kind}:${from}:${to}:${(hash >>> 0).toString(36)}`;
}

function addRuleMatches(
  text: string,
  kind: LocalWritingIssueKind,
  rules: Rule[],
  protectedRanges: Range[],
  issues: LocalWritingIssue[],
): void {
  for (const rule of rules) {
    for (const match of text.matchAll(rule.pattern)) {
      const from = match.index ?? 0;
      const to = from + match[0].length;
      if (overlapsProtected(from, to, protectedRanges)) continue;

      issues.push({
        id: issueId(kind, from, to, match[0]),
        kind,
        from,
        to,
        excerpt: match[0],
        message: rule.message,
        replacements: rule.replacements,
      });
    }
  }
}

function addRepetitionMatches(
  text: string,
  protectedRanges: Range[],
  issues: LocalWritingIssue[],
): void {
  const patterns = [
    {
      pattern: /\b([\p{L}][\p{L}'-]{1,24})(?:[ \t]+\1)\b/giu,
      excerpt: (match: RegExpMatchArray) => match[0],
      replacement: (match: RegExpMatchArray) => match[1] ?? "",
    },
    {
      pattern: /([\p{Script=Han}]{2,8})\1/gu,
      excerpt: (match: RegExpMatchArray) => match[0],
      replacement: (match: RegExpMatchArray) => match[1] ?? "",
    },
    {
      pattern: /([，。！？,.!?])\1+/gu,
      excerpt: (match: RegExpMatchArray) => match[0],
      replacement: (match: RegExpMatchArray) => match[1] ?? "",
    },
  ];

  for (const { pattern, excerpt, replacement } of patterns) {
    for (const match of text.matchAll(pattern)) {
      const value = excerpt(match);
      if (commonReduplications.has(value)) continue;

      const from = match.index ?? 0;
      const to = from + value.length;
      if (overlapsProtected(from, to, protectedRanges)) continue;

      issues.push({
        id: issueId("repetition", from, to, value),
        kind: "repetition",
        from,
        to,
        excerpt: value,
        message: "这里出现了连续重复，可能来自口述停顿或误识别。",
        replacements: [replacement(match)].filter(Boolean),
      });
    }
  }
}

export function analyzeLocalWriting(
  text: string,
  options: LocalRuleOptions = {},
): LocalWritingIssue[] {
  const enabled = {
    fillers: options.fillers ?? true,
    repetitions: options.repetitions ?? true,
    wording: options.wording ?? true,
  };
  const protectedRanges = collectProtectedRanges(text);
  const issues: LocalWritingIssue[] = [];

  if (enabled.fillers) addRuleMatches(text, "filler", fillerRules, protectedRanges, issues);
  if (enabled.wording) addRuleMatches(text, "wording", wordingRules, protectedRanges, issues);
  if (enabled.repetitions) addRepetitionMatches(text, protectedRanges, issues);

  const unique = new Map<string, LocalWritingIssue>();
  for (const issue of issues) unique.set(`${issue.kind}:${issue.from}:${issue.to}`, issue);

  return [...unique.values()].sort((left, right) => left.from - right.from || left.to - right.to);
}

export function applyLocalSuggestion(
  text: string,
  issue: Pick<LocalWritingIssue, "from" | "to">,
  replacement: string,
): string {
  if (issue.from < 0 || issue.to < issue.from || issue.to > text.length) return text;
  return `${text.slice(0, issue.from)}${replacement}${text.slice(issue.to)}`;
}
