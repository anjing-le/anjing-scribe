import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  AiStreamEvent,
  FocusMode,
  MarkdownDocument,
  PublicSettings,
  RecentFile,
  RevisionIntent,
  RuntimeAppInfo,
  UpdateSettingsRequest,
} from "../../shared/contracts";
import {
  FocusWritingEditor,
  type FocusWritingEditorHandle,
} from "../editor";
import { SettingsPanel } from "./components/SettingsPanel";
import { Sidebar } from "./components/Sidebar";
import { Statusbar } from "./components/Statusbar";
import { Titlebar, type SaveState } from "./components/Titlebar";
import { RevisionPanel } from "./components/RevisionPanel";
import { UpdateNotice } from "./components/UpdateNotice";
import {
  FileConflictDialog,
  LeaveDocumentDialog,
} from "./components/DocumentDecisionDialog";
import {
  countText,
  createUntitledDocument,
  DEFAULT_SETTINGS,
} from "./defaults";
import { useVoiceInput } from "./hooks/useVoiceInput";
import { useUpdates } from "./hooks/useUpdates";
import {
  findLocalSuggestions,
  isLocalSuggestionCurrent,
  isRevisionTargetCurrent,
  resolveRevisionSource,
  type AiRevisionState,
  type LocalSuggestion,
  type RevisionTarget,
} from "./revision";

const EMPTY_AI_REVISION: AiRevisionState = {
  status: "idle",
  source: "",
  result: "",
};

type PendingTransition =
  | { kind: "create" }
  | { kind: "open"; path?: string }
  | { kind: "close"; requestId: string };

interface LeavePrompt {
  transition: PendingTransition;
}

interface ConflictPrompt {
  message: string;
  path: string;
  transition: PendingTransition | null;
}

interface SaveOptions {
  overwrite?: boolean;
  quiet?: boolean;
  saveAs?: boolean;
  transition?: PendingTransition | null;
}

interface SaveBinding {
  document: MarkdownDocument;
  generation: number;
}

type SaveOutcome = "saved" | "cancelled" | "conflict" | "failed" | "stale";

function isDocumentDirty(document: MarkdownDocument, baseline: string): boolean {
  return document.recovered || document.content !== baseline;
}

