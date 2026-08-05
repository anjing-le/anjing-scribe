import { randomUUID } from "node:crypto";

import { utilityProcess } from "electron";
import type { UtilityProcess, WebContents } from "electron";

import type {
  AppError,
  AsrEvent,
  AsrStatus,
  StartAsrRequest,
  StartAsrResult,
} from "../../shared/contracts";
import { IPC } from "../../shared/ipc";
import { ServiceError } from "../errors";
import type { SettingsStore } from "../settings-store";
import { assertAbsolutePath, assertIdentifier, assertNumber, assertRecord } from "../validation";
import type { AsrWorkerToMainMessage, MainToAsrWorkerMessage } from "./protocol";
import workerPath from "./worker?modulePath";

const MAX_AUDIO_BYTES = 4 * 1024 * 1024;
const START_TIMEOUT_MS = 60_000;
const STOP_TIMEOUT_MS = 3_000;

interface PendingStart {
  sessionId: string;
  resolve: (result: StartAsrResult) => void;
  reject: (error: unknown) => void;
  timeout: NodeJS.Timeout;
}

interface PendingStop {
  sessionId: string;
  child: UtilityProcess;
  promise: Promise<void>;
  resolve: () => void;
  timeout: NodeJS.Timeout;
}

export class AsrService {
  private worker: UtilityProcess | null = null;
  private owner: WebContents | null = null;
  private status: AsrStatus = { state: "idle", sessionId: null };
  private pendingStart: PendingStart | null = null;
  private pendingStop: PendingStop | null = null;
  private startGeneration = 0;

  constructor(private readonly settings: SettingsStore) {}

  getStatus(): AsrStatus {
    return { ...this.status };
  }

  async start(requestValue: unknown, owner: WebContents): Promise<StartAsrResult> {
    const generation = ++this.startGeneration;
    const request = this.parseStartRequest(requestValue);
    if (this.status.sessionId) await this.stop(this.status.sessionId, this.owner ?? owner);
    this.assertCurrentStart(generation);

    const settings = await this.settings.get();
    this.assertCurrentStart(generation);
    // A concurrent start can create a session while this call is reading
    // settings. Re-check immediately before forking so pending starts are never
    // overwritten and only the newest request is allowed to continue.
    if (this.status.sessionId) await this.stop(this.status.sessionId, this.owner ?? owner);
    this.assertCurrentStart(generation);
    const modelDirectory = request.modelDirectory ?? settings.voice.modelDirectory;
    if (!modelDirectory) {
      throw new ServiceError("ASR_MODEL_MISSING", "请先在设置中选择本地语音模型目录");
    }
    const validatedDirectory = assertAbsolutePath(modelDirectory);
    const sampleRate = request.sampleRate ?? settings.voice.sampleRate;
    const sessionId = randomUUID();
    this.owner = owner;
    this.updateStatus({ state: "starting", sessionId, message: "正在加载本地语音模型" });

    let child: UtilityProcess;
    try {
      child = utilityProcess.fork(workerPath, [], {
        serviceName: "静写本地语音识别",
        stdio: "ignore",
      });
    } catch (error) {
      this.updateStatus({
        state: "unavailable",
        sessionId: null,
        code: "INITIALIZATION_FAILED",
        message: "无法启动本地语音识别进程",
      });
      throw new ServiceError("ASR_UNAVAILABLE", "无法启动本地语音识别进程", { cause: error });
    }
    this.worker = child;
    child.on("message", (message: AsrWorkerToMainMessage) =>
      this.onWorkerMessage(child, message));
    child.on("exit", (code) => this.onWorkerExit(child, code));

    const result = new Promise<StartAsrResult>((resolve, reject) => {
      const timeout = setTimeout(() => {
        if (this.pendingStart?.sessionId !== sessionId) return;
        this.pendingStart = null;
        reject(new ServiceError("ASR_ERROR", "本地语音模型加载超时，请检查模型目录"));
        this.failAndDispose("INITIALIZATION_FAILED", "本地语音模型加载超时");
      }, START_TIMEOUT_MS);
      this.pendingStart = { sessionId, resolve, reject, timeout };
    });

    this.post({ type: "initialize", sessionId, modelDirectory: validatedDirectory, sampleRate });
    return result;
  }

