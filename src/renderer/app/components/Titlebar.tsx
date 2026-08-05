import { Icon } from "./Icon";

export type SaveState = "saved" | "dirty" | "saving" | "error" | "recovered";

interface TitlebarProps {
  title: string;
  saveState: SaveState;
  revisionOpen: boolean;
  onToggleRevision(): void;
  onOpenSettings(): void;
  onToggleFullscreen(): void;
}

const saveStateLabel: Record<SaveState, string> = {
  saved: "已保存",
  dirty: "尚未保存",
  saving: "正在保存…",
  error: "保存失败",
  recovered: "已从恢复稿打开",
};

export function Titlebar({
  title,
  saveState,
  revisionOpen,
  onToggleRevision,
  onOpenSettings,
  onToggleFullscreen,
}: TitlebarProps) {
  return (
    <header className="titlebar">
      <div className="titlebar__document" aria-live="polite">
        <strong>{title}</strong>
        <span className={`save-state save-state--${saveState}`}>{saveStateLabel[saveState]}</span>
      </div>
      <div className="titlebar__actions">
        <button
          className={`icon-button${revisionOpen ? " is-active" : ""}`}
          type="button"
          onClick={onToggleRevision}
          aria-label={revisionOpen ? "收起修订建议" : "打开修订建议"}
          title="修订建议"
        >
          <Icon name="sparkles" />
        </button>
        <button className="icon-button" type="button" onClick={onOpenSettings} aria-label="打开设置" title="设置 (⌘,)" >
          <Icon name="settings" />
        </button>
        <button className="icon-button" type="button" onClick={onToggleFullscreen} aria-label="切换全屏" title="全屏">
          <Icon name="fullscreen" />
        </button>
      </div>
    </header>
  );
}
