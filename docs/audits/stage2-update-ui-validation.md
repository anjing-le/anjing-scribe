# 阶段 2：更新 UI 验证

验证日期：2026-08-05

基线：`13d50b1 feat: establish platform and version capabilities`

## 体验与安全边界

- `useUpdates` 在 desktop update API 存在时先订阅事件再读取快照，避免订阅窗口丢失状态；无 API 时静默降级，不显示错误也不影响写作。
- active `operationId` 与 retired operation 集合共同防止旧 terminal 或旧 starting 事件重新覆盖新操作。
- 更新提示使用非模态 fixed notice，不接管编辑器焦点，不参与保存/恢复状态，也不阻塞稿件操作。
- `available` 展示版本、发布日期、当前架构资产名与大小、更新说明，以及未签名和手动安装边界。
- Release notes 通过 React 文本节点和 `white-space: pre-wrap` 展示；不使用 `dangerouslySetInnerHTML`，HTML payload 不会创建 DOM 元素。
- `download: unavailable` 时“下载更新（下一阶段）”明确禁用；用户仍可打开受 main 验证的 Release 页面。只有 capability 明确为 available 才显示可用“下载更新”。
- 用户可选择稍后、忽略精确版本、打开 Release 页面或手动检查；renderer 始终只传当前 Release version。
- 设置页提供自动检查开关，持久化到 `settings.updates.autoCheck`；关闭后仍保留手动检查入口。启动自动检查调度仍完全由 main 负责。
- `up-to-date`、`ignored` 和结构化错误均为小型非模态提示；错误重试不会遮挡编辑器或保存流程。

## 测试覆盖

- available：安全 notes、版本/日期/资产大小、未签名边界、Stage 2 禁用下载、Release 页面动作。
- up-to-date / error：非模态反馈与重试入口。
- ignore / defer：只传精确版本并接受 main 返回状态。
- stale event：新 operation 开始后，旧 operation 的 terminal 与 starting 事件均被忽略。
- autoCheck：设置开关保存 `false` 且手动检查可调用。
- no API：hook 返回 unavailable 能力，不抛错、不产生状态。

## 验证结果

```text
npm run typecheck
PASS

npm test -- src/renderer/app/hooks/useUpdates.test.tsx src/renderer/app/components/UpdateNotice.test.tsx src/renderer/app/components/SettingsPanel.test.tsx src/renderer/app/App.persistence.test.tsx
PASS — 4 files, 17 tests
```

```text
npm run check
PASS — sherpa-onnx-node darwin/arm64
PASS — TypeScript node + web
PASS — 23 test files, 126 tests
PASS — main, preload, renderer production build
```

## 风险结论

- P0：0。
- 本 UI 新增 P1：0。
- Stage 2 不实现下载、校验或安装；禁用按钮与文案明确表达该边界。
- 更新状态是临时 UI 状态，不写入稿件、不改变正文撤销栈。
