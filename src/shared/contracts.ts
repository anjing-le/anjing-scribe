export type ErrorCode =
  | "CANCELLED"
  | "INVALID_ARGUMENT"
  | "NOT_FOUND"
  | "PERMISSION_DENIED"
  | "FILE_TOO_LARGE"
  | "FILE_CONFLICT"
  | "IO_ERROR"
  | "SETTINGS_ERROR"
  | "ENCRYPTION_UNAVAILABLE"
  | "PROVIDER_NOT_CONFIGURED"
  | "PROVIDER_ERROR"
  | "NETWORK_ERROR"
  | "ASR_UNAVAILABLE"
  | "ASR_MODEL_MISSING"
  | "ASR_ERROR"
  | "UPDATE_RATE_LIMITED"
  | "UPDATE_SCHEMA_INVALID"
  | "UPDATE_ASSET_MISSING"
  | "UPDATE_DOWNLOAD_FAILED"
  | "UPDATE_INTEGRITY_FAILED"
  | "UNSUPPORTED_PLATFORM"
  | "INTERNAL_ERROR";

export interface AppError {
  code: ErrorCode;
  message: string;
  retryable: boolean;
  details?: Record<string, string | number | boolean>;
}

export type Result<T> =
  | { ok: true; value: T }
  | { ok: false; error: AppError };

export interface DocumentRevision {
  modifiedAtMs: number;
  size: number;
  sha256: string;
}

export interface MarkdownDocument {
  id: string;
  path: string | null;
  title: string;
  content: string;
  lastSavedAt: string | null;
  recovered: boolean;
  revision: DocumentRevision | null;
}

export interface OpenDocumentRequest {
  path?: string;
}

export interface SaveDocumentRequest {
  id: string;
  path: string | null;
  content: string;
  saveAs?: boolean;
  expectedRevision: DocumentRevision | null;
  overwrite?: boolean;
  recoveryEpoch: number;
}

export interface SaveDocumentResult {
  path: string;
  title: string;
  savedAt: string;
  revision: DocumentRevision;
}

export interface RecentFile {
  path: string;
  title: string;
  openedAt: string;
  missing: boolean;
}

export interface RecoverySnapshot {
  id: string;
  path: string | null;
  title: string;
  content: string;
  updatedAt: string;
  revision: DocumentRevision | null;
}

export interface WriteRecoveryRequest {
  id: string;
  path: string | null;
  title: string;
  content: string;
  revision: DocumentRevision | null;
  recoveryEpoch: number;
}

export interface DiscardRecoveryRequest {
  id: string;
  recoveryEpoch: number;
}

export interface WindowCloseRequest {
  requestId: string;
}

export interface WindowCloseResolution {
  requestId: string;
  action: "close" | "cancel";
}

export type DocumentChangeEvent =
  | { type: "created"; document: MarkdownDocument }
  | { type: "opened"; document: MarkdownDocument }
  | { type: "saved"; document: MarkdownDocument };

export type FocusMode = "sentence" | "paragraph" | "off";
export type ThemeMode = "system" | "light" | "dark";
export type AiProviderKind = "openai-compatible" | "anthropic";

export type DesktopPlatform = "macos" | "windows" | "linux" | "unknown";
export type DesktopArchitecture = "arm64" | "x64" | "ia32" | "unknown";

export interface PlatformCapabilities {
  platform: DesktopPlatform;
  architecture: DesktopArchitecture;
  primaryShortcutModifier: "meta" | "control";
  primaryShortcutLabel: "⌘" | "Ctrl";
  windowControls: "traffic-lights" | "native";
  secureStorageName: string;
  supportsVoiceInput: boolean;
  canRequestMicrophonePermission: boolean;
  updateInstallation: "manual";
}

export interface RuntimeAppInfo {
  name: string;
  version: string;
  capabilities: PlatformCapabilities;
}

export type UpdateCheckSource = "automatic" | "manual";
export type UpdateInstallationMode = "manual" | "automatic";
export type UpdateErrorCode =
  | "NETWORK_ERROR"
  | "UPDATE_RATE_LIMITED"
  | "UPDATE_SCHEMA_INVALID"
  | "UPDATE_ASSET_MISSING"
  | "UPDATE_DOWNLOAD_FAILED"
  | "UPDATE_INTEGRITY_FAILED"
  | "UNSUPPORTED_PLATFORM"
  | "INTERNAL_ERROR";

export type UpdateErrorReason =
  | "offline"
  | "rate-limited"
  | "invalid-release"
  | "asset-missing"
  | "unsupported-platform"
  | "download-failed"
  | "integrity-failed"
  | "internal";

export interface UpdateCapabilities {
  check: true;
  download: "unavailable" | "available";
  installation: UpdateInstallationMode;
}

export interface UpdateAssetSummary {
  platform: DesktopPlatform;
  architecture: DesktopArchitecture;
  name: string;
  sizeBytes: number;
}

