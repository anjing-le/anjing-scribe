import type { AiProviderKind, AiUsage, RevisionIntent } from "../../shared/contracts";
import { ServiceError } from "../errors";
import type { SseEvent } from "./sse";
import { readSseEvents } from "./sse";

export interface ProviderRequest {
  provider: AiProviderKind;
  baseUrl: string;
  model: string;
  apiKey: string;
  text: string;
  intent: RevisionIntent;
  instruction?: string;
}

export interface ProviderResult {
  text: string;
  usage?: AiUsage;
}

type DeltaHandler = (text: string) => void;

const INTENT_INSTRUCTIONS: Record<RevisionIntent, string> = {
  proofread: "只修正错别字、标点、病句和明显的语法问题。",
  clarify: "在不改变含义和作者语气的前提下，让表达更清楚。",
  concise: "删除冗余和重复，让表达更简洁，但不要删掉事实与情绪。",
  "spoken-to-written": "修复口述转写的标点、口头禅、重复和断句，使其成为自然书面语。",
};

export async function streamRevision(
  request: ProviderRequest,
  signal: AbortSignal,
  onDelta: DeltaHandler,
): Promise<ProviderResult> {
  if (request.provider === "anthropic") return streamAnthropic(request, signal, onDelta);
  return streamOpenAiCompatible(request, signal, onDelta);
}

async function streamOpenAiCompatible(
  request: ProviderRequest,
  signal: AbortSignal,
  onDelta: DeltaHandler,
): Promise<ProviderResult> {
  const response = await providerFetch(
    openAiEndpoint(request.baseUrl),
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${request.apiKey}`,
      },
      body: JSON.stringify({
        model: request.model,
        stream: true,
        stream_options: { include_usage: true },
        temperature: 0.2,
        messages: [
          { role: "system", content: revisionSystemPrompt(request.intent, request.instruction) },
          { role: "user", content: request.text },
        ],
      }),
      signal,
    },
    "OpenAI-compatible",
  );

  if (!isEventStream(response)) {
    const payload = (await response.json()) as OpenAiResponse;
    const text = extractOpenAiText(payload);
    if (text) onDelta(text);
    return { text, usage: normalizeOpenAiUsage(payload.usage) };
  }

  let text = "";
  let usage: AiUsage | undefined;
  let eventIndex = 0;
  let completed = false;
  for await (const event of readSseEvents(response.body!, signal)) {
    eventIndex += 1;
    if (event.data.trim() === "[DONE]") {
      completed = true;
      break;
    }
    const payload = parseStreamJson<OpenAiChunk>("OpenAI-compatible", event, eventIndex);
    if (payload.error) throw providerPayloadError("OpenAI-compatible", payload.error);
    const delta = extractOpenAiDelta(payload);
    if (delta) {
      text += delta;
      onDelta(delta);
    }
    usage = normalizeOpenAiUsage(payload.usage) ?? usage;
  }
  if (!completed) {
    throw streamProtocolError(
      "OpenAI-compatible",
      "连接在 [DONE] 终止标记之前结束",
      eventIndex,
    );
  }
  return { text, usage };
}

async function streamAnthropic(
  request: ProviderRequest,
  signal: AbortSignal,
  onDelta: DeltaHandler,
): Promise<ProviderResult> {
  const response = await providerFetch(
    anthropicEndpoint(request.baseUrl),
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": request.apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: request.model,
        max_tokens: 4096,
        stream: true,
        temperature: 0.2,
        system: revisionSystemPrompt(request.intent, request.instruction),
        messages: [{ role: "user", content: request.text }],
      }),
      signal,
    },
    "Anthropic",
  );

  if (!isEventStream(response)) {
    const payload = (await response.json()) as AnthropicResponse;
    const text = payload.content?.flatMap((block) => (block.type === "text" ? [block.text ?? ""] : [])).join("") ?? "";
    if (text) onDelta(text);
    return { text, usage: normalizeAnthropicUsage(payload.usage) };
  }

  let text = "";
  let usage: AiUsage | undefined;
  let eventIndex = 0;
  let completed = false;
  for await (const event of readSseEvents(response.body!, signal)) {
    eventIndex += 1;
    const payload = parseStreamJson<AnthropicStreamEvent>("Anthropic", event, eventIndex);
    if (typeof payload.type !== "string" || payload.type.length === 0) {
      throw streamProtocolError("Anthropic", `第 ${eventIndex} 个 SSE 事件缺少 type`, eventIndex, event.event);
    }
    if (event.event && event.event !== payload.type) {
      throw streamProtocolError(
        "Anthropic",
        `第 ${eventIndex} 个 SSE 事件名与 payload type 不一致`,
        eventIndex,
        event.event,
      );
    }
    if (payload.type === "error") throw providerPayloadError("Anthropic", payload.error);
    if (payload.type === "message_start") usage = normalizeAnthropicUsage(payload.message?.usage);
    if (payload.type === "message_delta") usage = { ...usage, ...normalizeAnthropicUsage(payload.usage) };
    if (payload.type === "content_block_delta" && payload.delta?.type === "text_delta" && payload.delta.text) {
      text += payload.delta.text;
      onDelta(payload.delta.text);
    }
    if (payload.type === "message_stop") {
      completed = true;
      break;
    }
  }
  if (!completed) {
    throw streamProtocolError(
      "Anthropic",
      "连接在 message_stop 终止事件之前结束",
      eventIndex,
    );
  }
  return { text, usage };
}

function revisionSystemPrompt(intent: RevisionIntent, customInstruction?: string): string {
  return [
    "你是写作者的克制型文字编辑，不是代写作者。",
    INTENT_INSTRUCTIONS[intent],
    "保留原文的事实、观点、人称、Markdown 结构和语言。不要解释修改，不要添加标题或代码围栏，只返回修订后的完整文本。",
    customInstruction ? `作者的额外要求：${customInstruction}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

function openAiEndpoint(baseUrl: string): string {
  const url = new URL(baseUrl);
  const path = url.pathname.replace(/\/$/, "");
  if (/\/chat\/completions$/i.test(path)) return url.toString();
  if (/\/v\d+(?:\.\d+)?$/i.test(path)) url.pathname = `${path}/chat/completions`;
  else url.pathname = `${path}/v1/chat/completions`;
  return url.toString();
}

function anthropicEndpoint(baseUrl: string): string {
  const url = new URL(baseUrl);
  const path = url.pathname.replace(/\/$/, "");
  if (/\/v1\/messages$/i.test(path)) return url.toString();
  url.pathname = /\/v1$/i.test(path) ? `${path}/messages` : `${path}/v1/messages`;
  return url.toString();
}

async function providerFetch(url: string, init: RequestInit, providerName: string): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(url, init);
  } catch (error) {
    if (isAbortError(error)) throw error;
    throw new ServiceError("NETWORK_ERROR", `无法连接 ${providerName} 服务`, { retryable: true, cause: error });
  }
  if (!response.ok) {
    // Drain a bounded amount so the connection can be reused, but never forward an
    // upstream body: some gateways echo request headers in diagnostics.
    await readBoundedErrorBody(response).catch(() => undefined);
    throw new ServiceError("PROVIDER_ERROR", `${providerName} 返回了 HTTP ${response.status}`, {
      retryable: response.status === 408 || response.status === 429 || response.status >= 500,
      details: { status: response.status },
    });
  }
  if (!response.body) throw new ServiceError("PROVIDER_ERROR", `${providerName} 没有返回内容`, { retryable: true });
  return response;
}

