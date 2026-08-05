import { useCallback, useEffect, useRef, useState } from "react";
import type { RefObject } from "react";
import type { AsrStatus, PublicSettings } from "../../../shared/contracts";
import type { FocusWritingEditorHandle } from "../../editor";

const IDLE_STATUS: AsrStatus = { state: "idle", sessionId: null };

function resample(samples: Float32Array, inputRate: number, outputRate: number): Float32Array {
  if (inputRate === outputRate) return new Float32Array(samples);
  const ratio = inputRate / outputRate;
  const length = Math.max(1, Math.floor(samples.length / ratio));
  const output = new Float32Array(length);
  for (let index = 0; index < length; index += 1) {
    const position = index * ratio;
    const left = Math.floor(position);
    const right = Math.min(samples.length - 1, left + 1);
    const mix = position - left;
    output[index] = (samples[left] ?? 0) * (1 - mix) + (samples[right] ?? 0) * mix;
  }
  return output;
}

interface AudioCapture {
  context: AudioContext;
  stream: MediaStream;
  source: MediaStreamAudioSourceNode;
  processor: AudioWorkletNode | ScriptProcessorNode;
  worklet: AudioWorkletNode | null;
  fallbackProcessor: ScriptProcessorNode | null;
  mute: GainNode;
}

