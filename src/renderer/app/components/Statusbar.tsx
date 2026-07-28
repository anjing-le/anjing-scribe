import type { AsrStatus, FocusMode } from "../../../shared/contracts";
import { Icon } from "./Icon";

interface StatusbarProps {
  focusMode: FocusMode;
  typewriterMode: boolean;
  voiceStatus: AsrStatus;
  voicePartial: string;
  voiceDisabled?: boolean;
  characters: number;
  onFocusModeChange(mode: FocusMode): void;
  onToggleTypewriter(): void;
  onToggleVoice(): void;
}

const focusLabels: Array<{ value: FocusMode; label: string; title: string }> = [
  { value: "sentence", label: "句", title: "聚焦当前句" },
  { value: "paragraph", label: "段", title: "聚焦当前段落" },
  { value: "off", label: "关", title: "关闭聚焦" },
];

function VoiceWave() {
  return (
    <span className="voice-wave" aria-hidden="true">
      <i /><i /><i /><i />
    </span>
  );
}

export function Statusbar({
  focusMode,
  typewriterMode,
  voiceStatus,
  voicePartial,
  voiceDisabled,
  characters,
  onFocusModeChange,
  onToggleTypewriter,
  onToggleVoice,
}: StatusbarProps) {
  const listening = voiceStatus.state === "listening" || voiceStatus.state === "ready";
  const starting = voiceStatus.state === "starting";
  const unavailable = voiceStatus.state === "unavailable" || voiceStatus.state === "error";
  const voiceLabel = listening
    ? voicePartial || "正在听 · 可继续键入"
    : starting
      ? "正在准备本地语音…"
      : unavailable
        ? voiceStatus.message || "语音暂不可用"
        : "本地语音";

  return (
    <footer className="statusbar">
      <div className="statusbar__left">
        <div className="focus-switch" role="group" aria-label="聚焦范围">
          <span className="focus-switch__label">聚焦</span>
          {focusLabels.map((item) => (
            <button
              aria-pressed={focusMode === item.value}
              className={focusMode === item.value ? "is-active" : ""}
              key={item.value}
              onClick={() => onFocusModeChange(item.value)}
              title={item.title}
              type="button"
            >
              {item.label}
            </button>
          ))}
        </div>
        <button
          aria-pressed={typewriterMode}
          className={`quiet-toggle${typewriterMode ? " is-active" : ""}`}
          onClick={onToggleTypewriter}
          title="让当前行稳定在视口约 45% 的位置"
          type="button"
        >
          <Icon name="typewriter" size={15} />
          <span>打字机</span>
        </button>
      </div>

      <button
        className={`voice-control${listening ? " is-listening" : ""}${unavailable ? " is-unavailable" : ""}`}
        disabled={starting || voiceDisabled}
        onClick={onToggleVoice}
        title={unavailable ? voiceStatus.message : listening ? "停止语音输入" : "开始完全本地的语音输入"}
        type="button"
      >
        <span className="voice-control__icon">
          {listening ? <Icon name="stop" size={13} /> : <Icon name="microphone" size={16} />}
        </span>
        <span className="voice-control__label">{voiceLabel}</span>
        {listening && <VoiceWave />}
      </button>

      <div className="statusbar__count" aria-label={`${characters} 字`}>{characters.toLocaleString("zh-CN")} 字</div>
    </footer>
  );
}
