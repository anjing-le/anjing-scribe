import { createRequire } from "node:module";

import type {
  AsrWorkerToMainMessage,
  MainToAsrWorkerMessage,
} from "./protocol";
import { WorkerFailure } from "./failure";
import { resolveParaformerFiles } from "./model-files";

interface OnlineResult {
  text?: string;
}

interface OnlineStream {
  acceptWaveform(input: { samples: Float32Array; sampleRate: number }): void;
  inputFinished(): void;
}

interface OnlineRecognizer {
  createStream(): OnlineStream;
  isReady(stream: OnlineStream): boolean;
  decode(stream: OnlineStream): void;
  getResult(stream: OnlineStream): OnlineResult;
  isEndpoint(stream: OnlineStream): boolean;
  reset(stream: OnlineStream): void;
}

interface SherpaOnnxModule {
  OnlineRecognizer: new (configuration: Record<string, unknown>) => OnlineRecognizer;
}

interface WorkerSession {
  id: string;
  sampleRate: number;
  recognizer: OnlineRecognizer;
  stream: OnlineStream;
  lastPartial: string;
}

const parentPort = process.parentPort;
if (!parentPort) throw new Error("ASR utility process requires an Electron parent port");

let session: WorkerSession | null = null;

function post(message: AsrWorkerToMainMessage): void {
  parentPort.postMessage(message);
}

function errorMessage(error: unknown): string {
  return error instanceof Error && error.message ? error.message : "未知错误";
}

function loadSherpa(): SherpaOnnxModule {
  try {
    const require = createRequire(import.meta.url);
    return require("sherpa-onnx-node") as SherpaOnnxModule;
  } catch {
    throw new WorkerFailure(
      "NATIVE_PACKAGE_MISSING",
      "本机未安装兼容的 sherpa-onnx-node 原生组件，本地语音暂不可用",
    );
  }
}

async function initialize(message: Extract<MainToAsrWorkerMessage, { type: "initialize" }>): Promise<void> {
  if (session) throw new WorkerFailure("INITIALIZATION_FAILED", "语音识别会话已经启动");
  const files = await resolveParaformerFiles(message.modelDirectory);
  const sherpa = loadSherpa();
  let recognizer: OnlineRecognizer;
  try {
    recognizer = new sherpa.OnlineRecognizer({
      featConfig: { sampleRate: message.sampleRate, featureDim: 80 },
      modelConfig: {
        paraformer: { encoder: files.encoder, decoder: files.decoder },
        tokens: files.tokens,
        numThreads: 2,
        debug: false,
        provider: "cpu",
      },
      decodingMethod: "greedy_search",
      enableEndpoint: true,
      rule1MinTrailingSilence: 2.4,
      rule2MinTrailingSilence: 1.2,
      rule3MinUtteranceLength: 20,
    });
  } catch (error) {
    throw new WorkerFailure("INITIALIZATION_FAILED", `无法加载本地语音模型：${errorMessage(error)}`);
  }
  session = {
    id: message.sessionId,
    sampleRate: message.sampleRate,
    recognizer,
    stream: recognizer.createStream(),
    lastPartial: "",
  };
  post({ type: "ready", sessionId: session.id, sampleRate: session.sampleRate });
}

function decodeCurrent(): boolean {
  const current = session;
  if (!current) return false;
  while (current.recognizer.isReady(current.stream)) current.recognizer.decode(current.stream);
  const text = current.recognizer.getResult(current.stream).text?.trim() ?? "";
  if (text !== current.lastPartial) {
    current.lastPartial = text;
    post({ type: "partial", sessionId: current.id, text });
  }
  if (current.recognizer.isEndpoint(current.stream)) {
    if (text) post({ type: "final", sessionId: current.id, text });
    current.recognizer.reset(current.stream);
    current.lastPartial = "";
    return Boolean(text);
  }
  return false;
}

function acceptAudio(message: Extract<MainToAsrWorkerMessage, { type: "audio" }>): void {
  if (!session || session.id !== message.sessionId) return;
  const samples = new Float32Array(message.samples);
  if (samples.length === 0) return;
  session.stream.acceptWaveform({ samples, sampleRate: session.sampleRate });
  decodeCurrent();
}

function stop(message: Extract<MainToAsrWorkerMessage, { type: "stop" }>): void {
  if (!session || session.id !== message.sessionId) {
    post({ type: "stopped", sessionId: message.sessionId });
    return;
  }
  const current = session;
  current.stream.inputFinished();
  const finalizedAtEndpoint = decodeCurrent();
  if (!finalizedAtEndpoint) {
    const text = current.recognizer.getResult(current.stream).text?.trim() ?? "";
    if (text) post({ type: "final", sessionId: current.id, text });
  }
  session = null;
  post({ type: "stopped", sessionId: current.id });
}

parentPort.on("message", (event) => {
  const message = event.data as MainToAsrWorkerMessage;
  void Promise.resolve()
    .then(async () => {
      if (message.type === "initialize") await initialize(message);
      else if (message.type === "audio") acceptAudio(message);
      else if (message.type === "stop") stop(message);
    })
    .catch((error: unknown) => {
      const failure = error instanceof WorkerFailure
        ? error
        : new WorkerFailure("RECOGNITION_FAILED", errorMessage(error));
      post({
        type: "error",
        sessionId: "sessionId" in message ? message.sessionId : null,
        code: failure.code,
        message: failure.message,
      });
    });
});
