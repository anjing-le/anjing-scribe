import { describe, expect, it } from "vitest";

import { analyzeLocalWriting, applyLocalSuggestion } from "./localRules";

describe("analyzeLocalWriting", () => {
  it("finds spoken fillers, repetitions and imprecise wording in mixed text", () => {
    const text = "其实我很开心，然后我们我们出发。This is very very useful.";
    const issues = analyzeLocalWriting(text);

    expect(issues.some((issue) => issue.kind === "filler" && issue.excerpt === "其实")).toBe(true);
    expect(issues.some((issue) => issue.kind === "wording" && issue.excerpt === "很开心")).toBe(true);
    expect(issues.some((issue) => issue.kind === "repetition" && issue.excerpt === "我们我们")).toBe(true);
    expect(issues.some((issue) => issue.kind === "repetition" && issue.excerpt === "very very")).toBe(true);
  });

  it("does not inspect fenced code, inline code or markdown link destinations", () => {
    const text = [
      "正文其实可以检查。",
      "`其实很开心`",
      "```txt",
      "然后我们我们",
      "```",
      "[其实很开心](https://example.com/其实)",
    ].join("\n");
    const issues = analyzeLocalWriting(text);

    expect(issues).toHaveLength(1);
    expect(issues[0]?.excerpt).toBe("其实");
    expect(issues[0]?.from).toBe(2);
  });

  it("keeps UTF-16 offsets suitable for editor transactions", () => {
    const text = "🌙 今晚很开心。";
    const issue = analyzeLocalWriting(text).find((candidate) => candidate.excerpt === "很开心");

    expect(issue).toBeDefined();
    expect(text.slice(issue!.from, issue!.to)).toBe("很开心");
    expect(applyLocalSuggestion(text, issue!, "欣喜")).toBe("🌙 今晚欣喜。");
  });

  it("allows each rule family to be disabled", () => {
    const issues = analyzeLocalWriting("其实我们我们很开心", {
      fillers: false,
      repetitions: false,
      wording: true,
    });

    expect(issues.map((issue) => issue.kind)).toEqual(["wording"]);
  });
});