export interface UpdateReleaseSummary {
  version: string;
  publishedAt: string;
  notes: string;
  releasePageUrl: string;
  asset: UpdateAssetSummary;
}

interface UpdateStatusBase {
  /** Changes for every check/download operation; renderers must ignore stale events. */
  operationId: string;
  capabilities: UpdateCapabilities;
}

interface UpdateCheckResultBase extends UpdateStatusBase {
  source: UpdateCheckSource;
  checkedAt: string;
}

export type UpdateCheckStatus =
  | (UpdateStatusBase & { state: "idle"; lastCheckedAt: string | null })
  | (UpdateStatusBase & { state: "checking"; source: UpdateCheckSource })
  | (UpdateCheckResultBase & { state: "up-to-date" })
  | (UpdateCheckResultBase & { state: "available"; release: UpdateReleaseSummary })
  | (UpdateCheckResultBase & {
      state: "ignored";
      release: UpdateReleaseSummary;
      /** Exact SemVer match only; a newer version must still be surfaced. */
      ignoredVersion: string;
    })
  | (UpdateStatusBase & {
      state: "error";
      source: UpdateCheckSource | "download";
      failedAt: string;
      reason: UpdateErrorReason;
      error: AppError & { code: UpdateErrorCode };
    });

/** Reserved for the verified-download phase. Stage 2 must not emit these states. */
export type UpdateTransferStatus =
  | (UpdateStatusBase & {
      state: "downloading";
      release: UpdateReleaseSummary;
      receivedBytes: number;
      totalBytes: number;
    })
  | (UpdateStatusBase & { state: "verifying"; release: UpdateReleaseSummary })
  | (UpdateStatusBase & {
      state: "ready-to-install";
      release: UpdateReleaseSummary;
      installation: UpdateInstallationMode;
    });

export type UpdateStatus = UpdateCheckStatus | UpdateTransferStatus;

export interface CheckForUpdatesRequest {
  source: UpdateCheckSource;
}

/** Renderer identifies only the release already selected and validated by main. */
export interface UpdateVersionRequest {
  version: string;
}

export interface CancelUpdateOperationRequest {
  operationId: string;
}

export interface UpdatesApi {
  getStatus(): Promise<Result<UpdateStatus>>;
  check(request: CheckForUpdatesRequest): Promise<Result<UpdateStatus>>;
  defer(request: UpdateVersionRequest): Promise<Result<UpdateStatus>>;
  ignore(request: UpdateVersionRequest): Promise<Result<UpdateStatus>>;
  /** Reserved until capabilities.download is `available`. */
  download(request: UpdateVersionRequest): Promise<Result<UpdateStatus>>;
  cancelDownload(request: CancelUpdateOperationRequest): Promise<Result<UpdateStatus>>;
  openDownloaded(request: UpdateVersionRequest): Promise<Result<void>>;
  openReleasePage(request: UpdateVersionRequest): Promise<Result<void>>;
  onStatus(listener: (status: UpdateStatus) => void): () => void;
}

export interface ProviderConfiguration {
  baseUrl: string;
  model: string;
  apiKeyConfigured: boolean;
}

export interface PublicSettings {
  version: 1;
  appearance: {
    theme: ThemeMode;
    fontFamily: string;
    fontSize: number;
    focusMode: FocusMode;
    typewriterMode: boolean;
    inactiveOpacity: number;
    typewriterPosition: number;
  };
  ai: {
    activeProvider: AiProviderKind;
    openaiCompatible: ProviderConfiguration;
    anthropic: ProviderConfiguration;
  };
  voice: {
    modelDirectory: string;
    sampleRate: number;
  };
  updates?: {
    autoCheck: boolean;
  };
}

export type SecretUpdate =
  | { action: "keep" }
  | { action: "clear" }
  | { action: "replace"; value: string };

export interface UpdateSettingsRequest {
  appearance?: Partial<PublicSettings["appearance"]>;
  ai?: {
    activeProvider?: AiProviderKind;
    openaiCompatible?: Partial<Omit<ProviderConfiguration, "apiKeyConfigured">>;
    anthropic?: Partial<Omit<ProviderConfiguration, "apiKeyConfigured">>;
  };
  voice?: Partial<PublicSettings["voice"]>;
  updates?: { autoCheck?: boolean };
  apiKeys?: Partial<Record<AiProviderKind, SecretUpdate>>;
}

export type RevisionIntent = "proofread" | "clarify" | "concise" | "spoken-to-written";

export interface StartRevisionRequest {
  provider?: AiProviderKind;
  text: string;
  intent: RevisionIntent;
  instruction?: string;
}

export interface StartedRevision {
  streamId: string;
}

export interface AiUsage {
  inputTokens?: number;
  outputTokens?: number;
}

export type AiStreamEvent =
  | { streamId: string; type: "started" }
  | { streamId: string; type: "delta"; text: string }
  | { streamId: string; type: "completed"; text: string; usage?: AiUsage }
  | { streamId: string; type: "cancelled" }
  | { streamId: string; type: "error"; error: AppError };

