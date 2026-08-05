export const IPC = {
  app: {
    getInfo: "app:get-info",
  },
  updates: {
    getStatus: "updates:get-status",
    check: "updates:check",
    defer: "updates:defer",
    ignore: "updates:ignore",
    download: "updates:download",
    cancelDownload: "updates:cancel-download",
    openDownloaded: "updates:open-downloaded",
    openReleasePage: "updates:open-release-page",
    statusChanged: "updates:status-changed",
  },
  documents: {
    newDocument: "documents:new",
    open: "documents:open",
    save: "documents:save",
    saveAs: "documents:save-as",
    listRecent: "documents:list-recent",
    listRecoveries: "documents:list-recoveries",
    writeRecovery: "documents:write-recovery",
    discardRecovery: "documents:discard-recovery",
    changed: "documents:changed",
  },
  settings: {
    get: "settings:get",
    update: "settings:update",
    setApiKey: "settings:set-api-key",
    hasApiKey: "settings:has-api-key",
  },
  ai: {
    revise: "ai:revise",
    cancel: "ai:cancel",
    event: "ai:event",
  },
  voice: {
    selectModelDirectory: "voice:select-model-directory",
    getPermission: "voice:get-permission",
    requestPermission: "voice:request-permission",
    status: "voice:status",
    start: "voice:start",
    audio: "voice:audio",
    stop: "voice:stop",
    event: "voice:event",
  },
  window: {
    toggleFullscreen: "window:toggle-fullscreen",
    closeRequested: "window:close-requested",
    resolveClose: "window:resolve-close",
  },
} as const;

// Compatibility channel names point to the canonical handlers, so no duplicate
// privileged IPC endpoints are introduced while the 0.1 renderer migrates.
export const LEGACY_IPC = {
  files: {
    create: IPC.documents.newDocument,
    open: IPC.documents.open,
    save: IPC.documents.save,
    recent: IPC.documents.listRecent,
    recoveries: IPC.documents.listRecoveries,
    writeRecovery: IPC.documents.writeRecovery,
    discardRecovery: IPC.documents.discardRecovery,
  },
  ai: { start: IPC.ai.revise, cancel: IPC.ai.cancel, event: IPC.ai.event },
  microphone: {
    getPermission: IPC.voice.getPermission,
    requestPermission: IPC.voice.requestPermission,
  },
  asr: {
    status: IPC.voice.status,
    start: IPC.voice.start,
    audio: IPC.voice.audio,
    stop: IPC.voice.stop,
    event: IPC.voice.event,
  },
} as const;
