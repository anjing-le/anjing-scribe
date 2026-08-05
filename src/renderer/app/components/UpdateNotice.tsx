import type { UpdateStatus } from "../../../shared/contracts";

interface UpdateNoticeProps {
  status: UpdateStatus | null;
  busy: boolean;
  onCheck(): void;
  onDefer(): void;
  onDownload(): void;
  onIgnore(): void;
  onOpenReleasePage(): void;
}

export function UpdateNotice({
  status,
  busy,
  onCheck,
  onDefer,
  onDownload,
  onIgnore,
  onOpenReleasePage,
}: UpdateNoticeProps) {
  if (!status || status.state === "idle") return null;
  if (status.state === "checking") {
    return <aside className="update-notice update-notice--compact" aria-live="polite">正在安静地检查更新…</aside>;
  }
  if (status.state === "up-to-date") {
    return (
      <aside className="update-notice update-notice--compact" aria-live="polite">
        <span>已是最新版本</span>
        <button disabled={busy} onClick={onCheck} type="button">再检查一次</button>
      </aside>
    );
  }
  if (status.state === "error") {
    return (
      <aside className="update-notice update-notice--compact" aria-live="polite">
        <span>检查更新失败：{status.error.message}</span>
        <button disabled={busy} onClick={onCheck} type="button">重试</button>
      </aside>
    );
  }
  if (status.state === "ignored") {
    return <aside className="update-notice update-notice--compact" aria-live="polite">已忽略 v{status.ignoredVersion}</aside>;
  }
  if (status.state !== "available") return null;

  const { release, capabilities } = status;
  const canDownload = capabilities.download === "available";
  return (
    <aside className="update-notice" aria-labelledby="update-notice-title">
      <div className="update-notice__heading">
        <div>
          <span className="drawer-eyebrow">发现新版本</span>
          <h2 id="update-notice-title">静写 v{release.version}</h2>
        </div>
        <time dateTime={release.publishedAt}>{formatDate(release.publishedAt)}</time>
      </div>
      <div className="update-notice__notes" aria-label="更新要点">{release.notes || "本次发布暂无更新说明。"}</div>
      <p className="update-notice__asset">
        {release.asset.name} · {formatBytes(release.asset.sizeBytes)}
      </p>
      <p className="update-notice__boundary">
        当前版本未签名，更新需要由你确认并手动安装；检查失败不会影响写作与保存。
      </p>
      <div className="update-notice__actions">
        <button className="button button--quiet" disabled={busy} onClick={onDefer} type="button">稍后</button>
        <button className="button button--quiet" disabled={busy} onClick={onIgnore} type="button">忽略此版本</button>
        <button className="button button--quiet" disabled={busy} onClick={onOpenReleasePage} type="button">打开 Release 页面</button>
        <button className="button button--primary" disabled={busy || !canDownload} onClick={onDownload} type="button">
          {canDownload ? "下载更新" : "下载更新（下一阶段）"}
        </button>
      </div>
    </aside>
  );
}

function formatDate(value: string): string {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "发布日期未知";
  return new Intl.DateTimeFormat("zh-CN", { year: "numeric", month: "short", day: "numeric" }).format(date);
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "大小未知";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
