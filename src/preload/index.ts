import { contextBridge, ipcRenderer } from "electron";

import type {
  AiStreamEvent,
  AsrEvent,
  DocumentChangeEvent,
  ScribeDesktopApi,
  UpdateStatus,
  WindowCloseRequest,
} from "../shared/contracts";
import { IPC } from "../shared/ipc";

function onEvent<T>(channel: string, listener: (event: T) => void): () => void {
  const handler = (_event: Electron.IpcRendererEvent, value: T): void => listener(value);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
}

const documents: ScribeDesktopApi["documents"] = {
  newDocument: () => ipcRenderer.invoke(IPC.documents.newDocument),
  open: (request) => ipcRenderer.invoke(IPC.documents.open, request),
  save: (request) => ipcRenderer.invoke(IPC.documents.save, request),
  saveAs: (request) => ipcRenderer.invoke(IPC.documents.saveAs, request),
  listRecent: () => ipcRenderer.invoke(IPC.documents.listRecent),
  listRecoveries: () => ipcRenderer.invoke(IPC.documents.listRecoveries),
  writeRecovery: (request) => ipcRenderer.invoke(IPC.documents.writeRecovery, request),
  discardRecovery: (request) => ipcRenderer.invoke(IPC.documents.discardRecovery, request),
  onChanged: (listener) => onEvent<DocumentChangeEvent>(IPC.documents.changed, listener),
};

const voice: ScribeDesktopApi["voice"] = {
  selectModelDirectory: () => ipcRenderer.invoke(IPC.voice.selectModelDirectory),
  getPermission: () => ipcRenderer.invoke(IPC.voice.getPermission),
  requestPermission: () => ipcRenderer.invoke(IPC.voice.requestPermission),
  getStatus: () => ipcRenderer.invoke(IPC.voice.status),
  start: (request) => ipcRenderer.invoke(IPC.voice.start, request),
  pushAudio: (sessionId, samples) => {
    const copy = new Float32Array(samples);
    ipcRenderer.send(IPC.voice.audio, sessionId, copy.buffer);
  },
  stop: (sessionId) => ipcRenderer.invoke(IPC.voice.stop, sessionId),
  onEvent: (listener) => onEvent<AsrEvent>(IPC.voice.event, listener),
};

const revise = (request: Parameters<ScribeDesktopApi["ai"]["revise"]>[0]) =>
  ipcRenderer.invoke(IPC.ai.revise, request);
const cancel = (streamId: string) => ipcRenderer.invoke(IPC.ai.cancel, streamId);

const unavailable = <T>(): Promise<import("../shared/contracts").Result<T>> => Promise.resolve({
  ok: false,
  error: { code: "UPDATE_DOWNLOAD_FAILED", message: "当前版本尚未开放应用内下载", retryable: false },
});

const api: ScribeDesktopApi = {
  app: {
    getInfo: () => ipcRenderer.invoke(IPC.app.getInfo),
  },
  updates: {
    getStatus: () => ipcRenderer.invoke(IPC.updates.getStatus),
    check: (request) => ipcRenderer.invoke(IPC.updates.check, request),
    defer: (request) => ipcRenderer.invoke(IPC.updates.defer, request),
    ignore: (request) => ipcRenderer.invoke(IPC.updates.ignore, request),
    download: () => unavailable(),
    cancelDownload: () => unavailable(),
    openDownloaded: () => unavailable(),
    openReleasePage: (request) => ipcRenderer.invoke(IPC.updates.openReleasePage, request),
    onStatus: (listener) => onEvent<UpdateStatus>(IPC.updates.statusChanged, listener),
  },
  documents,
  settings: {
    get: () => ipcRenderer.invoke(IPC.settings.get),
    update: (request) => ipcRenderer.invoke(IPC.settings.update, request),
    setApiKey: (provider, update) => ipcRenderer.invoke(IPC.settings.setApiKey, provider, update),
    hasApiKey: (provider) => ipcRenderer.invoke(IPC.settings.hasApiKey, provider),
  },
  ai: {
    revise,
    cancel,
    onEvent: (listener) => onEvent<AiStreamEvent>(IPC.ai.event, listener),
    startRevision: revise,
    cancelRevision: cancel,
  },
  voice,
  window: {
    toggleFullscreen: () => ipcRenderer.invoke(IPC.window.toggleFullscreen),
    resolveClose: (request) => ipcRenderer.invoke(IPC.window.resolveClose, request),
    onCloseRequested: (listener) => onEvent<WindowCloseRequest>(IPC.window.closeRequested, listener),
  },
  files: {
    create: documents.newDocument,
    open: documents.open,
    save: documents.save,
    recent: documents.listRecent,
    recoveries: documents.listRecoveries,
    writeRecovery: documents.writeRecovery,
    discardRecovery: documents.discardRecovery,
  },
  microphone: {
    getPermission: voice.getPermission,
    requestPermission: voice.requestPermission,
  },
  asr: {
    getStatus: voice.getStatus,
    start: voice.start,
    pushAudio: voice.pushAudio,
    stop: voice.stop,
    onEvent: voice.onEvent,
  },
};

contextBridge.exposeInMainWorld("scribe", Object.freeze(api));
