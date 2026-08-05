import type { RecentFile } from "../../../shared/contracts";
import { formatRelativeTime } from "../defaults";
import { Icon } from "./Icon";

interface SidebarProps {
  collapsed: boolean;
  currentPath: string | null;
  recentFiles: RecentFile[];
  onCollapse(): void;
  onCreate(): void;
  onOpen(): void;
  onOpenRecent(path: string): void;
}

export function Sidebar({
  collapsed,
  currentPath,
  recentFiles,
  onCollapse,
  onCreate,
  onOpen,
  onOpenRecent,
}: SidebarProps) {
  return (
    <aside className={`sidebar${collapsed ? " is-collapsed" : ""}`} aria-label="稿件导航">
      <div className="sidebar__drag-region" />
      <div className="sidebar__header">
        {!collapsed && (
          <div className="wordmark" aria-label="静写">
            <span className="wordmark__mark">静</span>
            <span className="wordmark__text">静写</span>
          </div>
        )}
        <button className="icon-button" type="button" onClick={onCollapse} aria-label={collapsed ? "展开侧栏" : "收起侧栏"} title={collapsed ? "展开侧栏" : "收起侧栏"}>
          <Icon name="sidebar" />
        </button>
      </div>

      {collapsed ? (
        <div className="sidebar__compact-actions">
          <button className="icon-button" type="button" onClick={onCreate} aria-label="新建稿件" title="新建稿件">
            <Icon name="new" />
          </button>
          <button className="icon-button" type="button" onClick={onOpen} aria-label="打开稿件" title="打开稿件">
            <Icon name="open" />
          </button>
        </div>
      ) : (
        <>
          <div className="sidebar__actions">
            <button className="sidebar-action sidebar-action--primary" type="button" onClick={onCreate}>
              <Icon name="new" size={16} />
              <span>新建稿件</span>
              <kbd>⌘N</kbd>
            </button>
            <button className="sidebar-action" type="button" onClick={onOpen}>
              <Icon name="open" size={16} />
              <span>打开 Markdown</span>
              <kbd>⌘O</kbd>
            </button>
          </div>

          <div className="sidebar__section">
            <div className="sidebar__section-title">最近稿件</div>
            <div className="recent-list">
              {recentFiles.length === 0 ? (
                <div className="recent-list__empty">
                  <Icon name="document" size={20} />
                  <span>写下第一篇文字吧</span>
                </div>
              ) : (
                recentFiles.map((file) => {
                  const active = file.path === currentPath;
                  return (
                    <button
                      className={`recent-file${active ? " is-active" : ""}`}
                      disabled={file.missing}
                      key={file.path}
                      onClick={() => onOpenRecent(file.path)}
                      title={file.missing ? "文件已移动或删除" : file.path}
                      type="button"
                    >
                      <span className="recent-file__icon"><Icon name="document" size={16} /></span>
                      <span className="recent-file__copy">
                        <span className="recent-file__title">{file.title}</span>
                        <span className="recent-file__meta">
                          {file.missing ? "文件已不在原位置" : formatRelativeTime(file.openedAt)}
                        </span>
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </>
      )}
    </aside>
  );
}