function isEventStream(response: Response): boolean {
  return response.headers.get("content-type")?.toLowerCase().includes("text/event-stream") ?? false;
}

function extractOpenAiDelta(payload: OpenAiChunk): string {
  const content = payload.choices?.[0]?.delta?.content;
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map((part) => (part.type === "text" ? part.text ?? "" : "")).join("");
  return "";
}

function extractOpenAiText(payload: OpenAiResponse): string {
  const content = payload.choices?.[0]?.message?.content;
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map((part) => (part.type === "text" ? part.text ?? "" : "")).join("");
  return "";
}

function normalizeOpenAiUsage(usage: OpenAiUsage | undefined): AiUsage | undefined {
  if (!usage) return undefined;
  return { inputTokens: usage.prompt_tokens, outputTokens: usage.completion_tokens };
}

function normalizeAnthropicUsage(usage: AnthropicUsage | undefined): AiUsage | undefined {
  if (!usage) return undefined;
  return { inputTokens: usage.input_tokens, outputTokens: usage.output_tokens };
}

function providerPayloadError(provider: string, error: unknown): ServiceError {
  const message =
    typeof error === "object" && error !== null && "message" in error && typeof error.message === "string"
      ? error.message.slice(0, 300)
      : "服务返回错误";
  return new ServiceError("PROVIDER_ERROR", `${provider}: ${message}`, { retryable: false });
}

function parseStreamJson<T>(provider: string, event: SseEvent, eventIndex: number): T {
  let payload: unknown;
  try {
    payload = JSON.parse(event.data);
  } catch {
    throw streamProtocolError(
      provider,
      `第 ${eventIndex} 个 SSE 事件不是有效 JSON`,
      eventIndex,
      event.event,
    );
  }
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
    throw streamProtocolError(
      provider,
      `第 ${eventIndex} 个 SSE 事件的 JSON 顶层必须是对象`,
      eventIndex,
      event.event,
    );
  }
  return payload as T;
}

function streamProtocolError(
  provider: string,
  reason: string,
  eventIndex: number,
  eventType?: string,
): ServiceError {
  return new ServiceError("PROVIDER_ERROR", `${provider} 流式响应协议错误：${reason}`, {
    retryable: true,
    details: {
      provider,
      reason,
      eventIndex,
      ...(eventType ? { eventType } : {}),
    },
  });
}

async function readBoundedErrorBody(response: Response): Promise<void> {
  const reader = response.body?.getReader();
  if (!reader) return;
  let bytes = 0;
  while (bytes < 64 * 1024) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
  }
  await reader.cancel().catch(() => undefined);
}

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

interface OpenAiContentPart {
  type?: string;
  text?: string;
}

interface OpenAiUsage {
  prompt_tokens?: number;
  completion_tokens?: number;
}

interface OpenAiChunk {
  choices?: Array<{ delta?: { content?: string | OpenAiContentPart[] } }>;
  usage?: OpenAiUsage;
  error?: unknown;
}

interface OpenAiResponse {
  choices?: Array<{ message?: { content?: string | OpenAiContentPart[] } }>;
  usage?: OpenAiUsage;
}

interface AnthropicUsage {
  input_tokens?: number;
  output_tokens?: number;
}

interface AnthropicResponse {
  content?: Array<{ type?: string; text?: string }>;
  usage?: AnthropicUsage;
}

interface AnthropicStreamEvent {
  type?: string;
  delta?: { type?: string; text?: string };
  message?: { usage?: AnthropicUsage };
  usage?: AnthropicUsage;
  error?: unknown;
}
