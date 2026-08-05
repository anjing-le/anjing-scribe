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

  it("fails closed while capability is pending and when it resolves unsupported", async () => {
    const api = {
      voice: {
        getPermission: vi.fn(),
        requestPermission: vi.fn(),
        getStatus: vi.fn(),
        start: vi.fn(),
        stop: vi.fn(),
        onEvent: vi.fn(),
      },
    } as unknown as ScribeDesktopApi;
    window.scribe = api;
    const editor = { cancelVoiceInput: vi.fn() } as unknown as FocusWritingEditorHandle;
    const editorRef = { current: editor } as RefObject<FocusWritingEditorHandle>;
    const hook = renderHook(
      ({ supported }: { supported?: boolean }) => useVoiceInput(editorRef, SETTINGS, supported),
      { initialProps: { supported: undefined as boolean | undefined } },
    );

    await act(async () => hook.result.current.start());
    expect(hook.result.current.status.state).toBe("unavailable");
    expect(api.voice.getStatus).not.toHaveBeenCalled();
    expect(api.voice.getPermission).not.toHaveBeenCalled();
    expect(api.voice.requestPermission).not.toHaveBeenCalled();
    expect(api.voice.start).not.toHaveBeenCalled();

    hook.rerender({ supported: false });
    await act(async () => hook.result.current.start());
    expect(api.voice.getPermission).not.toHaveBeenCalled();
    expect(api.voice.start).not.toHaveBeenCalled();
    hook.unmount();
  });

  it("stops a session returned after capability is revoked during pending start", async () => {
    let resolveStart!: (result: {
      ok: true;
      value: { sessionId: string; sampleRate: number };
    }) => void;
    const pendingStart = new Promise<{
      ok: true;
      value: { sessionId: string; sampleRate: number };
    }>((resolve) => {
      resolveStart = resolve;
    });
    const api = {
      voice: {
        getPermission: vi.fn().mockResolvedValue({
          ok: true,
          value: { status: "granted", canRequest: false },
        }),
        requestPermission: vi.fn(),
        getStatus: vi.fn().mockResolvedValue({
          ok: true,
          value: { state: "idle", sessionId: null },
        }),
        start: vi.fn().mockReturnValue(pendingStart),
        pushAudio: vi.fn(),
        stop: vi.fn().mockResolvedValue({ ok: true, value: undefined }),
        onEvent: vi.fn(() => vi.fn()),
      },
    } as unknown as ScribeDesktopApi;
    window.scribe = api;
    const editor = {
      focus: vi.fn(),
      beginVoiceInput: vi.fn(),
      updateVoicePartial: vi.fn(),
      cancelVoiceInput: vi.fn(),
    } as unknown as FocusWritingEditorHandle;
    const editorRef = { current: editor } as RefObject<FocusWritingEditorHandle>;
    const hook = renderHook(
      ({ supported }: { supported: boolean }) => useVoiceInput(editorRef, SETTINGS, supported),
      { initialProps: { supported: true } },
    );

    let start!: Promise<void>;
    act(() => {
      start = hook.result.current.start();
    });
    await waitFor(() => expect(api.voice.start).toHaveBeenCalledOnce());
    hook.rerender({ supported: false });

    await act(async () => {
      resolveStart({
        ok: true,
        value: { sessionId: "late-session", sampleRate: 16_000 },
      });
      await start;
    });

    expect(api.voice.stop).toHaveBeenCalledWith("late-session");
    expect(navigator.mediaDevices.getUserMedia).not.toHaveBeenCalled();
    expect(stopTrack).not.toHaveBeenCalled();
    expect(editor.beginVoiceInput).not.toHaveBeenCalled();
    expect(editor.updateVoicePartial).not.toHaveBeenCalled();
    expect(hook.result.current.partial).toBe("");
    expect(hook.result.current.status.state).toBe("unavailable");
    hook.unmount();
  });

  it("stops an active session and clears capture and ghost text when capability is revoked", async () => {
    const api = {
      voice: {
        getPermission: vi.fn().mockResolvedValue({
          ok: true,
          value: { status: "granted", canRequest: false },
        }),
        requestPermission: vi.fn(),
        getStatus: vi.fn().mockResolvedValue({
          ok: true,
          value: { state: "idle", sessionId: null },
        }),
        start: vi.fn().mockResolvedValue({
          ok: true,
          value: { sessionId: "active-session", sampleRate: 16_000 },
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
      updateVoicePartial: vi.fn(),
      cancelVoiceInput: vi.fn(),
    } as unknown as FocusWritingEditorHandle;
    const editorRef = { current: editor } as RefObject<FocusWritingEditorHandle>;
    const hook = renderHook(
      ({ supported }: { supported: boolean }) => useVoiceInput(editorRef, SETTINGS, supported),
      { initialProps: { supported: true } },
    );

    await act(async () => hook.result.current.start());
    act(() => listener?.({ type: "partial", sessionId: "active-session", text: "尚未落稿" }));
    expect(hook.result.current.partial).toBe("尚未落稿");

    hook.rerender({ supported: false });
    await waitFor(() => expect(api.voice.stop).toHaveBeenCalledWith("active-session"));
    await waitFor(() => expect(stopTrack).toHaveBeenCalledTimes(1));
    expect(closeContext).toHaveBeenCalledTimes(1);
    expect(editor.cancelVoiceInput).toHaveBeenCalled();
    expect(hook.result.current.partial).toBe("");
    expect(hook.result.current.status.state).toBe("unavailable");
    hook.unmount();
  });

  it("releases the microphone and cancels the ghost text after a runtime error", async () => {
    const api = {
      voice: {
        getPermission: vi.fn().mockResolvedValue({
          ok: true,
          value: { status: "granted", canRequest: false },
        }),
        requestPermission: vi.fn(),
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
    const hook = renderHook(() => useVoiceInput(editorRef, SETTINGS, true));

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
      voice: {
        getPermission: vi.fn().mockResolvedValue({
          ok: true,
          value: { status: "granted", canRequest: false },
        }),
        requestPermission: vi.fn(),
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
    const hook = renderHook(() => useVoiceInput(editorRef, SETTINGS, true));
    await act(async () => hook.result.current.start());

    let firstStop!: Promise<void>;
    let duplicateStop!: Promise<void>;
    let restart!: Promise<void>;
    act(() => {
      firstStop = hook.result.current.stop();
      duplicateStop = hook.result.current.stop();
      restart = hook.result.current.start();
    });

    await waitFor(() => expect(api.voice.stop).toHaveBeenCalledTimes(1));
    expect(api.voice.start).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveStop({ ok: true, value: undefined });
      await Promise.all([firstStop, duplicateStop, restart]);
    });

    expect(api.voice.stop).toHaveBeenCalledTimes(1);
    expect(api.voice.start).toHaveBeenCalledTimes(2);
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
      voice: {
        getPermission: vi.fn().mockResolvedValue({
          ok: true,
          value: { status: "granted", canRequest: false },
        }),
        requestPermission: vi.fn(),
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
    const hook = renderHook(() => useVoiceInput(editorRef, SETTINGS, true));

    let start!: Promise<void>;
    act(() => {
      start = hook.result.current.start();
    });
    await waitFor(() => expect(api.voice.start).toHaveBeenCalledTimes(1));
    act(() => listener?.({
      type: "status",
      status: { state: "starting", sessionId: "loading-session" },
    }));

    let stop!: Promise<void>;
    act(() => {
      stop = hook.result.current.toggle();
    });
    await waitFor(() => expect(api.voice.stop).toHaveBeenCalledWith("loading-session"));
    expect(api.voice.start).toHaveBeenCalledTimes(1);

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
