import { useMemo } from "react";

import type { RevisionIntent } from "../../../shared/contracts";
import type { AiRevisionState, LocalSuggestion } from "../revision";
import { buildRevisionDiff } from "../revisionDiff";
import { Icon } from "./Icon";

interface RevisionPanelProps {
  open: boolean;
  suggestions: LocalSuggestion[];
  ignoredSuggestionIds: Set<string>;
  aiRevision: AiRevisionState;
  providerReady: boolean;
  onClose(): void;
  onApplySuggestion(suggestion: LocalSuggestion): void;
  onIgnoreSuggestion(id: string): void;
  onStartRevision(intent: RevisionIntent): void;
  onCancelRevision(): void;
  onApplyRevision(): void;
  onOpenSettings(): void;
}

const intents: Array<{ value: RevisionIntent; label: string }> = [
  { value: "proofread", label: "校对" },
  { value: "spoken-to-written", label: "口语转书面" },
  { value: "concise", label: "更简洁" },
  { value: "clarify", label: "更清楚" },
];

function ReadyRevisionDiff({ source, result }: { source: string; result: string }) {
  const diff = useMemo(() => buildRevisionDiff(source, result), [source, result]);

  if (diff.mode === "comparison") {
    return (
      <div className="ai-revision__comparison" aria-label="修订前后对照">
        <p className="ai-revision__comparison-note">内容较长，已切换为原文与建议版本对照。</p>
        <section>
          <span>原文</span>
          <div>{diff.source || "（空）"}</div>
        </section>
        <section>
          <span>建议</span>
          <div>{diff.result || "（空）"}</div>
        </section>
      </div>
    );
  }

  return (
    <div className="ai-revision__diff" aria-label="修订差异">
      <div className="ai-revision__legend" aria-hidden="true">
        <span className="is-delete">删除</span>
        <span className="is-insert">新增</span>
      </div>
      <div className="ai-revision__diff-content">
        {diff.parts.map((part, index) => {
          if (part.type === "delete") return <del key={index}>{part.text}</del>;
          if (part.type === "insert") return <ins key={index}>{part.text}</ins>;
          return <span key={index}>{part.text}</span>;
        })}
      </div>
    </div>
  );
}

export function RevisionPanel({
  open,
  suggestions,
  ignoredSuggestionIds,
  aiRevision,
  providerReady,
  onClose,
  onApplySuggestion,
  onIgnoreSuggestion,
  onStartRevision,
  onCancelRevision,
  onApplyRevision,
  onOpenSettings,
}: RevisionPanelProps) {
  const visibleSuggestions = suggestions.filter((item) => !ignoredSuggestionIds.has(item.id));
  if (!open) return null;

  return (
    <aside className="revision-panel" aria-label="修订建议">
      <div className="revision-panel__header">
        <div>
          <span className="drawer-eyebrow">编辑，而非代写</span>
          <h2>修订建议</h2>
        </div>
        <button className="icon-button" type="button" onClick={onClose} aria-label="收起修订建议">
          <Icon name="close" />
        </button>
      </div>

      <div className="revision-panel__scroll">
        <section className="revision-section">
          <div className="revision-section__title">
            <h3>本地检查</h3>
            <span>{visibleSuggestions.length || "清爽"}</span>
          </div>
          {visibleSuggestions.length === 0 ? (
            <div className="revision-empty">
              <span className="revision-empty__check"><Icon name="check" size={15} /></span>
              <div><strong>暂时没有明显问题</strong><p>本地规则会留意口头语与重复表达。</p></div>
            </div>
          ) : (
            <div className="suggestion-list">
              {visibleSuggestions.map((suggestion) => (
                <article className="suggestion-card" key={suggestion.id}>
                  <span className="suggestion-card__kind">{suggestion.label}</span>
                  <div className="suggestion-diff">
                    <del>{suggestion.original}</del>
                    <Icon name="chevron-right" size={13} />
                    <ins>{suggestion.replacement || "删除"}</ins>
                  </div>
                  <p>{suggestion.explanation}</p>
                  <div className="suggestion-card__actions">
                    <button type="button" onClick={() => onApplySuggestion(suggestion)}>接受</button>
                    <button type="button" onClick={() => onIgnoreSuggestion(suggestion.id)}>忽略</button>
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>

        <section className="revision-section revision-section--ai">
          <div className="revision-section__title">
            <h3><Icon name="sparkles" size={15} /> 模型修订</h3>
            <span>可选</span>
          </div>
          {!providerReady ? (
            <div className="provider-callout">
              <p>配置自己的模型后，可以只把选中段落交给它检查。</p>
              <button type="button" onClick={onOpenSettings}>配置模型</button>
            </div>
          ) : aiRevision.status === "idle" ? (
            <>
              <p className="revision-help">先选中文字；未选择时会检查光标所在段落。原文不会被自动覆盖。</p>
              <div className="revision-intents">
                {intents.map((intent) => (
                  <button key={intent.value} type="button" onClick={() => onStartRevision(intent.value)}>{intent.label}</button>
                ))}
              </div>
            </>
          ) : (
            <article className={`ai-revision ai-revision--${aiRevision.status}`}>
              <div className="ai-revision__label">
                <span>{aiRevision.status === "streaming" ? "正在修订" : aiRevision.status === "error" ? "修订未完成" : "修改对照"}</span>
                {aiRevision.status === "streaming" && <span className="thinking-dots"><i/><i/><i/></span>}
              </div>
              {aiRevision.status === "error" ? (
                <p className="ai-revision__error">{aiRevision.message}</p>
              ) : aiRevision.status === "ready" ? (
                <ReadyRevisionDiff source={aiRevision.source} result={aiRevision.result} />
              ) : (
                <div className="ai-revision__text">{aiRevision.result || "正在阅读选中的文字…"}</div>
              )}
              <div className="ai-revision__actions">
                {aiRevision.status === "streaming" ? (
                  <button type="button" onClick={onCancelRevision}>停止</button>
                ) : (
                  <>
                    {aiRevision.status === "ready" && <button className="is-primary" type="button" onClick={onApplyRevision}>接受建议</button>}
                    <button type="button" onClick={onCancelRevision}>{aiRevision.status === "error" ? "返回" : "保留原文"}</button>
                  </>
                )}
              </div>
            </article>
          )}
        </section>
      </div>
    </aside>
  );
}
