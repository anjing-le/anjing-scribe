import type { UpdateStatus } from "../../../shared/contracts";

interface UpdateNoticeProps {
  status: UpdateStatus | null;
  busy: boolean;
  actionError: string | null;
  onCancelDownload(): void;
  onCheck(): void;
  onDefer(): void;
  onDownload(): void;
  onIgnore(): void;
  onOpenDownloaded(): void;
  onOpenReleasePage(): void;
  onRetry(): void;
}

export function UpdateNotice({
  status,
  busy,
  actionError,
  onCancelDownload,
  onCheck,
  onDefer,
  onDownload,
  onIgnore,
  onOpenDownloaded,
  onOpenReleasePage,
  onRetry,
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
        <span>{status.source === "download" ? "下载更新失败" : "检查更新失败"}：{status.error.message}</span>
        <button disabled={busy} onClick={onRetry} type="button">重试</button>
      </aside>
    );
  }
  if (status.state === "ignored") {
    return <aside className="update-notice update-notice--compact" aria-live="polite">已忽略 v{status.ignoredVersion}</aside>;
  }
  if (status.state === "downloading") {
    const total = status.totalBytes > 0 ? status.totalBytes : status.release.asset.sizeBytes;
    const received = Math.min(Math.max(status.receivedBytes, 0), total);
    const percent = total > 0 ? Math.min(100, Math.round((received / total) * 100)) : 0;
    return (
      <aside className="update-notice" aria-labelledby="update-notice-title">
        <ReleaseHeading release={status.release} eyebrow="正在下载" />
        <div className="update-progress">
          <div className="update-progress__labels"><span>{percent}%</span><span>{formatBytes(received)} / {formatBytes(total)}</span></div>
          <progress aria-label="更新下载进度" max={total || 1} value={received} />
        </div>
        {actionError && <p className="update-notice__error" role="alert">{actionError}</p>}
        <div className="update-notice__actions">
          <button className="button button--quiet" disabled={busy} onClick={onCancelDownload} type="button">取消下载</button>
        </div>
      </aside>
    );
  }
  if (status.state === "verifying") {
    return (
      <aside className="update-notice" aria-labelledby="update-notice-title" aria-live="polite">
        <ReleaseHeading release={status.release} eyebrow="正在校验" />
        <p className="update-notice__boundary">正在核对文件大小与 SHA-256 完整性。完成前不能打开或安装。</p>
      </aside>
    );
  }
  if (status.state === "ready-to-install") {
    return (
      <aside className="update-notice" aria-labelledby="update-notice-title">
        <ReleaseHeading release={status.release} eyebrow="安装包已校验" />
        <div className="update-notice__instructions">
          <p>这个安装包未签名、未公证，需要你手动完成安装：</p>
          <ol>
            <li>点击“打开安装包”，确认安装包窗口已经出现。</li>
            <li>保存稿件并退出当前旧版静写。</li>
            <li>将静写拖入 Applications（应用程序）并确认替换。</li>
            <li>若 macOS 阻止首次打开，请前往“系统设置 → 隐私与安全性”，选择“仍要打开”。</li>
          </ol>
        </div>
        {actionError && <p className="update-notice__error" role="alert">{actionError}</p>}
        <div className="update-notice__actions">
          <button className="button button--quiet" disabled={busy} onClick={onOpenReleasePage} type="button">查看 Release 页面</button>
          <button className="button button--primary" disabled={busy} onClick={onOpenDownloaded} type="button">打开安装包</button>
        </div>
      </aside>
    );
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
        待下载的安装包未签名、未公证，更新需要由你确认并手动安装；检查失败不会影响写作与保存。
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

function ReleaseHeading({ release, eyebrow }: {
  release: Extract<UpdateStatus, { state: "available" }>["release"];
  eyebrow: string;
}) {
  return (
    <div className="update-notice__heading">
      <div>
        <span className="drawer-eyebrow">{eyebrow}</span>
        <h2 id="update-notice-title">静写 v{release.version}</h2>
      </div>
      <time dateTime={release.publishedAt}>{formatDate(release.publishedAt)}</time>
    </div>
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