export function App() {
  const editorRef = useRef<FocusWritingEditorHandle>(null);
  const activeRevisionStream = useRef<string | null>(null);
  const revisionTarget = useRef<RevisionTarget | null>(null);
  const [documentState, setDocumentState] = useState<MarkdownDocument>(() => createUntitledDocument());
  const [savedContent, setSavedContent] = useState("");
  const documentRef = useRef(documentState);
  const documentGenerationRef = useRef(0);
  const savedContentRef = useRef(savedContent);
  const recoveryEpochsRef = useRef(new Map<string, number>());
  const recoveryTailRef = useRef<Promise<void>>(Promise.resolve());
  const recoveryTimerRef = useRef<number | null>(null);
  const pendingRecoveryRef = useRef<{ document: MarkdownDocument; epoch: number } | null>(null);
  const saveTailRef = useRef<Promise<void>>(Promise.resolve());
  const decisionLockRef = useRef(false);
  const dirtyHistoryRef = useRef({ id: documentState.id, dirty: false });
  const [settings, setSettings] = useState<PublicSettings>(DEFAULT_SETTINGS);
  const [appInfo, setAppInfo] = useState<RuntimeAppInfo | null>(null);
  const [recentFiles, setRecentFiles] = useState<RecentFile[]>([]);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [revisionOpen, setRevisionOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [appearancePreview, setAppearancePreview] = useState<PublicSettings["appearance"] | null>(null);
  const [settingsSaving, setSettingsSaving] = useState(false);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [ignoredSuggestionIds, setIgnoredSuggestionIds] = useState<Set<string>>(() => new Set());
  const [localSuggestions, setLocalSuggestions] = useState<LocalSuggestion[]>([]);
  const [aiRevision, setAiRevision] = useState<AiRevisionState>(EMPTY_AI_REVISION);
  const [leavePrompt, setLeavePrompt] = useState<LeavePrompt | null>(null);
  const [conflictPrompt, setConflictPrompt] = useState<ConflictPrompt | null>(null);
  const [decisionBusy, setDecisionBusy] = useState(false);

  const voice = useVoiceInput(editorRef, settings, appInfo?.capabilities.supportsVoiceInput);
  const updates = useUpdates();
  const dirty = isDocumentDirty(documentState, savedContent);
  const counts = useMemo(() => countText(documentState.content), [documentState.content]);
  const providerConfig = settings.ai.activeProvider === "anthropic"
    ? settings.ai.anthropic
    : settings.ai.openaiCompatible;
  const providerReady = providerConfig.apiKeyConfigured && Boolean(providerConfig.model.trim());
  const activeAppearance = appearancePreview ?? settings.appearance;

  const openSettings = useCallback(() => {
    if (settingsOpen) return;
    setAppearancePreview(null);
    setSettingsError(null);
    setSettingsOpen(true);
  }, [settingsOpen]);

  const closeSettings = useCallback(() => {
    setAppearancePreview(null);
    setSettingsOpen(false);
  }, []);

  const saveState: SaveState = saveError
    ? "error"
    : saving
      ? "saving"
      : documentState.recovered
        ? "recovered"
        : dirty
          ? "dirty"
          : "saved";

  const refreshRecents = useCallback(async () => {
    const result = await window.scribe?.documents.listRecent();
    if (result?.ok) setRecentFiles(result.value);
  }, []);

  const recoveryEpoch = useCallback((id: string) => recoveryEpochsRef.current.get(id) ?? 0, []);

  const advanceRecoveryEpoch = useCallback((id: string) => {
    const next = (recoveryEpochsRef.current.get(id) ?? 0) + 1;
    recoveryEpochsRef.current.set(id, next);
    return next;
  }, []);

  const cancelScheduledRecovery = useCallback(() => {
    if (recoveryTimerRef.current !== null) window.clearTimeout(recoveryTimerRef.current);
    recoveryTimerRef.current = null;
    pendingRecoveryRef.current = null;
  }, []);

  const enqueueRecoveryOperation = useCallback((operation: () => Promise<void>) => {
    const next = recoveryTailRef.current.catch(() => undefined).then(operation);
    recoveryTailRef.current = next.catch(() => undefined);
    return next;
  }, []);

  const writeRecovery = useCallback((document: MarkdownDocument, epoch: number) => {
    return enqueueRecoveryOperation(async () => {
      const api = window.scribe;
      if (!api) return;
      const result = await api.documents.writeRecovery({
        id: document.id,
        path: document.path,
        title: document.title,
        content: document.content,
        revision: document.revision,
        recoveryEpoch: epoch,
      });
      if (!result.ok) throw new Error(result.error.message);
    });
  }, [enqueueRecoveryOperation]);

  const discardRecovery = useCallback((id: string, epoch: number) => {
    return enqueueRecoveryOperation(async () => {
      const api = window.scribe;
      if (!api) return;
      const result = await api.documents.discardRecovery({ id, recoveryEpoch: epoch });
      if (!result.ok) throw new Error(result.error.message);
    });
  }, [enqueueRecoveryOperation]);

  const flushRecovery = useCallback(async (snapshot: MarkdownDocument) => {
    cancelScheduledRecovery();
    if (!isDocumentDirty(snapshot, savedContentRef.current)) {
      await recoveryTailRef.current.catch(() => undefined);
      return true;
    }
    try {
      await writeRecovery(snapshot, recoveryEpoch(snapshot.id));
      return true;
    } catch (error) {
      setNotice(error instanceof Error ? `恢复稿写入失败：${error.message}` : "恢复稿写入失败");
      return false;
    }
  }, [cancelScheduledRecovery, recoveryEpoch, writeRecovery]);

  const clearRecovery = useCallback(async (snapshot: MarkdownDocument) => {
    cancelScheduledRecovery();
    const epoch = advanceRecoveryEpoch(snapshot.id);
    try {
      await discardRecovery(snapshot.id, epoch);
      return true;
    } catch (error) {
      setNotice(error instanceof Error ? `无法清除恢复稿：${error.message}` : "无法清除恢复稿");
      return false;
    }
  }, [advanceRecoveryEpoch, cancelScheduledRecovery, discardRecovery]);

  const ensureLatestRecovery = useCallback(async (snapshot = documentRef.current) => {
    cancelScheduledRecovery();
    if (!isDocumentDirty(snapshot, savedContentRef.current)) return;
    try {
      await writeRecovery(snapshot, recoveryEpoch(snapshot.id));
    } catch (error) {
      setNotice(error instanceof Error ? `恢复稿写入失败：${error.message}` : "恢复稿写入失败");
    }
  }, [cancelScheduledRecovery, recoveryEpoch, writeRecovery]);

  const adoptDocument = useCallback((next: MarkdownDocument) => {
    cancelScheduledRecovery();
    documentGenerationRef.current += 1;
    documentRef.current = next;
    savedContentRef.current = next.content;
    dirtyHistoryRef.current = { id: next.id, dirty: isDocumentDirty(next, next.content) };
    setDocumentState(next);
    setSavedContent(next.content);
    setSaveError(null);
    setIgnoredSuggestionIds(new Set());
    setAiRevision(EMPTY_AI_REVISION);
    revisionTarget.current = null;
    window.setTimeout(() => editorRef.current?.focus(), 0);
  }, [cancelScheduledRecovery]);

  useEffect(() => {
    const api = window.scribe;
    if (!api) return;
    let alive = true;
    const request = api.app?.getInfo?.();
    if (!request) return;
    void request.then((result) => {
      if (alive && result.ok) setAppInfo(result.value);
    });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    const api = window.scribe;
    if (!api) return;
    let alive = true;
    const startupDocument = documentRef.current;
    void Promise.all([
      api.settings.get(),
      api.documents.listRecent(),
      api.documents.listRecoveries(),
    ]).then(([settingsResult, recentsResult, recoveriesResult]) => {
      if (!alive) return;
      if (settingsResult.ok) setSettings(settingsResult.value);
      if (recentsResult.ok) setRecentFiles(recentsResult.value);
      if (recoveriesResult.ok && recoveriesResult.value.length > 0) {
        const latest = [...recoveriesResult.value].sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))[0];
        if (!latest) return;
        const current = documentRef.current;
        if (
          current.id !== startupDocument.id
          || current.content !== startupDocument.content
          || isDocumentDirty(current, savedContentRef.current)
        ) return;
        const recovered: MarkdownDocument = {
          id: latest.id,
          path: latest.path,
          title: latest.title,
          content: latest.content,
          lastSavedAt: null,
          recovered: true,
          revision: latest.revision,
        };
        adoptDocument(recovered);
        setNotice("已找回上次未保存的文字");
      }
    });
    return () => { alive = false; };
  }, [adoptDocument]);

  useEffect(() => {
    const snapshot = documentState.content;
    const timer = window.setTimeout(() => {
      setLocalSuggestions(findLocalSuggestions(snapshot));
    }, 300);
    return () => window.clearTimeout(timer);
  }, [documentState.content]);

  useEffect(() => {
    cancelScheduledRecovery();
    if (!window.scribe || !dirty) return;
    const snapshot = documentState;
    const epoch = recoveryEpoch(snapshot.id);
    const timer = window.setTimeout(() => {
      if (recoveryTimerRef.current !== timer) return;
      recoveryTimerRef.current = null;
      pendingRecoveryRef.current = null;
      void writeRecovery(snapshot, epoch).catch((error) => {
        setNotice(error instanceof Error ? `恢复稿写入失败：${error.message}` : "恢复稿写入失败");
      });
    }, 850);
    recoveryTimerRef.current = timer;
    pendingRecoveryRef.current = { document: snapshot, epoch };
    return () => {
      if (recoveryTimerRef.current === timer) cancelScheduledRecovery();
    };
  }, [cancelScheduledRecovery, dirty, documentState, recoveryEpoch, writeRecovery]);

  useEffect(() => {
    const previous = dirtyHistoryRef.current;
    dirtyHistoryRef.current = { id: documentState.id, dirty };
    if (previous.id === documentState.id && previous.dirty && !dirty) {
      void clearRecovery(documentState);
    }
  }, [clearRecovery, dirty, documentState]);

  const performTransition = useCallback(async (transition: PendingTransition) => {
    const api = window.scribe;
    if (transition.kind === "close") {
      const result = await api?.window.resolveClose({ requestId: transition.requestId, action: "close" });
      if (result && !result.ok) {
        setNotice(result.error.message);
        return false;
      }
      return true;
    }

    if (transition.kind === "create") {
      if (!api) {
        adoptDocument(createUntitledDocument());
        return true;
      }
      const result = await api.documents.newDocument();
      if (result.ok) {
        adoptDocument(result.value);
        return true;
      }
      if (result.error.code !== "CANCELLED") setNotice(result.error.message);
      return false;
    }

    if (!api) {
      setNotice("文件选择仅在静写桌面客户端中可用");
      return false;
    }
    const result = await api.documents.open(transition.path ? { path: transition.path } : undefined);
    if (result.ok) {
      adoptDocument(result.value);
      void refreshRecents();
      return true;
    }
    if (result.error.code !== "CANCELLED") setNotice(result.error.message);
    return false;
  }, [adoptDocument, refreshRecents]);

  const stopDocumentActivities = useCallback(async () => {
    if (["starting", "ready", "listening"].includes(voice.status.state)) await voice.stop();
    const streamId = activeRevisionStream.current;
    activeRevisionStream.current = null;
    revisionTarget.current = null;
    setAiRevision(EMPTY_AI_REVISION);
    if (streamId && window.scribe) await window.scribe.ai.cancel(streamId);
  }, [voice.status.state, voice.stop]);

  const runSave = useCallback(async (
    binding: SaveBinding,
    options: SaveOptions = {},
  ): Promise<SaveOutcome> => {
    const { overwrite = false, quiet = false, saveAs = false, transition = null } = options;
    const snapshot = binding.document;
    const isCurrentDocument = () => (
      documentGenerationRef.current === binding.generation
      && documentRef.current.id === snapshot.id
    );
    if (!isCurrentDocument()) return "stale";
    setSaving(true);
    setSaveError(null);
    await flushRecovery(snapshot);
    if (!isCurrentDocument()) {
      setSaving(false);
      return "stale";
    }
    const epoch = advanceRecoveryEpoch(snapshot.id);
    const api = window.scribe;

    if (!api) {
      const current = documentRef.current;
      savedContentRef.current = snapshot.content;
      setSavedContent(snapshot.content);
      const next = { ...current, recovered: false };
      documentRef.current = next;
      setDocumentState(next);
      if (isDocumentDirty(next, snapshot.content)) void ensureLatestRecovery(next);
      setSaving(false);
      if (!quiet) setNotice("浏览器预览中已暂存；桌面版会写入 Markdown 文件");
      return "saved";
    }

    try {
      const request = {
        id: snapshot.id,
        path: snapshot.path,
        content: snapshot.content,
        saveAs: saveAs || !snapshot.path,
        expectedRevision: snapshot.revision,
        overwrite,
        recoveryEpoch: epoch,
      };
      const result = saveAs
        ? await api.documents.saveAs(request)
        : await api.documents.save(request);
      setSaving(false);
      if (!result.ok) {
        if (!isCurrentDocument()) return "stale";
        if (result.error.code === "FILE_CONFLICT") {
          const detailPath = result.error.details?.path;
          decisionLockRef.current = true;
          setLeavePrompt(null);
          setConflictPrompt({
            message: result.error.message,
            path: typeof detailPath === "string" ? detailPath : snapshot.path ?? "",
            transition,
          });
          setDecisionBusy(false);
          void ensureLatestRecovery(documentRef.current);
          return "conflict";
        }
        void ensureLatestRecovery(documentRef.current);
        if (result.error.code === "CANCELLED") return "cancelled";
        setSaveError(result.error.message);
        if (!quiet) setNotice(result.error.message);
        return "failed";
      }

      if (!isCurrentDocument()) {
        void refreshRecents();
        return "stale";
      }
      savedContentRef.current = snapshot.content;
      setSavedContent(snapshot.content);
      const current = documentRef.current;
      const next: MarkdownDocument = {
        ...current,
        path: result.value.path,
        title: result.value.title,
        lastSavedAt: result.value.savedAt,
        recovered: false,
        revision: result.value.revision,
      };
      documentRef.current = next;
      setDocumentState(next);
      if (isDocumentDirty(next, snapshot.content)) void ensureLatestRecovery(next);
      void refreshRecents();
      if (!quiet) setNotice("已保存到本地 Markdown 文件");
      return "saved";
    } catch (error) {
      setSaving(false);
      if (!isCurrentDocument()) return "stale";
      const message = error instanceof Error ? error.message : "保存失败";
      setSaveError(message);
      if (!quiet) setNotice(message);
      void ensureLatestRecovery(documentRef.current);
      return "failed";
    }
  }, [advanceRecoveryEpoch, ensureLatestRecovery, flushRecovery, refreshRecents]);

  const saveDocument = useCallback((options: SaveOptions = {}) => {
    const binding: SaveBinding = {
      document: documentRef.current,
      generation: documentGenerationRef.current,
    };
    const next = saveTailRef.current.catch(() => undefined).then(() => runSave(binding, options));
    saveTailRef.current = next.then(() => undefined, () => undefined);
    return next;
  }, [runSave]);

  useEffect(() => {
    if (!dirty || !documentState.path || saving || leavePrompt || conflictPrompt) return;
    const timer = window.setTimeout(() => { void saveDocument({ quiet: true }); }, 1600);
    return () => window.clearTimeout(timer);
  }, [conflictPrompt, dirty, documentState.content, documentState.path, leavePrompt, saveDocument, saving]);

  const requestTransition = useCallback(async (transition: PendingTransition) => {
    if (decisionLockRef.current) {
      if (transition.kind === "close") {
        await window.scribe?.window.resolveClose({ requestId: transition.requestId, action: "cancel" });
      }
      return;
    }
    decisionLockRef.current = true;
    await stopDocumentActivities();
    const snapshot = documentRef.current;
    if (isDocumentDirty(snapshot, savedContentRef.current)) {
      setLeavePrompt({ transition });
      setDecisionBusy(true);
      await flushRecovery(snapshot);
      setDecisionBusy(false);
      return;
    }

    const cleared = await clearRecovery(snapshot);
    if (!cleared) {
      decisionLockRef.current = false;
      if (transition.kind === "close") {
        await window.scribe?.window.resolveClose({ requestId: transition.requestId, action: "cancel" });
      }
      return;
    }
    await performTransition(transition);
    decisionLockRef.current = false;
  }, [clearRecovery, flushRecovery, performTransition, stopDocumentActivities]);

  const cancelPendingTransition = useCallback(async () => {
    const prompt = leavePrompt;
    if (!prompt || decisionBusy) return;
    setLeavePrompt(null);
    decisionLockRef.current = false;
    if (prompt.transition.kind === "close") {
      await window.scribe?.window.resolveClose({ requestId: prompt.transition.requestId, action: "cancel" });
    }
  }, [decisionBusy, leavePrompt]);

  const discardAndContinue = useCallback(async () => {
    const prompt = leavePrompt;
    if (!prompt || decisionBusy) return;
    setDecisionBusy(true);
    const snapshot = documentRef.current;
    const cleared = await clearRecovery(snapshot);
    if (!cleared) {
      setDecisionBusy(false);
      return;
    }
    setLeavePrompt(null);
    const completed = await performTransition(prompt.transition);
    if (!completed && isDocumentDirty(documentRef.current, savedContentRef.current)) {
      void ensureLatestRecovery(documentRef.current);
    }
    setDecisionBusy(false);
    decisionLockRef.current = false;
  }, [clearRecovery, decisionBusy, ensureLatestRecovery, leavePrompt, performTransition]);

  const saveAndContinue = useCallback(async () => {
    const prompt = leavePrompt;
    if (!prompt || decisionBusy) return;
    setDecisionBusy(true);
    const outcome = await saveDocument({ transition: prompt.transition });
    if (outcome === "saved") {
      setLeavePrompt(null);
      await performTransition(prompt.transition);
      decisionLockRef.current = false;
    }
    if (outcome !== "conflict") setDecisionBusy(false);
  }, [decisionBusy, leavePrompt, performTransition, saveDocument]);

  const cancelConflict = useCallback(async () => {
    const prompt = conflictPrompt;
    if (!prompt || decisionBusy) return;
    setConflictPrompt(null);
    decisionLockRef.current = false;
    void ensureLatestRecovery(documentRef.current);
    if (prompt.transition?.kind === "close") {
      await window.scribe?.window.resolveClose({ requestId: prompt.transition.requestId, action: "cancel" });
    }
  }, [conflictPrompt, decisionBusy, ensureLatestRecovery]);

  const resolveConflictWithSave = useCallback(async (mode: "save-as" | "overwrite") => {
    const prompt = conflictPrompt;
    if (!prompt || decisionBusy) return;
    setDecisionBusy(true);
    const outcome = await saveDocument({
      overwrite: mode === "overwrite",
      saveAs: mode === "save-as",
      transition: prompt.transition,
    });
    if (outcome === "saved") {
      setConflictPrompt(null);
      if (prompt.transition) await performTransition(prompt.transition);
      decisionLockRef.current = false;
    } else if (outcome !== "conflict") {
      setConflictPrompt(prompt);
    }
    setDecisionBusy(false);
  }, [conflictPrompt, decisionBusy, performTransition, saveDocument]);

  const reloadConflict = useCallback(async () => {
    const prompt = conflictPrompt;
    const api = window.scribe;
    if (!prompt || !api || decisionBusy) return;
    setDecisionBusy(true);
    const abandoned = documentRef.current;
    if (!(await clearRecovery(abandoned))) {
      setDecisionBusy(false);
      return;
    }
    const result = await api.documents.open({ path: prompt.path });
    if (!result.ok) {
      setNotice(result.error.message);
      setDecisionBusy(false);
      void ensureLatestRecovery(abandoned);
      return;
    }
    adoptDocument(result.value);
    setConflictPrompt(null);
    if (prompt.transition) await performTransition(prompt.transition);
    decisionLockRef.current = false;
    setDecisionBusy(false);
    void refreshRecents();
  }, [adoptDocument, clearRecovery, conflictPrompt, decisionBusy, ensureLatestRecovery, performTransition, refreshRecents]);

  const createDocument = useCallback(() => requestTransition({ kind: "create" }), [requestTransition]);

  const openDocument = useCallback((path?: string) => requestTransition(
    path === undefined ? { kind: "open" } : { kind: "open", path },
  ), [requestTransition]);

  useEffect(() => {
    const api = window.scribe;
    if (!api) return;
    return api.window.onCloseRequested((request) => {
      void requestTransition({ kind: "close", requestId: request.requestId });
    });
  }, [requestTransition]);

  useEffect(() => {
    function handleShortcut(event: KeyboardEvent) {
      const modifier = appInfo?.capabilities.primaryShortcutModifier ?? "meta";
      if (modifier === "meta" ? !event.metaKey : !event.ctrlKey) return;
      const key = event.key.toLowerCase();
      if (decisionLockRef.current && ["n", "o", "s"].includes(key)) {
        event.preventDefault();
        return;
      }
      if (key === "n") { event.preventDefault(); void createDocument(); }
      if (key === "o") { event.preventDefault(); void openDocument(); }
      if (key === "s") { event.preventDefault(); void saveDocument({ saveAs: event.shiftKey }); }
      if (key === ",") { event.preventDefault(); openSettings(); }
    }
    window.addEventListener("keydown", handleShortcut);
    return () => window.removeEventListener("keydown", handleShortcut);
  }, [appInfo?.capabilities.primaryShortcutModifier, createDocument, openDocument, openSettings, saveDocument]);

  useEffect(() => {
    const api = window.scribe;
    if (!api) return;
    return api.ai.onEvent((event: AiStreamEvent) => {
      if (event.streamId !== activeRevisionStream.current) return;
      if (event.type === "delta") {
        setAiRevision((current) => ({ ...current, status: "streaming", result: current.result + event.text }));
      } else if (event.type === "completed") {
        setAiRevision((current) => ({ ...current, status: "ready", result: event.text || current.result }));
        activeRevisionStream.current = null;
      } else if (event.type === "error") {
        setAiRevision((current) => ({ ...current, status: "error", message: event.error.message }));
        activeRevisionStream.current = null;
      } else if (event.type === "cancelled") {
        setAiRevision(EMPTY_AI_REVISION);
        activeRevisionStream.current = null;
      }
    });
  }, []);

  const updateAppearance = useCallback((patch: Partial<PublicSettings["appearance"]>) => {
    setSettings((current) => ({
      ...current,
      appearance: { ...current.appearance, ...patch },
    }));
    void window.scribe?.settings.update({ appearance: patch }).then((result) => {
      if (result && !result.ok) setNotice(result.error.message);
    });
  }, []);

  const saveSettings = useCallback(async (request: UpdateSettingsRequest) => {
    const api = window.scribe;
    setSettingsSaving(true);
    setSettingsError(null);
    if (!api) {
      setSettings((current) => ({
        ...current,
        appearance: { ...current.appearance, ...request.appearance },
        ai: request.ai
          ? {
              activeProvider: request.ai.activeProvider ?? current.ai.activeProvider,
              openaiCompatible: {
                ...current.ai.openaiCompatible,
                ...request.ai.openaiCompatible,
              },
              anthropic: {
                ...current.ai.anthropic,
                ...request.ai.anthropic,
              },
            }
          : current.ai,
        voice: { ...current.voice, ...request.voice },
      }));
      setAppearancePreview(null);
      setSettingsSaving(false);
      return true;
    }
    try {
      const result = await api.settings.update(request);
      if (!result.ok) {
        setSettingsError(result.error.message);
        return false;
      }
      setSettings(result.value);
      setAppearancePreview(null);
      setNotice("设置已保存");
      return true;
    } catch {
      setSettingsError("设置保存失败，请重试");
      return false;
    } finally {
      setSettingsSaving(false);
    }
  }, []);

  const applyLocalSuggestion = useCallback((suggestion: LocalSuggestion) => {
    const view = editorRef.current?.getView();
    const currentDocumentText = view?.state.doc.toString();
    if (view && currentDocumentText && isLocalSuggestionCurrent(currentDocumentText, suggestion)) {
      view.dispatch({
        changes: { from: suggestion.from, to: suggestion.to, insert: suggestion.replacement },
        selection: { anchor: suggestion.from + suggestion.replacement.length },
        scrollIntoView: true,
      });
      view.focus();
    } else {
      setNotice("文字已经变化，请重新检查后再接受建议");
    }
  }, []);

  const invalidateRevision = useCallback(() => {
    const streamId = activeRevisionStream.current;
    activeRevisionStream.current = null;
    revisionTarget.current = null;
    if (streamId && window.scribe) void window.scribe.ai.cancel(streamId);
    setAiRevision((current) => current.status === "idle"
      ? current
      : { ...current, status: "error", message: "原文已变化，请重新发起修订" });
  }, []);

  const startRevision = useCallback(async (intent: RevisionIntent) => {
    const api = window.scribe;
    if (!api) {
      setNotice("模型修订仅在静写桌面客户端中可用");
      return;
    }
    const view = editorRef.current?.getView();
    const documentText = view?.state.doc.toString() ?? documentRef.current.content;
    const selection = view?.state.selection.main;
    const source = resolveRevisionSource(documentText, {
      from: selection?.from ?? 0,
      to: selection?.to ?? 0,
      head: selection?.head ?? 0,
    });
    if (!source.text.trim()) {
      setNotice("先写下一些文字，再开始修订");
      return;
    }
    revisionTarget.current = source.target;
    setAiRevision({ status: "streaming", source: source.text, result: "" });
    const result = await api.ai.revise({
      provider: settings.ai.activeProvider,
      text: source.text,
      intent,
    });
    if (revisionTarget.current !== source.target) {
      if (result.ok) void api.ai.cancel(result.value.streamId);
      return;
    }
    if (!result.ok) {
      revisionTarget.current = null;
      setAiRevision({ status: "error", source: source.text, result: "", message: result.error.message });
      return;
    }
    activeRevisionStream.current = result.value.streamId;
  }, [settings.ai.activeProvider]);

  const cancelRevision = useCallback(() => {
    const streamId = activeRevisionStream.current;
    if (streamId && window.scribe) void window.scribe.ai.cancel(streamId);
    activeRevisionStream.current = null;
    revisionTarget.current = null;
    setAiRevision(EMPTY_AI_REVISION);
  }, []);

  const applyAiRevision = useCallback(() => {
    const view = editorRef.current?.getView();
    const target = revisionTarget.current;
    if (!view || !target || !isRevisionTargetCurrent(view.state.doc.toString(), target, aiRevision.source)) {
      invalidateRevision();
      setNotice("原文已经变化，请重新发起修订");
      return;
    }
    revisionTarget.current = null;
    activeRevisionStream.current = null;
    setAiRevision(EMPTY_AI_REVISION);
    view.dispatch({
      changes: { from: target.from, to: target.to, insert: aiRevision.result },
      selection: { anchor: target.from + aiRevision.result.length },
      scrollIntoView: true,
    });
    view.focus();
  }, [aiRevision.result, aiRevision.source, invalidateRevision]);

  const toggleFullscreen = useCallback(async () => {
    const result = await window.scribe?.window.toggleFullscreen();
    if (!result) {
      setNotice("全屏模式仅在静写桌面客户端中可用");
      return;
    }
    if (!result.ok) setNotice(result.error.message);
  }, []);

  const isDark = activeAppearance.theme === "dark";

  return (
    <div className="app" data-theme={activeAppearance.theme}>
      <Sidebar
        collapsed={sidebarCollapsed}
        currentPath={documentState.path}
        onCollapse={() => setSidebarCollapsed((current) => !current)}
        onCreate={() => void createDocument()}
        onOpen={() => void openDocument()}
        onOpenRecent={(path) => void openDocument(path)}
        recentFiles={recentFiles}
      />

      <main className="workspace">
        <Titlebar
          onOpenSettings={openSettings}
          onToggleFullscreen={() => void toggleFullscreen()}
          onToggleRevision={() => setRevisionOpen((current) => !current)}
          revisionOpen={revisionOpen}
          saveState={saveState}
          title={documentState.title}
        />
        <div className="writing-layout">
          <section className="editor-stage" aria-label="写作区域">
            <FocusWritingEditor
              ariaLabel="Markdown 稿件"
              autoFocus
              className="scribe-editor"
              colorScheme={activeAppearance.theme}
              focusMode={activeAppearance.focusMode}
              fontFamily={activeAppearance.fontFamily}
              fontSize={activeAppearance.fontSize}
              inactiveOpacity={activeAppearance.inactiveOpacity}
              lineHeight={1.92}
              onChange={(content) => {
                const target = revisionTarget.current;
                if (target && content !== target.documentText) invalidateRevision();
                const next = { ...documentRef.current, content };
                documentRef.current = next;
                setDocumentState(next);
                setSaveError(null);
              }}
              placeholder={'从这里开始。\n\n你可以码字，也可以按下麦克风，让思绪自然落下来。'}
              ref={editorRef}
              typewriterMode={activeAppearance.typewriterMode}
              typewriterPosition={activeAppearance.typewriterPosition}
              value={documentState.content}
            />
          </section>
          <RevisionPanel
            aiRevision={aiRevision}
            ignoredSuggestionIds={ignoredSuggestionIds}
            onApplyRevision={applyAiRevision}
            onApplySuggestion={applyLocalSuggestion}
            onCancelRevision={cancelRevision}
            onClose={() => setRevisionOpen(false)}
            onIgnoreSuggestion={(id) => setIgnoredSuggestionIds((current) => new Set(current).add(id))}
            onOpenSettings={openSettings}
            onStartRevision={(intent) => void startRevision(intent)}
            open={revisionOpen}
            providerReady={providerReady}
            suggestions={localSuggestions}
          />
        </div>
        <Statusbar
          characters={counts.characters}
          focusMode={activeAppearance.focusMode}
          onFocusModeChange={(mode: FocusMode) => updateAppearance({ focusMode: mode })}
          onToggleTypewriter={() => updateAppearance({ typewriterMode: !activeAppearance.typewriterMode })}
          onToggleVoice={() => void voice.toggle()}
          typewriterMode={activeAppearance.typewriterMode}
          voicePartial={voice.partial}
          voiceStatus={voice.status}
        />
      </main>

      <SettingsPanel
        appInfo={appInfo}
        error={settingsError}
        onCheckUpdates={updates.check}
        onClose={closeSettings}
        onPreviewAppearance={setAppearancePreview}
        onSave={saveSettings}
        open={settingsOpen}
        saving={settingsSaving}
        settings={settings}
        updatesAvailable={updates.available}
      />

      <UpdateNotice
        actionError={updates.actionError}
        busy={updates.busy}
        onCancelDownload={() => void updates.cancelDownload()}
        onCheck={() => void updates.check()}
        onDefer={() => void updates.defer()}
        onDownload={() => void updates.download()}
        onIgnore={() => void updates.ignore()}
        onOpenDownloaded={() => void updates.openDownloaded()}
        onOpenReleasePage={() => void updates.openReleasePage()}
        onRetry={() => void updates.retry()}
        status={updates.status}
      />

      {leavePrompt && (
        <LeaveDocumentDialog
          busy={decisionBusy}
          closing={leavePrompt.transition.kind === "close"}
          onCancel={() => void cancelPendingTransition()}
          onDiscard={() => void discardAndContinue()}
          onSave={() => void saveAndContinue()}
        />
      )}

      {conflictPrompt && (
        <FileConflictDialog
          busy={decisionBusy}
          message={conflictPrompt.message}
          onCancel={() => void cancelConflict()}
          onOverwrite={() => void resolveConflictWithSave("overwrite")}
          onReload={() => void reloadConflict()}
          onSaveAs={() => void resolveConflictWithSave("save-as")}
          path={conflictPrompt.path}
        />
      )}

      {(notice || voice.error) && (
        <div className="toast" role="status">
          <span>{voice.error || notice}</span>
          <button type="button" onClick={() => { voice.clearError(); setNotice(null); }} aria-label="关闭提示"><IconClose /></button>
        </div>
      )}

      <div className="theme-probe" data-dark={isDark} aria-hidden="true" />
    </div>
  );
}

function IconClose() {
  return <span aria-hidden="true">×</span>;
}
