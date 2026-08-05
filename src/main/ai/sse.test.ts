import { describe, expect, it } from "vitest";

import { SseParser } from "./sse";

describe("SseParser", () => {
  it("flushes a final data event when EOF has no empty line", () => {
    const parser = new SseParser();

    expect(parser.push('data: {"text":"尾字"}', true)).toEqual([
      { data: '{"text":"尾字"}' },
    ]);
  });

  it("handles CRLF and a CRLF delimiter split across chunks", () => {
    const parser = new SseParser();

    expect(parser.push("event: delta\r")).toEqual([]);
    expect(parser.push("\ndata: first\r")).toEqual([]);
    expect(parser.push("\ndata: second\r\n\r")).toEqual([]);
    expect(parser.push("\n")).toEqual([
      { event: "delta", data: "first\nsecond" },
    ]);
  });
});
