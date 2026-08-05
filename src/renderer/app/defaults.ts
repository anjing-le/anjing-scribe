import type {
  MarkdownDocument,
  PublicSettings,
  RecentFile,
} from "../../shared/contracts";

export const DEFAULT_SETTINGS: PublicSettings = {
  version: 1,
  appearance: {
    theme: "system",
    fontFamily: "Songti SC",
    fontSize: 19,
    focusMode: "sentence",
    typewriterMode: true,
    inactiveOpacity: 0.3,
    typewriterPosition: 0.45,
  },
  ai: {
    activeProvider: "openai-compatible",
    openaiCompatible: {
      baseUrl: "https://api.openai.com/v1",
      model: "",
      apiKeyConfigured: false,
    },
    anthropic: {
      baseUrl: "https://api.anthropic.com",
      model: "",
      apiKeyConfigured: false,
    },
  },
  voice: {
    modelDirectory: "",
    sampleRate: 16000,
  },
  updates: {
    autoCheck: true,
  },
};

export function createUntitledDocument(): MarkdownDocument {
  return {
    id: crypto.randomUUID(),
    path: null,
    title: "未命名稿件",
    content: "",
    lastSavedAt: null,
    recovered: false,
    revision: null,
  };
}

export const PREVIEW_RECENTS: RecentFile[] = [];

export function formatRelativeTime(date: string): string {
  const delta = Date.now() - new Date(date).getTime();
  if (!Number.isFinite(delta) || delta < 0) return "最近";
  if (delta < 60_000) return "刚刚";
  if (delta < 3_600_000) return `${Math.floor(delta / 60_000)} 分钟前`;
  if (delta < 86_400_000) return `${Math.floor(delta / 3_600_000)} 小时前`;
  if (delta < 604_800_000) return `${Math.floor(delta / 86_400_000)} 天前`;
  return new Intl.DateTimeFormat("zh-CN", {
    month: "short",
    day: "numeric",
  }).format(new Date(date));
}

export function countText(text: string): { characters: number; words: number } {
  const compact = text.replace(/\s/g, "");
  const latinWords = text.match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu) ?? [];
  const cjk = text.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu) ?? [];
  const nonCjkWords = latinWords.filter((word) => !/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(word));
  return { characters: compact.length, words: cjk.length + nonCjkWords.length };
}