  pushAudio(sessionIdValue: unknown, samplesValue: unknown, sender: WebContents): void {
    const sessionId = assertIdentifier(sessionIdValue);
    if (!this.isOwner(sender) || this.status.sessionId !== sessionId || !this.worker) return;
    if (!(samplesValue instanceof ArrayBuffer)) {
      throw new ServiceError("INVALID_ARGUMENT", "语音数据格式不正确");
    }
    if (samplesValue.byteLength === 0 || samplesValue.byteLength > MAX_AUDIO_BYTES || samplesValue.byteLength % 4 !== 0) {
      throw new ServiceError("INVALID_ARGUMENT", "语音数据块大小不正确");
    }
    const samples = new Float32Array(samplesValue);
    for (let index = 0; index < samples.length; index += 1) {
      if (!Number.isFinite(samples[index])) throw new ServiceError("INVALID_ARGUMENT", "语音数据包含无效采样");
    }
    this.post({ type: "audio", sessionId, samples: samplesValue });
  }

  async stop(sessionIdValue: unknown, sender: WebContents): Promise<void> {
    const sessionId = assertIdentifier(sessionIdValue);
    if (!this.worker || this.status.sessionId === null) return;
    if (!this.isOwner(sender) || this.status.sessionId !== sessionId) {
      throw new ServiceError("PERMISSION_DENIED", "无法停止其他窗口的语音会话");
    }
    this.rejectPendingStartForSession(
      sessionId,
      new ServiceError("ASR_ERROR", "本地语音启动已取消", { retryable: true }),
    );
    const existingStop = this.pendingStop;
    if (existingStop?.sessionId === sessionId && existingStop.child === this.worker) {
      return existingStop.promise;
    }

    const child = this.worker;
    let resolveStop!: () => void;
    const promise = new Promise<void>((resolve) => {
      resolveStop = resolve;
    });
    const timeout = setTimeout(() => {
      const pending = this.pendingStop;
      if (pending?.sessionId !== sessionId || pending.child !== child) return;
      this.pendingStop = null;
      this.disposeWorker(child);
      if (this.status.sessionId === sessionId) {
        this.updateStatus({ state: "idle", sessionId: null });
      }
      pending.resolve();
    }, STOP_TIMEOUT_MS);
    this.pendingStop = {
      sessionId,
      child,
      promise,
      resolve: resolveStop,
      timeout,
    };
    try {
      child.postMessage({ type: "stop", sessionId });
    } catch {
      clearTimeout(timeout);
      this.pendingStop = null;
      this.disposeWorker(child);
      if (this.status.sessionId === sessionId) {
        this.updateStatus({ state: "idle", sessionId: null });
      }
      resolveStop();
    }
    return promise;
  }

  dispose(): void {
    this.startGeneration += 1;
    this.rejectPendingStart(new ServiceError("ASR_ERROR", "应用正在退出"));
    this.resolvePendingStop();
    this.disposeWorker();
    this.owner = null;
  }

  private parseStartRequest(value: unknown): StartAsrRequest {
    if (value === undefined) return {};
    assertRecord(value, "语音识别参数");
    const request: StartAsrRequest = {};
    if (value.modelDirectory !== undefined) request.modelDirectory = assertAbsolutePath(value.modelDirectory);
    if (value.sampleRate !== undefined) {
      request.sampleRate = assertNumber(value.sampleRate, "采样率", { min: 8_000, max: 48_000, integer: true });
    }
    return request;
  }

