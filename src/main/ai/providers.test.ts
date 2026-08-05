import { afterEach, describe, expect, it, vi } from "vitest";

import type { AiProviderKind } from "../../shared/contracts";
import type { ProviderRequest } from "./providers";
import { streamRevision } from "./providers";

const encoder = new TextEncoder();

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("streamRevision SSE", () => {
  it("accepts an OpenAI [DONE] event at EOF without a final empty line", async () => {
    mockSse([
      'data: {"choices":[{"delta":{"content":"尾字"}}]}\n\n',
      "data: [DO",
      "NE]",
    ]);
    const deltas: string[] = [];

    const result = await streamRevision(request("openai-compatible"), new AbortController().signal, (delta) => {
      deltas.push(delta);
    });

    expect(result.text).toBe("尾字");
    expect(deltas).toEqual(["尾字"]);
  });

  it("parses OpenAI CRLF delimiters split across network chunks", async () => {
    mockSse([
      'data: {"choices":[{"delta":{"content":"甲"}}]}\r',
      "\n\r",
      "\ndata: [DONE]\r",
      "\n\r",
      "\n",
    ]);

    const result = await streamRevision(
      request("openai-compatible"),
      new AbortController().signal,
      () => undefined,
    );

    expect(result.text).toBe("甲");
  });

  it("flushes the final OpenAI delta but rejects EOF without [DONE]", async () => {
    mockSse(['data: {"choices":[{"delta":{"content":"未完尾字"}}]}']);
    const deltas: string[] = [];

    const promise = streamRevision(request("openai-compatible"), new AbortController().signal, (delta) => {
      deltas.push(delta);
    });

    await expect(promise).rejects.toMatchObject({
      code: "PROVIDER_ERROR",
      message: expect.stringContaining("[DONE]"),
      details: expect.objectContaining({ provider: "OpenAI-compatible", eventIndex: 1 }),
    });
    expect(deltas).toEqual(["未完尾字"]);
  });

  it("returns a diagnosable provider error for malformed OpenAI event JSON", async () => {
    mockSse(['data: {"choices":\n\ndata: [DONE]\n\n']);

    await expect(
      streamRevision(request("openai-compatible"), new AbortController().signal, () => undefined),
    ).rejects.toMatchObject({
      code: "PROVIDER_ERROR",
      message: expect.stringContaining("不是有效 JSON"),
      details: expect.objectContaining({ provider: "OpenAI-compatible", eventIndex: 1 }),
    });
  });

  it("accepts Anthropic only after a matching message_stop event", async () => {
    mockSse([
      'event: message_start\ndata: {"type":"message_start","message":{"usage":{"input_tokens":3}}}\n\n',
      'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"你好"}}\n\n',
      'event: message_stop\ndata: {"type":"message_stop"}',
    ]);
    const deltas: string[] = [];

    const result = await streamRevision(request("anthropic"), new AbortController().signal, (delta) => {
      deltas.push(delta);
    });

    expect(result).toEqual({ text: "你好", usage: { inputTokens: 3, outputTokens: undefined } });
    expect(deltas).toEqual(["你好"]);
  });

  it("rejects an Anthropic stream that ends before message_stop", async () => {
    mockSse([
      'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"未完"}}',
    ]);
    const deltas: string[] = [];

    const promise = streamRevision(request("anthropic"), new AbortController().signal, (delta) => {
      deltas.push(delta);
    });

    await expect(promise).rejects.toMatchObject({
      code: "PROVIDER_ERROR",
      message: expect.stringContaining("message_stop"),
      details: expect.objectContaining({ provider: "Anthropic", eventIndex: 1 }),
    });
    expect(deltas).toEqual(["未完"]);
  });
});

function request(provider: AiProviderKind): ProviderRequest {
  return {
    provider,
    baseUrl: provider === "anthropic" ? "https://api.anthropic.test" : "https://api.openai.test/v1",
    model: "test-model",
    apiKey: "test-key",
    text: "原文",
    intent: "proofread",
  };
}

function mockSse(chunks: string[]): void {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(
      new Response(body, {
        status: 200,
        headers: { "content-type": "text/event-stream; charset=utf-8" },
      }),
    ),
  );
}
