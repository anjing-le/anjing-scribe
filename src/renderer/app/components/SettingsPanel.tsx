import { useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import type {
  AiProviderKind,
  PublicSettings,
  RuntimeAppInfo,
  UpdateSettingsRequest,
} from "../../../shared/contracts";
import { Icon } from "./Icon";

interface SettingsPanelProps {
  appInfo?: RuntimeAppInfo | null;
  open: boolean;
  settings: PublicSettings;
  saving: boolean;
  error: string | null;
  updatesAvailable?: boolean;
  onClose(): void;
  onCheckUpdates?(): Promise<boolean>;
  onPreviewAppearance(appearance: PublicSettings["appearance"]): void;
  onSave(request: UpdateSettingsRequest): Promise<boolean>;
}

const fonts = [
  { value: "Songti SC", name: "宋体", note: "适合长文" },
  { value: "PingFang SC", name: "苹方", note: "清晰现代" },
  { value: "Kaiti SC", name: "楷体", note: "手稿气息" },
  { value: "Avenir Next", name: "Avenir", note: "中英混排" },
];

const themeOptions = [
  { value: "system" as const, label: "跟随系统", icon: "system" as const },
  { value: "light" as const, label: "浅色", icon: "sun" as const },
  { value: "dark" as const, label: "深色", icon: "moon" as const },
];

export function SettingsPanel({
  appInfo = null,
  open,
  settings,
  saving,
  error,
  updatesAvailable = false,
  onClose,
  onCheckUpdates,
  onPreviewAppearance,
  onSave,
}: SettingsPanelProps) {
  const [draft, setDraft] = useState(settings);
  const [apiKey, setApiKey] = useState("");
  const [clearApiKey, setClearApiKey] = useState(false);
  const [selectingModelDirectory, setSelectingModelDirectory] = useState(false);
  const [modelDirectoryError, setModelDirectoryError] = useState<string | null>(null);
  const [checkingUpdates, setCheckingUpdates] = useState(false);

  useEffect(() => {
    if (!open) return;
    setDraft(settings);
    setApiKey("");
    setClearApiKey(false);
    setSelectingModelDirectory(false);
    setModelDirectoryError(null);
  }, [open, settings]);

  const provider = draft.ai.activeProvider;
  const providerConfig = provider === "anthropic" ? draft.ai.anthropic : draft.ai.openaiCompatible;
  const providerLabel = provider === "anthropic" ? "Anthropic" : "OpenAI-compatible";
  const secureStorageName = appInfo?.capabilities.secureStorageName ?? "系统安全存储";
  const deviceLabel = appInfo?.capabilities.platform === "macos" ? "这台 Mac" : "这台设备";
  const voiceCapabilityKnown = appInfo !== null;
  const voiceSupported = appInfo?.capabilities.supportsVoiceInput === true;
  const updatePreferences = draft.updates ?? { autoCheck: true };

  const providerHint = useMemo(() => {
    if (apiKey) return `将安全保存到${secureStorageName}`;
    if (clearApiKey) return "保存后删除已有密钥";
    return providerConfig.apiKeyConfigured ? `已在${secureStorageName}中保存` : "尚未配置，仅在需要修订时使用";
  }, [apiKey, clearApiKey, providerConfig.apiKeyConfigured, secureStorageName]);

  function setProvider(nextProvider: AiProviderKind) {
    setDraft((current) => ({
      ...current,
      ai: { ...current.ai, activeProvider: nextProvider },
    }));
    setApiKey("");
    setClearApiKey(false);
  }

  function updateProviderConfig(field: "baseUrl" | "model", value: string) {
    setDraft((current) => {
      const key = current.ai.activeProvider === "anthropic" ? "anthropic" : "openaiCompatible";
      return {
        ...current,
        ai: {
          ...current.ai,
          [key]: { ...current.ai[key], [field]: value },
        },
      };
    });
  }

  function previewAppearance(patch: Partial<PublicSettings["appearance"]>) {
    const appearance = { ...draft.appearance, ...patch };
    setDraft((current) => ({
      ...current,
      appearance: { ...current.appearance, ...patch },
    }));
    onPreviewAppearance(appearance);
  }

  function dismiss() {
    if (!saving) onClose();
  }

  async function chooseModelDirectory() {
    setModelDirectoryError(null);
    if (!voiceSupported) {
      setModelDirectoryError("当前版本不支持本地语音");
      return;
    }
    const desktopApi = window.scribe;
    if (!desktopApi) {
      setModelDirectoryError("目录选择仅在桌面客户端中可用");
      return;
    }

    setSelectingModelDirectory(true);
    try {
      const result = await desktopApi.voice.selectModelDirectory();
      if (!result.ok) {
        if (result.error.code !== "CANCELLED") setModelDirectoryError(result.error.message);
        return;
      }
      const selectedPath = result.value;
      if (selectedPath === null) return;
      setDraft((current) => ({
        ...current,
        voice: { ...current.voice, modelDirectory: selectedPath },
      }));
    } catch {
      setModelDirectoryError("无法打开目录选择器，请重试");
    } finally {
      setSelectingModelDirectory(false);
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const request: UpdateSettingsRequest = {
      appearance: draft.appearance,
      ai: {
        activeProvider: provider,
        openaiCompatible: {
          baseUrl: draft.ai.openaiCompatible.baseUrl,
          model: draft.ai.openaiCompatible.model,
        },
        anthropic: {
          baseUrl: draft.ai.anthropic.baseUrl,
          model: draft.ai.anthropic.model,
        },
      },
      voice: draft.voice,
      updates: updatePreferences,
      apiKeys: {
        [provider]: apiKey
          ? { action: "replace", value: apiKey }
          : clearApiKey
            ? { action: "clear" }
            : { action: "keep" },
      },
    };
    const didSave = await onSave(request);
    if (didSave) onClose();
  }

  async function checkUpdates() {
    if (!onCheckUpdates || !updatesAvailable) return;
    setCheckingUpdates(true);
    try {
      await onCheckUpdates();
    } finally {
      setCheckingUpdates(false);
    }
  }

  if (!open) return null;

  return (
    <div className="drawer-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && dismiss()}>
      <aside className="settings-panel" role="dialog" aria-modal="true" aria-labelledby="settings-title">
        <form onSubmit={submit}>
          <div className="drawer-header">
            <div>
              <span className="drawer-eyebrow">偏好设置</span>
              <h2 id="settings-title">让写作更像你</h2>
            </div>
            <button className="icon-button" disabled={saving} type="button" onClick={dismiss} aria-label="关闭设置">
              <Icon name="close" />
            </button>
          </div>

          <fieldset className="settings-scroll" disabled={saving}>
            <section className="setting-section">
              <div className="setting-section__heading">
                <h3>阅读与专注</h3>
                <p>这些选项只改变阅读感受，不改变 Markdown 内容。</p>
              </div>

              <label className="setting-label">主题</label>
              <div className="choice-grid choice-grid--theme">
                {themeOptions.map((option) => (
                  <button
                    className={draft.appearance.theme === option.value ? "is-selected" : ""}
                    key={option.value}
                    onClick={() => previewAppearance({ theme: option.value })}
                    type="button"
                  >
                    <Icon name={option.icon} size={16} />
                    {option.label}
                  </button>
                ))}
              </div>

              <label className="setting-label" htmlFor="font-family">正文字体</label>
              <div className="font-grid" id="font-family">
                {fonts.map((font) => (
                  <button
                    className={draft.appearance.fontFamily === font.value ? "is-selected" : ""}
                    key={font.value}
                    onClick={() => previewAppearance({ fontFamily: font.value })}
                    style={{ fontFamily: `"${font.value}", serif` }}
                    type="button"
                  >
                    <strong>{font.name}</strong>
                    <span>{font.note}</span>
                  </button>
                ))}
              </div>

              <div className="range-setting">
                <label htmlFor="font-size">字号 <output>{draft.appearance.fontSize}px</output></label>
                <input
                  id="font-size"
                  max="26"
                  min="15"
                  onChange={(event) => previewAppearance({ fontSize: Number(event.target.value) })}
                  type="range"
                  value={draft.appearance.fontSize}
                />
              </div>

              <label className="setting-label">默认聚焦</label>
              <div className="segmented-control">
                {([
                  ["sentence", "当前句"],
                  ["paragraph", "当前段"],
                  ["off", "关闭"],
                ] as const).map(([value, label]) => (
                  <button
                    className={draft.appearance.focusMode === value ? "is-selected" : ""}
                    key={value}
                    onClick={() => previewAppearance({ focusMode: value })}
                    type="button"
                  >{label}</button>
                ))}
              </div>

              <label className="switch-row">
                <span>
                  <strong>打字机模式</strong>
                  <small>让输入行稳定在视口中的固定高度</small>
                </span>
                <input
                  checked={draft.appearance.typewriterMode}
                  onChange={(event) => previewAppearance({ typewriterMode: event.target.checked })}
                  type="checkbox"
                />
              </label>

              <div className="range-setting">
                <label htmlFor="inactive-opacity">非当前文字亮度 <output>{Math.round(draft.appearance.inactiveOpacity * 100)}%</output></label>
                <input
                  id="inactive-opacity"
                  max="0.55"
                  min="0.2"
                  onChange={(event) => previewAppearance({ inactiveOpacity: Number(event.target.value) })}
                  step="0.01"
                  type="range"
                  value={draft.appearance.inactiveOpacity}
                />
              </div>

              <div className="range-setting">
                <label htmlFor="typewriter-position">打字机位置 <output>{Math.round(draft.appearance.typewriterPosition * 100)}%</output></label>
                <input
                  id="typewriter-position"
                  max="0.58"
                  min="0.35"
                  onChange={(event) => previewAppearance({ typewriterPosition: Number(event.target.value) })}
                  step="0.01"
                  type="range"
                  value={draft.appearance.typewriterPosition}
                />
              </div>
            </section>

            <section className="setting-section">
              <div className="setting-section__heading">
                <h3>应用更新</h3>
                <p>自动检查在后台进行，不会遮挡编辑器或打断保存。</p>
              </div>
              <label className="switch-row">
                <span>
                  <strong>自动检查更新</strong>
                  <small>关闭后仍可随时手动检查</small>
                </span>
                <input
                  checked={updatePreferences.autoCheck}
                  onChange={(event) => setDraft((current) => ({
                    ...current,
                    updates: { autoCheck: event.target.checked },
                  }))}
                  type="checkbox"
                />
              </label>
              <button
                className="button button--quiet"
                disabled={!updatesAvailable || checkingUpdates}
                onClick={() => void checkUpdates()}
                type="button"
              >
                {checkingUpdates ? "正在检查…" : updatesAvailable ? "手动检查更新" : "桌面更新服务不可用"}
              </button>
            </section>

            <section className="setting-section">
              <div className="setting-section__heading">
                <h3>AI 修订</h3>
                <p>模型只在你主动发起修订时收到选中的文字。</p>
              </div>

              <div className="provider-tabs" role="tablist" aria-label="模型服务">
                <button className={provider === "openai-compatible" ? "is-selected" : ""} onClick={() => setProvider("openai-compatible")} type="button">OpenAI-compatible</button>
                <button className={provider === "anthropic" ? "is-selected" : ""} onClick={() => setProvider("anthropic")} type="button">Anthropic</button>
              </div>

              <label className="text-field">
                <span>Base URL</span>
                <input
                  autoCapitalize="none"
                  onChange={(event) => updateProviderConfig("baseUrl", event.target.value)}
                  placeholder={provider === "anthropic" ? "https://api.anthropic.com" : "https://api.openai.com/v1"}
                  spellCheck={false}
                  type="url"
                  value={providerConfig.baseUrl}
                />
              </label>
              <label className="text-field">
                <span>Model</span>
                <input
                  autoCapitalize="none"
                  onChange={(event) => updateProviderConfig("model", event.target.value)}
                  placeholder="输入模型名称"
                  spellCheck={false}
                  value={providerConfig.model}
                />
              </label>
              <label className="text-field">
                <span>API Key <em>{providerConfig.apiKeyConfigured ? "已配置" : "未配置"}</em></span>
                <input
                  autoCapitalize="none"
                  disabled={clearApiKey}
                  onChange={(event) => setApiKey(event.target.value)}
                  placeholder={providerConfig.apiKeyConfigured ? "留空以保留现有密钥" : `输入 ${providerLabel} API Key`}
                  spellCheck={false}
                  type="password"
                  value={apiKey}
                />
                <small>{providerHint}</small>
              </label>
              {providerConfig.apiKeyConfigured && (
                <label className="clear-secret">
                  <input checked={clearApiKey} onChange={(event) => setClearApiKey(event.target.checked)} type="checkbox" />
                  删除已保存的 API Key
                </label>
              )}
            </section>

            <section className="setting-section">
              <div className="setting-section__heading">
                <h3>本地语音</h3>
                <p>{voiceSupported
                  ? `识别在${deviceLabel}上完成，录音不会上传。`
                  : voiceCapabilityKnown
                    ? "当前版本不支持本地语音。"
                    : "正在确认本地语音能力…"}</p>
              </div>
              <div className="text-field">
                <label htmlFor="voice-model-directory">模型目录</label>
                <div className="directory-field">
                  <input
                    id="voice-model-directory"
                    onChange={(event) => {
                      setModelDirectoryError(null);
                      setDraft((current) => ({ ...current, voice: { ...current.voice, modelDirectory: event.target.value } }));
                    }}
                    placeholder="选择或输入 sherpa-onnx 模型目录"
                    spellCheck={false}
                    value={draft.voice.modelDirectory}
                  />
                  <button
                    aria-busy={selectingModelDirectory}
                    className="directory-field__button"
                    disabled={!voiceSupported || selectingModelDirectory || saving}
                    onClick={chooseModelDirectory}
                    type="button"
                  >
                    <Icon name="open" size={15} />
                    {selectingModelDirectory ? "选择中…" : "选择…"}
                  </button>
                </div>
                {modelDirectoryError ? (
                  <small className="text-field__error" role="alert">{modelDirectoryError}</small>
                ) : (
                  <small>推荐 Paraformer 中英双语流式模型</small>
                )}
              </div>
            </section>
          </fieldset>

          <div className="drawer-footer">
            {appInfo && <span aria-label="应用版本">{appInfo.name} {appInfo.version}</span>}
            {error && <p className="form-error" role="alert">{error}</p>}
            <button className="button button--quiet" disabled={saving} type="button" onClick={dismiss}>取消</button>
            <button className="button button--primary" disabled={saving} type="submit">{saving ? "正在保存…" : "保存设置"}</button>
          </div>
        </form>
      </aside>
    </div>
  );
}
