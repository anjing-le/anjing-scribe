import { useEffect, useRef } from "react";

interface LeaveDocumentDialogProps {
  busy: boolean;
  closing: boolean;
  onCancel(): void;
  onDiscard(): void;
  onSave(): void;
}

interface FileConflictDialogProps {
  busy: boolean;
  message: string;
  path: string;
  onCancel(): void;
  onOverwrite(): void;
  onReload(): void;
  onSaveAs(): void;
}

export function LeaveDocumentDialog({
  busy,
  closing,
  onCancel,
  onDiscard,
  onSave,
}: LeaveDocumentDialogProps) {
  const saveButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!busy) saveButton.current?.focus();
  }, [busy]);

  return (
    <div className="document-dialog-backdrop" role="presentation">
      <section
        aria-describedby="leave-document-description"
        aria-labelledby="leave-document-title"
        aria-modal="true"
        className="document-dialog"
        role="alertdialog"
      >
        <p className="document-dialog__eyebrow">未保存的稿件</p>
        <h2 id="leave-document-title">{closing ? "保存更改后关闭？" : "保存更改后继续？"}</h2>
        <p id="leave-document-description">
          保存会把当前内容写入 Markdown 文件；不保存会清除这份稿件的恢复记录。
        </p>
        {busy && <p className="document-dialog__status" role="status">正在确保恢复稿安全落盘…</p>}
        <div className="document-dialog__actions">
          <button className="button button--quiet" disabled={busy} onClick={onCancel} type="button">取消</button>
          <button className="button button--danger" disabled={busy} onClick={onDiscard} type="button">不保存</button>
          <button className="button button--primary" disabled={busy} onClick={onSave} ref={saveButton} type="button">保存</button>
        </div>
      </section>
    </div>
  );
}

export function FileConflictDialog({
  busy,
  message,
  path,
  onCancel,
  onOverwrite,
  onReload,
  onSaveAs,
}: FileConflictDialogProps) {
  const saveAsButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!busy) saveAsButton.current?.focus();
  }, [busy]);

  return (
    <div className="document-dialog-backdrop" role="presentation">
      <section
        aria-describedby="file-conflict-description"
        aria-labelledby="file-conflict-title"
        aria-modal="true"
        className="document-dialog document-dialog--wide"
        role="alertdialog"
      >
        <p className="document-dialog__eyebrow">检测到外部修改</p>
        <h2 id="file-conflict-title">磁盘上的文件已经变化</h2>
        <p id="file-conflict-description">{message}</p>
        <p className="document-dialog__path" title={path}>{path}</p>
        <p className="document-dialog__hint">重新载入会放弃本地未保存内容；覆盖会替换磁盘上的新版本。</p>
        <div className="document-dialog__actions document-dialog__actions--wrap">
          <button className="button button--quiet" disabled={busy} onClick={onCancel} type="button">取消</button>
          <button className="button button--quiet" disabled={busy} onClick={onReload} type="button">重新载入磁盘版本</button>
          <button className="button button--quiet" disabled={busy} onClick={onOverwrite} type="button">仍然覆盖</button>
          <button className="button button--primary" disabled={busy} onClick={onSaveAs} ref={saveAsButton} type="button">另存为…</button>
        </div>
      </section>
    </div>
  );
}
