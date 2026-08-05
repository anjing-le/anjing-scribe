import { randomUUID } from "node:crypto";

import type { AiProviderKind, AiStreamEvent, StartRevisionRequest, StartedRevision } from "../../shared/contracts";
import { ServiceError, toAppError } from "../errors";
import { SettingsStore } from "../settings-store";
import { assertOneOf, assertRecord, assertString } from "../validation";
import { streamRevision } from "./providers";

const INTENTS = ["proofread", "clarify", "concise", "spoken-to-written"] as const;
const PROVIDERS = ["openai-compatible", "anthropic"] as const;
const MAX_REVISION_LENGTH = 80_000;

interface ActiveRevision {
  ownerId: number;
  abortController: AbortController;
}

export class AiService {
  private readonly active = new Map<string, ActiveRevision>();

  constructor(private readonly settingsStore: SettingsStore) {}

  async start(
    ownerId: number,
    send: (event: AiStreamEvent) => void,
    value: unknown,
  ): Promise<StartedRevision> {
    const request = this.parseRequest(value);
    const settings = await this.settingsStore.get();
    const provider = request.provider ?? settings.ai.activeProvider;
    const configuration = provider === "anthropic" ? settings.ai.anthropic : settings.ai.openaiCompatible;
    if (!configuration.model) {
      throw new ServiceError("PROVIDER_NOT_CONFIGURED", "请先在设置中填写模型名称");
    }
    const apiKey = await this.settingsStore.getApiKey(provider);
    if (!apiKey) throw new ServiceError("PROVIDER_NOT_CONFIGURED", "请先在设置中保存 API Key");

    const streamId = randomUUID();
    const abortController = new AbortController();
    this.active.set(streamId, { ownerId, abortController });
    // Start on the next event-loop turn so the invoke response (and therefore
    // the stream id) reaches the renderer before any delta events can arrive.
    setTimeout(() => {
      void this.run(
        streamId,
        send,
        {
          provider,
          baseUrl: configuration.baseUrl,
          model: configuration.model,
          apiKey,
          text: request.text,
          intent: request.intent,
          instruction: request.instruction,
        },
        abortController,
      );
    }, 0);
    return { streamId };
  }

  async cancel(ownerId: number, streamIdValue: unknown): Promise<void> {
    const streamId = assertString(streamIdValue, "修订任务标识", { min: 1, max: 128, trim: true });
    const active = this.active.get(streamId);
    if (!active || active.ownerId !== ownerId) return;
    active.abortController.abort();
  }

  disposeOwner(ownerId: number): void {
    for (const [streamId, active] of this.active) {
      if (active.ownerId === ownerId) {
        active.abortController.abort();
        this.active.delete(streamId);
      }
    }
  }

  dispose(): void {
    for (const active of this.active.values()) active.abortController.abort();
    this.active.clear();
  }

  private async run(
    streamId: string,
    send: (event: AiStreamEvent) => void,
    request: Parameters<typeof streamRevision>[0],
    abortController: AbortController,
  ): Promise<void> {
    send({ streamId, type: "started" });
    try {
      const result = await streamRevision(request, abortController.signal, (text) => {
        if (!abortController.signal.aborted) send({ streamId, type: "delta", text });
      });
      if (abortController.signal.aborted) send({ streamId, type: "cancelled" });
      else send({ streamId, type: "completed", text: result.text, usage: result.usage });
    } catch (error) {
      if (abortController.signal.aborted || isAbortError(error)) send({ streamId, type: "cancelled" });
      else send({ streamId, type: "error", error: toAppError(error, "模型修订失败") });
    } finally {
      this.active.delete(streamId);
    }
  }

  private parseRequest(value: unknown): StartRevisionRequest {
    assertRecord(value, "模型修订参数");
    const provider = value.provider === undefined ? undefined : assertOneOf(value.provider, "模型服务", PROVIDERS);
    const instruction =
      value.instruction === undefined
        ? undefined
        : assertString(value.instruction, "额外要求", { max: 2_000, trim: true });
    return {
      provider: provider as AiProviderKind | undefined,
      text: assertString(value.text, "待修订文字", { min: 1, max: MAX_REVISION_LENGTH }),
      intent: assertOneOf(value.intent, "修订方式", INTENTS),
      ...(instruction ? { instruction } : {}),
    };
  }
}

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}