  private onWorkerMessage(child: UtilityProcess, message: AsrWorkerToMainMessage): void {
    // A killed utility process can still deliver its buffered exit/error events.
    // Bind every callback to the child that produced it so an old recognizer can
    // never tear down or overwrite the state of a newer voice session.
    if (child !== this.worker || message.sessionId !== this.status.sessionId) return;
    if (message.type === "ready") {
      this.updateStatus({ state: "ready", sessionId: message.sessionId });
      const pending = this.pendingStart;
      if (pending?.sessionId === message.sessionId) {
        clearTimeout(pending.timeout);
        this.pendingStart = null;
        pending.resolve({ sessionId: message.sessionId, sampleRate: message.sampleRate });
      }
      return;
    }
    if (message.type === "partial" || message.type === "final") {
      this.emit({ type: message.type, sessionId: message.sessionId, text: message.text });
      return;
    }
    if (message.type === "stopped") {
      this.resolvePendingStop(child);
      this.disposeWorker(child);
      if (this.status.sessionId === message.sessionId) {
        this.updateStatus({ state: "idle", sessionId: null });
      }
      return;
    }

    const mapped = this.mapWorkerError(message.code, message.message);
    const state = message.code === "NATIVE_PACKAGE_MISSING" || message.code === "MODEL_MISSING"
      ? "unavailable"
      : "error";
    this.updateStatus({
      state,
      sessionId: message.sessionId,
      code: message.code === "RECOGNITION_FAILED" ? "INITIALIZATION_FAILED" : message.code,
      message: mapped.message,
    });
    this.emit({ type: "error", sessionId: message.sessionId, error: mapped });
    this.rejectPendingStart(new ServiceError(mapped.code, mapped.message, { retryable: mapped.retryable }));
    this.resolvePendingStop();
    this.disposeWorker();
  }

  private onWorkerExit(child: UtilityProcess, code: number): void {
    if (child !== this.worker) return;
    const wasStopping = this.pendingStop?.child === child;
    this.worker = null;
    if (wasStopping) {
      this.resolvePendingStop(child);
      if (this.status.sessionId !== null) {
        this.updateStatus({ state: "idle", sessionId: null });
      }
      return;
    }
    const error = new ServiceError("ASR_ERROR", "本地语音识别进程意外退出", {
      retryable: true,
      details: { exitCode: code },
    });
    this.rejectPendingStart(error);
    this.updateStatus({
      state: "error",
      sessionId: this.status.sessionId,
      code: "WORKER_EXITED",
      message: error.message,
    });
    this.emit({ type: "error", sessionId: this.status.sessionId, error: this.mapServiceError(error) });
  }

  private updateStatus(status: AsrStatus): void {
    this.status = status;
    this.emit({ type: "status", status: { ...status } });
  }

  private emit(event: AsrEvent): void {
    if (this.owner && !this.owner.isDestroyed()) this.owner.send(IPC.voice.event, event);
  }

  private post(message: MainToAsrWorkerMessage): void {
    this.worker?.postMessage(message);
  }

  private isOwner(sender: WebContents): boolean {
    return this.owner !== null && !this.owner.isDestroyed() && this.owner.id === sender.id;
  }

  private rejectPendingStart(error: unknown): void {
    const pending = this.pendingStart;
    if (!pending) return;
    clearTimeout(pending.timeout);
    this.pendingStart = null;
    pending.reject(error);
  }

  private rejectPendingStartForSession(sessionId: string, error: unknown): void {
    if (this.pendingStart?.sessionId === sessionId) this.rejectPendingStart(error);
  }

  private assertCurrentStart(generation: number): void {
    if (generation !== this.startGeneration) {
      throw new ServiceError("ASR_ERROR", "本地语音启动已取消", { retryable: true });
    }
  }

  private resolvePendingStop(child?: UtilityProcess): void {
    const pending = this.pendingStop;
    if (!pending || (child && pending.child !== child)) return;
    clearTimeout(pending.timeout);
    this.pendingStop = null;
    pending.resolve();
  }

  private disposeWorker(expectedChild?: UtilityProcess): void {
    const child = expectedChild ?? this.worker;
    if (child && this.worker === child) this.worker = null;
    if (child) child.kill();
  }

  private failAndDispose(
    code: NonNullable<AsrStatus["code"]>,
    message: string,
  ): void {
    this.disposeWorker();
    this.updateStatus({ state: "error", sessionId: this.status.sessionId, code, message });
  }

  private mapWorkerError(code: string, message: string): AppError {
    if (code === "MODEL_MISSING") return { code: "ASR_MODEL_MISSING", message, retryable: false };
    if (code === "NATIVE_PACKAGE_MISSING") return { code: "ASR_UNAVAILABLE", message, retryable: false };
    return { code: "ASR_ERROR", message, retryable: true };
  }

  private mapServiceError(error: ServiceError): AppError {
    return {
      code: error.code,
      message: error.message,
      retryable: error.retryable,
      ...(error.details ? { details: error.details } : {}),
    };
  }
}
