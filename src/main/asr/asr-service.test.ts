import { EventEmitter } from "node:events";

import type { UtilityProcess, WebContents } from "electron";
import { describe, expect, it, vi } from "vitest";

import type { PublicSettings } from "../../shared/contracts";
import type { SettingsStore } from "../settings-store";
import type { AsrWorkerToMainMessage, MainToAsrWorkerMessage } from "./protocol";

const mocks = vi.hoisted(() => ({
  fork: vi.fn(),
}));

vi.mock("electron", () => ({
  utilityProcess: { fork: mocks.fork },
}));

vi.mock("./worker?modulePath", () => ({ default: "/mock/asr-worker.js" }));

import { AsrService } from "./asr-service";

class FakeUtilityProcess extends EventEmitter {
  readonly sent: MainToAsrWorkerMessage[] = [];
  killed = false;

  postMessage(message: MainToAsrWorkerMessage): void {
    this.sent.push(message);
  }

  kill(): boolean {
    this.killed = true;
    return true;
  }

  send(message: AsrWorkerToMainMessage): void {
    this.emit("message", message);
  }
}

const SETTINGS = {
  voice: { modelDirectory: "/models/paraformer", sampleRate: 16_000 },
} as PublicSettings;

describe("AsrService worker isolation", () => {
  it("ignores delayed messages and exits from a replaced worker", async () => {
    const first = new FakeUtilityProcess();
    const second = new FakeUtilityProcess();
    mocks.fork
      .mockReturnValueOnce(first as unknown as UtilityProcess)
      .mockReturnValueOnce(second as unknown as UtilityProcess);

    const settings = {
      get: vi.fn().mockResolvedValue(SETTINGS),
    } as unknown as SettingsStore;
    const owner = {
      id: 7,
      isDestroyed: () => false,
      send: vi.fn(),
    } as unknown as WebContents;
    const service = new AsrService(settings);

    const firstStart = service.start({}, owner);
    await vi.waitFor(() => expect(first.sent).toHaveLength(1));
    const firstSession = first.sent[0]?.sessionId;
    expect(firstSession).toBeTypeOf("string");
    first.send({ type: "ready", sessionId: firstSession!, sampleRate: 16_000 });
    await firstStart;

    const secondStart = service.start({}, owner);
    await vi.waitFor(() => expect(first.sent.at(-1)?.type).toBe("stop"));
    first.send({ type: "stopped", sessionId: firstSession! });
    await vi.waitFor(() => expect(mocks.fork).toHaveBeenCalledTimes(2));
    const secondSession = second.sent[0]?.sessionId;
    second.send({ type: "ready", sessionId: secondSession!, sampleRate: 16_000 });
    await secondStart;

    const eventCount = vi.mocked(owner.send).mock.calls.length;
    first.send({
      type: "error",
      sessionId: firstSession!,
      code: "RECOGNITION_FAILED",
      message: "stale failure",
    });
    first.emit("exit", 1);

    expect(service.getStatus()).toEqual({ state: "ready", sessionId: secondSession });
    expect(vi.mocked(owner.send)).toHaveBeenCalledTimes(eventCount);
    expect(second.killed).toBe(false);
    service.dispose();
  });

  it("shares an in-flight stop and does not replace its worker before acknowledgement", async () => {
    const first = new FakeUtilityProcess();
    const second = new FakeUtilityProcess();
    mocks.fork.mockReset();
    mocks.fork
      .mockReturnValueOnce(first as unknown as UtilityProcess)
      .mockReturnValueOnce(second as unknown as UtilityProcess);

    const settings = {
      get: vi.fn().mockResolvedValue(SETTINGS),
    } as unknown as SettingsStore;
    const owner = {
      id: 8,
      isDestroyed: () => false,
      send: vi.fn(),
    } as unknown as WebContents;
    const service = new AsrService(settings);

    const firstStart = service.start({}, owner);
    await vi.waitFor(() => expect(first.sent).toHaveLength(1));
    const firstSession = first.sent[0]!.sessionId;
    first.send({ type: "ready", sessionId: firstSession, sampleRate: 16_000 });
    await firstStart;

    const firstStop = service.stop(firstSession, owner);
    const duplicateStop = service.stop(firstSession, owner);
    const replacementStart = service.start({}, owner);
    await Promise.resolve();
    await Promise.resolve();

    expect(first.sent.filter((message) => message.type === "stop")).toHaveLength(1);
    expect(mocks.fork).toHaveBeenCalledTimes(1);

    first.send({ type: "stopped", sessionId: firstSession });
    await Promise.all([firstStop, duplicateStop]);
    await vi.waitFor(() => expect(mocks.fork).toHaveBeenCalledTimes(2));

    const secondSession = second.sent[0]!.sessionId;
    second.send({ type: "ready", sessionId: secondSession, sampleRate: 16_000 });
    await replacementStart;

    expect(service.getStatus()).toEqual({ state: "ready", sessionId: secondSession });
    expect(second.killed).toBe(false);
    service.dispose();
  });

  it("settles a loading start before replacing it with a newer request", async () => {
    const first = new FakeUtilityProcess();
    const second = new FakeUtilityProcess();
    mocks.fork.mockReset();
    mocks.fork
      .mockReturnValueOnce(first as unknown as UtilityProcess)
      .mockReturnValueOnce(second as unknown as UtilityProcess);

    const settings = {
      get: vi.fn().mockResolvedValue(SETTINGS),
    } as unknown as SettingsStore;
    const owner = {
      id: 9,
      isDestroyed: () => false,
      send: vi.fn(),
    } as unknown as WebContents;
    const service = new AsrService(settings);

    const firstStart = service.start({}, owner);
    const firstOutcome = firstStart.then(
      () => null,
      (error: unknown) => error,
    );
    await vi.waitFor(() => expect(first.sent[0]?.type).toBe("initialize"));
    const firstSession = first.sent[0]!.sessionId;

    const secondStart = service.start({}, owner);
    await vi.waitFor(() => expect(first.sent.at(-1)?.type).toBe("stop"));
    expect(await firstOutcome).toMatchObject({
      code: "ASR_ERROR",
      message: "本地语音启动已取消",
    });
    expect(mocks.fork).toHaveBeenCalledTimes(1);

    first.send({ type: "stopped", sessionId: firstSession });
    await vi.waitFor(() => expect(mocks.fork).toHaveBeenCalledTimes(2));
    const secondSession = second.sent[0]!.sessionId;
    second.send({ type: "ready", sessionId: secondSession, sampleRate: 16_000 });

    await expect(secondStart).resolves.toEqual({
      sessionId: secondSession,
      sampleRate: 16_000,
    });
    expect(service.getStatus()).toEqual({ state: "ready", sessionId: secondSession });
    service.dispose();
  });
});