export type MicrophonePermissionStatus = "granted" | "denied" | "restricted" | "not-determined" | "unknown";

export interface MicrophonePermission {
  status: MicrophonePermissionStatus;
  canRequest: boolean;
}

export type AsrState = "idle" | "starting" | "ready" | "listening" | "unavailable" | "error";

export interface AsrStatus {
  state: AsrState;
  sessionId: string | null;
  message?: string;
  code?: "NATIVE_PACKAGE_MISSING" | "MODEL_MISSING" | "INITIALIZATION_FAILED" | "WORKER_EXITED";
}

export interface StartAsrRequest {
  modelDirectory?: string;
  sampleRate?: number;
}

export interface StartAsrResult {
  sessionId: string;
  sampleRate: number;
}

export type AsrEvent =
  | { type: "status"; status: AsrStatus }
  | { type: "partial"; sessionId: string; text: string }
  | { type: "final"; sessionId: string; text: string }
  | { type: "error"; sessionId: string | null; error: AppError };

export interface DocumentsApi {
  newDocument(): Promise<Result<MarkdownDocument>>;
  open(request?: OpenDocumentRequest): Promise<Result<MarkdownDocument>>;
  save(request: SaveDocumentRequest): Promise<Result<SaveDocumentResult>>;
  saveAs(request: SaveDocumentRequest): Promise<Result<SaveDocumentResult>>;
  listRecent(): Promise<Result<RecentFile[]>>;
  listRecoveries(): Promise<Result<RecoverySnapshot[]>>;
  writeRecovery(request: WriteRecoveryRequest): Promise<Result<void>>;
  discardRecovery(request: DiscardRecoveryRequest): Promise<Result<void>>;
  onChanged(listener: (event: DocumentChangeEvent) => void): () => void;
}

export interface VoiceApi {
  selectModelDirectory(): Promise<Result<string | null>>;
  getPermission(): Promise<Result<MicrophonePermission>>;
  requestPermission(): Promise<Result<MicrophonePermission>>;
  getStatus(): Promise<Result<AsrStatus>>;
  start(request?: StartAsrRequest): Promise<Result<StartAsrResult>>;
  pushAudio(sessionId: string, samples: Float32Array): void;
  stop(sessionId: string): Promise<Result<void>>;
  onEvent(listener: (event: AsrEvent) => void): () => void;
}

export interface ScribeDesktopApi {
  app: {
    getInfo(): Promise<Result<RuntimeAppInfo>>;
  };
  updates: UpdatesApi;
  documents: DocumentsApi;
  settings: {
    get(): Promise<Result<PublicSettings>>;
    update(request: UpdateSettingsRequest): Promise<Result<PublicSettings>>;
    setApiKey(provider: AiProviderKind, update: SecretUpdate): Promise<Result<PublicSettings>>;
    hasApiKey(provider: AiProviderKind): Promise<Result<boolean>>;
  };
  ai: {
    revise(request: StartRevisionRequest): Promise<Result<StartedRevision>>;
    cancel(streamId: string): Promise<Result<void>>;
    onEvent(listener: (event: AiStreamEvent) => void): () => void;
    /** @deprecated Use `revise`. */
    startRevision(request: StartRevisionRequest): Promise<Result<StartedRevision>>;
    /** @deprecated Use `cancel`. */
    cancelRevision(streamId: string): Promise<Result<void>>;
  };
  voice: VoiceApi;
  window: {
    toggleFullscreen(): Promise<Result<boolean>>;
    resolveClose(request: WindowCloseResolution): Promise<Result<void>>;
    onCloseRequested(listener: (request: WindowCloseRequest) => void): () => void;
  };

  /** @deprecated Use `documents`. Retained for the 0.1 renderer migration. */
  files: {
    create(): Promise<Result<MarkdownDocument>>;
    open(request?: OpenDocumentRequest): Promise<Result<MarkdownDocument>>;
    save(request: SaveDocumentRequest): Promise<Result<SaveDocumentResult>>;
    recent(): Promise<Result<RecentFile[]>>;
    recoveries(): Promise<Result<RecoverySnapshot[]>>;
    writeRecovery(request: WriteRecoveryRequest): Promise<Result<void>>;
    discardRecovery(request: DiscardRecoveryRequest): Promise<Result<void>>;
  };
  /** @deprecated Use `voice`. */
  microphone: {
    getPermission(): Promise<Result<MicrophonePermission>>;
    requestPermission(): Promise<Result<MicrophonePermission>>;
  };
  /** @deprecated Use `voice`. */
  asr: {
    getStatus(): Promise<Result<AsrStatus>>;
    start(request?: StartAsrRequest): Promise<Result<StartAsrResult>>;
    pushAudio(sessionId: string, samples: Float32Array): void;
    stop(sessionId: string): Promise<Result<void>>;
    onEvent(listener: (event: AsrEvent) => void): () => void;
  };
}
