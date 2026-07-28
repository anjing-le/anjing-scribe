import { act, renderHook, waitFor } from "@testing-library/react";
import type { RefObject } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type {
  AsrEvent,
  PublicSettings,
  ScribeDesktopApi,
} from "../../../shared/contracts";
import type { FocusWritingEditorHandle } from "../../editor";
import { useVoiceInput } from "./useVoiceInput";

const SETTINGS = {
  version: 1,
  appearance: {
    theme: "system",
    fontFamily: "system-ui",
    fontSize: 18,
    focusMode: "sentence",
    typewriterMode: true,
    inactiveOpacity: 0.3,
    typewriterPosition: 0.45,
  },
  ai: {
    activeProvider: "openai-compatible",
    openaiCompatible: { baseUrl: "", model: "", apiKeyConfigured: false },
    anthropic: { baseUrl: "", model: "", apiKeyConfigured: false },
  },
  voice: { modelDirectory: "/models/paraformer", sampleRate: 16_000 },
} satisfies PublicSettings;

describe("useVoiceInput", () => {
  const stopTrack = vi.fn();
  const closeContext = vi.fn().mockResolvedValue(undefined);
  const disconnect = vi.fn();
  let listener: ((event: AsrEvent) => void) | null = null;

  beforeEach(() => {
    stopTrack.mockClear();
    closeContext.mockClear();
    disconnect.mockClear();
    listener = null;

    class FakeAudioContext {
      readonly sampleRate = 48_000;
      readonly destination = {} as AudioDestinationNode;

      createMediaStreamSource(): MediaStreamAudioSourceNode {
        return { connect: vi.fn(), disconnect } as unknown as MediaStreamAudioSourceNode;
      }

      createGain(): GainNode {
        return {
          gain: { value: 1 },
          connect: vi.fn(),
          disconnect,
        } as unknown as GainNode;
      }

      createScriptProcessor(): ScriptProcessorNode {
        return {
          onaudioprocess: null,
          connect: vi.fn(),
          disconnect,
        } as unknown as ScriptProcessorNode;
      }

      close(): Promise<void> {
        return closeContext();
      }
    }

    vi.stubGlobal("AudioContext", FakeAudioContext);
    vi.stubGlobal("AudioWorkletNode", undefined);
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        getUserMedia: vi.fn().mockResolvedValue({
          getTracks: () => [{ stop: stopTrack }],
        }),
      },
    });
  });

  afterEach(() => {
    window.scribe = undefined;
    vi.unstubAllGlobals();
  });

  it("releases the microphone and cancels the ghost text after a runtime error", async () => {
    const api = {
      microphone: {
        getPermission: vi.fn().mockResolvedValue({
          ok: true,
          value: { status: "granted", canRequest: false },
        }),
        requestPermission: vi.fn(),
      },
      asr: {
        getStatus: vi.fn().mockResolvedValue({
          ok: true,
          value: { state: "idle", sessionId: null },
        }),
        start: vi.fn().mockResolvedValue({
          ok: true,
          value: { sessionId: "voice-session", sampleRate: 16_000 },
        }),
        pushAudio: vi.fn(),
        stop: vi.fn().mockResolvedValue({ ok: true, value: undefined }),
        onEvent: vi.fn((nextListener: (event: AsrEvent) => void) => {
          listener = nextListener;
          return vi.fn();
        }),
      },
    } as unknown as ScribeDesktopApi;
    window.scribe = api;

    const editor = {
      focus: vi.fn(),
      beginVoiceInput: vi.fn(),
      cancelVoiceInput: vi.fn(),
    } as unknown as FocusWritingEditorHandle;
    const editorRef = { current: editor } as RefObject<FocusWritingEditorHandle>;
    const hook = renderHook(() => useVoiceInput(editorRef, SETTINGS));

    await act(async () => hook.result.current.start());
    expect(hook.result.current.status.state).toBe("listening");
    expect(stopTrack).not.toHaveBeenCalled();

    act(() => listener?.({
      type: "error",
      sessionId: "voice-session",
      error: { code: "ASR_ERROR", message: "recognizer stopped", retryable: true },
    }));

    await waitFor(() => expect(stopTrack).toHaveBeenCalledTimes(1));
    expect(closeContext).toHaveBeenCalledTimes(1);
    expect(editor.cancelVoiceInput).toHaveBeenCalled();
    expect(hook.result.current.status.state).toBe("error");
    hook.unmount();
  });

  it("shares rapid stops and waits for them before starting a replacement session", async () => {
    let resolveStop!: (result: { ok: true; value: undefined }) => void;
    const pendingStop = new Promise<{ ok: true; value: undefined }>((resolve) => {
      resolveStop = resolve;
    });
    const api = {
      microphone: {
        getPermission: vi.fn().mockResolvedValue({
          ok: true,
          value: { status: "granted", canRequest: false },
        }),
        requestPermission: vi.fn(),
      },
      asr: {
        getStatus: vi.fn().mockResolvedValue({
          ok: true,
          value: { state: "idle", sessionId: null },
        }),
        start: vi.fn()
          .mockResolvedValueOnce({
            ok: true,
            value: { sessionId: "first-session", sampleRate: 16_000 },
          })
          .mockResolvedValueOnce({
            ok: true,
            value: { sessionId: "second-session", sampleRate: 16_000 },
          }),
        pushAudio: vi.fn(),
        stop: vi.fn().mockReturnValue(pendingStop),
        onEvent: vi.fn((nextListener: (event: AsrEvent) => void) => {
          listener = nextListener;
          return vi.fn();
        }),
      },
    } as unknown as ScribeDesktopApi;
    window.scribe = api;

    const editor = {
      focus: vi.fn(),
      beginVoiceInput: vi.fn(),
      cancelVoiceInput: vi.fn(),
    } as unknown as FocusWritingEditorHandle;
    const editorRef = { current: editor } as RefObject<FocusWritingEditorHandle>;
    const hook = renderHook(() => useVoiceInput(editorRef, SETTINGS));
    await act(async () => hook.result.current.start());

    let firstStop!: Promise<void>;
    let duplicateStop!: Promise<void>;
    let restart!: Promise<void>;
    act(() => {
      firstStop = hook.result.current.stop();
      duplicateStop = hook.result.current.stop();
      restart = hook.result.current.start();
    });

    await waitFor(() => expect(api.asr.stop).toHaveBeenCalledTimes(1));
    expect(api.asr.start).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveStop({ ok: true, value: undefined });
      await Promise.all([firstStop, duplicateStop, restart]);
    });

    expect(api.asr.stop).toHaveBeenCalledTimes(1);
    expect(api.asr.start).toHaveBeenCalledTimes(2);
    expect(hook.result.current.status).toEqual({
      state: "listening",
      sessionId: "second-session",
    });
    hook.unmount();
  });

  it("uses the announced session id to cancel model startup on a second click", async () => {
    let resolveStart!: (result: {
      ok: false;
      error: { code: "ASR_ERROR"; message: string; retryable: true };
    }) => void;
    const pendingStart = new Promise<{
      ok: false;
      error: { code: "ASR_ERROR"; message: string; retryable: true };
    }>((resolve) => {
      resolveStart = resolve;
    });
    const api = {
      microphone: {
        getPermission: vi.fn().mockResolvedValue({
          ok: true,
          value: { status: "granted", canRequest: false },
        }),
        requestPermission: vi.fn(),
      },
      asr: {
        getStatus: vi.fn().mockResolvedValue({
          ok: true,
          value: { state: "idle", sessionId: null },
        }),
        start: vi.fn().mockReturnValue(pendingStart),
        pushAudio: vi.fn(),
        stop: vi.fn().mockResolvedValue({ ok: true, value: undefined }),
        onEvent: vi.fn((nextListener: (event: AsrEvent) => void) => {
          listener = nextListener;
          return vi.fn();
        }),
      },
    } as unknown as ScribeDesktopApi;
    window.scribe = api;

    const editor = {
      focus: vi.fn(),
      beginVoiceInput: vi.fn(),
      cancelVoiceInput: vi.fn(),
    } as unknown as FocusWritingEditorHandle;
    const editorRef = { current: editor } as RefObject<FocusWritingEditorHandle>;
    const hook = renderHook(() => useVoiceInput(editorRef, SETTINGS));

    let start!: Promise<void>;
    act(() => {
      start = hook.result.current.start();
    });
    await waitFor(() => expect(api.asr.start).toHaveBeenCalledTimes(1));
    act(() => listener?.({
      type: "status",
      status: { state: "starting", sessionId: "loading-session" },
    }));

    let stop!: Promise<void>;
    act(() => {
      stop = hook.result.current.toggle();
    });
    await waitFor(() => expect(api.asr.stop).toHaveBeenCalledWith("loading-session"));
    expect(api.asr.start).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveStart({
        ok: false,
        error: { code: "ASR_ERROR", message: "本地语音启动已取消", retryable: true },
      });
      await Promise.all([start, stop]);
    });

    expect(hook.result.current.status).toEqual({ state: "idle", sessionId: null });
    hook.unmount();
  });
});