export function useVoiceInput(
  editorRef: RefObject<FocusWritingEditorHandle | null>,
  settings: PublicSettings,
  supportsVoiceInput?: boolean,
) {
  const [status, setStatus] = useState<AsrStatus>(IDLE_STATUS);
  const [partial, setPartial] = useState("");
  const [error, setError] = useState<string | null>(null);
  const captureRef = useRef<AudioCapture | null>(null);
  const sessionRef = useRef<string | null>(null);
  const announcedSessionRef = useRef<string | null>(null);
  const listeningRef = useRef(false);
  const operationRef = useRef(0);
  const stopFlightRef = useRef<Promise<void> | null>(null);

  const releaseAudio = useCallback(async () => {
    const capture = captureRef.current;
    captureRef.current = null;
    if (!capture) return;
    if (capture.worklet) {
      capture.worklet.port.onmessage = null;
      capture.worklet.port.postMessage({ type: "stop" });
    }
    if (capture.fallbackProcessor) capture.fallbackProcessor.onaudioprocess = null;
    capture.processor.disconnect();
    capture.source.disconnect();
    capture.mute.disconnect();
    capture.stream.getTracks().forEach((track) => track.stop());
    await capture.context.close().catch(() => undefined);
  }, []);

  const releaseFailedSession = useCallback((eventSessionId: string | null) => {
    const activeSessionId = sessionRef.current;
    if (eventSessionId && activeSessionId && eventSessionId !== activeSessionId) return;
    operationRef.current += 1;
    listeningRef.current = false;
    sessionRef.current = null;
    editorRef.current?.cancelVoiceInput();
    setPartial("");
    void releaseAudio();
  }, [editorRef, releaseAudio]);

  useEffect(() => {
    const api = window.scribe;
    if (!api || supportsVoiceInput !== true) {
      setStatus({ state: "unavailable", sessionId: null, message: "此桌面版本暂不支持本地语音" });
      return;
    }

    const initialOperation = operationRef.current;
    void api.voice.getStatus().then((result) => {
      if (operationRef.current !== initialOperation) return;
      if (result.ok) {
        announcedSessionRef.current = result.value.sessionId;
        setStatus(result.value);
      }
      else setStatus({ state: "unavailable", sessionId: null, message: result.error.message });
    });

    return api.voice.onEvent((event) => {
      if (event.type === "status") {
        announcedSessionRef.current = event.status.sessionId;
        setStatus(event.status);
        listeningRef.current = event.status.state === "listening" || event.status.state === "ready";
        if (event.status.state === "error" || event.status.state === "unavailable") {
          releaseFailedSession(event.status.sessionId);
        }
        return;
      }
      if (event.type === "error") {
        setError(event.error.message);
        setStatus({ state: "error", sessionId: event.sessionId, message: event.error.message });
        releaseFailedSession(event.sessionId);
        return;
      }
      if (event.sessionId !== sessionRef.current) return;
      if (event.type === "partial") {
        setPartial(event.text);
        editorRef.current?.updateVoicePartial(event.text);
        return;
      }
      if (event.type === "final") {
        setPartial("");
        if (event.text.trim()) editorRef.current?.commitVoiceInput(event.text.trim());
        else editorRef.current?.cancelVoiceInput();
        if (listeningRef.current) editorRef.current?.beginVoiceInput();
      }
    });
  }, [editorRef, releaseFailedSession, supportsVoiceInput]);

  useEffect(() => {
    if (supportsVoiceInput === true) return;
    operationRef.current += 1;
    listeningRef.current = false;
    const sessionId = sessionRef.current ?? announcedSessionRef.current;
    sessionRef.current = null;
    announcedSessionRef.current = null;
    editorRef.current?.cancelVoiceInput();
    setPartial("");
    setStatus({ state: "unavailable", sessionId: null, message: "此桌面版本暂不支持本地语音" });
    void releaseAudio();
    if (window.scribe && sessionId) void window.scribe.voice.stop(sessionId);
  }, [editorRef, releaseAudio, supportsVoiceInput]);

  const stop = useCallback((): Promise<void> => {
    const existingStop = stopFlightRef.current;
    if (existingStop) return existingStop;

    const operation = ++operationRef.current;
    listeningRef.current = false;
    // During model loading the start IPC has not returned yet, but the main
    // process has already announced a session id through its status event.
    // Using that id makes a second click cancel startup immediately.
    const sessionId = sessionRef.current ?? status.sessionId;
    const promise = (async () => {
      await releaseAudio();
      if (window.scribe && sessionId) {
        const result = await window.scribe.voice.stop(sessionId);
        if (!result.ok && operationRef.current === operation) setError(result.error.message);
      }
      // Keep the session active until the worker acknowledges stop. sherpa flushes
      // its final utterance during that window, so clearing this earlier would
      // make the event listener discard the last words as a stale session.
      if (sessionRef.current === sessionId) sessionRef.current = null;
      if (operationRef.current !== operation) return;
      editorRef.current?.cancelVoiceInput();
      setPartial("");
      setStatus(IDLE_STATUS);
    })().finally(() => {
      if (stopFlightRef.current === promise) stopFlightRef.current = null;
    });
    stopFlightRef.current = promise;
    return promise;
  }, [editorRef, releaseAudio, status.sessionId]);

  const start = useCallback(async () => {
    const operation = ++operationRef.current;
    const api = window.scribe;
    if (!api || supportsVoiceInput !== true) {
      setError("此桌面版本暂不支持本地语音。");
      return;
    }

    const pendingStop = stopFlightRef.current;
    if (pendingStop) await pendingStop;
    if (operationRef.current !== operation) return;

    // A previous recognizer failure may have left a renderer-side capture alive.
    // Releasing it before every start prevents duplicate AudioContexts and tracks.
    listeningRef.current = false;
    await releaseAudio();
    if (operationRef.current !== operation) return;
    editorRef.current?.cancelVoiceInput();
    setPartial("");
    setError(null);
    setStatus({ state: "starting", sessionId: null, message: "正在准备本地语音" });

    const currentPermission = await api.voice.getPermission();
    if (operationRef.current !== operation) return;
    if (!currentPermission.ok) {
      setError(currentPermission.error.message);
      setStatus({ state: "error", sessionId: null, message: currentPermission.error.message });
      return;
    }
    let permission = currentPermission.value;
    if (permission.status !== "granted" && permission.canRequest) {
      const requested = await api.voice.requestPermission();
      if (operationRef.current !== operation) return;
      if (!requested.ok) {
        setError(requested.error.message);
        setStatus({ state: "error", sessionId: null, message: requested.error.message });
        return;
      }
      permission = requested.value;
    }
    if (permission.status !== "granted") {
      const message = "请在系统设置中允许静写访问麦克风。";
      setError(message);
      setStatus({ state: "error", sessionId: null, message });
      return;
    }

    const asrResult = await api.voice.start({
      modelDirectory: settings.voice.modelDirectory || undefined,
      sampleRate: settings.voice.sampleRate,
    });
    if (operationRef.current !== operation) {
      if (asrResult.ok) await api.voice.stop(asrResult.value.sessionId);
      return;
    }
    if (!asrResult.ok) {
      setError(asrResult.error.message);
      setStatus({ state: "error", sessionId: null, message: asrResult.error.message });
      return;
    }

    const { sessionId, sampleRate } = asrResult.value;
    sessionRef.current = sessionId;
    announcedSessionRef.current = sessionId;
    listeningRef.current = true;
    editorRef.current?.focus();
    editorRef.current?.beginVoiceInput();

    let stream: MediaStream | null = null;
    let context: AudioContext | null = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        video: false,
      });
      if (operationRef.current !== operation || sessionRef.current !== sessionId) {
        stream.getTracks().forEach((track) => track.stop());
        await api.voice.stop(sessionId);
        return;
      }
      context = new AudioContext({ latencyHint: "interactive" });
      const audioContext = context;
      const source = audioContext.createMediaStreamSource(stream);
      const mute = audioContext.createGain();
      mute.gain.value = 0;

      const forwardAudio = (input: Float32Array) => {
        if (!listeningRef.current || sessionRef.current !== sessionId) return;
        api.voice.pushAudio(sessionId, resample(input, audioContext.sampleRate, sampleRate));
      };

      let processor: AudioWorkletNode | ScriptProcessorNode;
      let worklet: AudioWorkletNode | null = null;
      let fallbackProcessor: ScriptProcessorNode | null = null;
      const supportsAudioWorklet = typeof AudioWorkletNode !== "undefined"
        && typeof audioContext.audioWorklet?.addModule === "function";

      if (supportsAudioWorklet) {
        await audioContext.audioWorklet.addModule(
          new URL("../audio/asrCapture.worklet.js?no-inline", import.meta.url),
        );
        if (operationRef.current !== operation || sessionRef.current !== sessionId) {
          stream.getTracks().forEach((track) => track.stop());
          await audioContext.close().catch(() => undefined);
          await api.voice.stop(sessionId);
          return;
        }
        worklet = new AudioWorkletNode(audioContext, "scribe-asr-capture", {
          numberOfInputs: 1,
          numberOfOutputs: 1,
          outputChannelCount: [1],
        });
        worklet.port.onmessage = (event: MessageEvent<Float32Array>) => {
          if (event.data instanceof Float32Array) forwardAudio(event.data);
        };
        processor = worklet;
      } else {
        fallbackProcessor = audioContext.createScriptProcessor(4096, 1, 1);
        fallbackProcessor.onaudioprocess = (event) => {
          forwardAudio(new Float32Array(event.inputBuffer.getChannelData(0)));
        };
        processor = fallbackProcessor;
      }

      source.connect(processor);
      processor.connect(mute);
      mute.connect(audioContext.destination);
      captureRef.current = {
        context: audioContext,
        stream,
        source,
        processor,
        worklet,
        fallbackProcessor,
        mute,
      };
      setStatus({ state: "listening", sessionId });
    } catch (captureError) {
      stream?.getTracks().forEach((track) => track.stop());
      await context?.close().catch(() => undefined);
      await api.voice.stop(sessionId);
      if (sessionRef.current === sessionId) sessionRef.current = null;
      if (operationRef.current !== operation) return;
      listeningRef.current = false;
      editorRef.current?.cancelVoiceInput();
      const message = captureError instanceof Error ? captureError.message : "无法读取麦克风";
      setError(message);
      setStatus({ state: "error", sessionId: null, message });
    }
  }, [editorRef, releaseAudio, settings.voice.modelDirectory, settings.voice.sampleRate, supportsVoiceInput]);

  useEffect(() => () => {
    operationRef.current += 1;
    listeningRef.current = false;
    void releaseAudio();
    const sessionId = sessionRef.current;
    if (window.scribe && sessionId) void window.scribe.voice.stop(sessionId);
  }, [releaseAudio]);

  return {
    status,
    partial,
    error,
    clearError: () => setError(null),
    start,
    stop,
    toggle: status.state === "starting" || status.state === "listening" || status.state === "ready"
      ? stop
      : start,
  };
}
