# 阶段 3：下载与手动安装 UI 验证

验证日期：2026-08-05

基线：`06ae66e feat: add secure release update checks`

## 体验边界

- `downloading` 展示版本、百分比、已下载/总大小和原生 progress；收到首个进度事件后解除启动锁，用户可以取消长时间下载。
- 取消请求只携带当前 `operationId`。下载 Promise 延迟返回时仍按事件驱动 UI，不会让整个下载期保持按钮锁定。
- `verifying` 明确说明正在核对 size 与 SHA-256，且不渲染任何打开或安装按钮。
- `ready-to-install` 将“打开安装包”与“查看 Release 页面”设为两个不同动作；Release 页面不等同于安装。
- 手动安装说明仅包含：确认安装包窗口、保存稿件并退出旧版、拖入 Applications（应用程序）替换、前往“系统设置 → 隐私与安全性 → 仍要打开”。不提供 `xattr`、终端命令或静默覆盖。
- `openDownloaded` 失败会在卡片内显示 main 返回错误；不会关闭卡片或影响写作。
- download error 使用下载重试；check error 使用重新检查。两者都保持非模态。
- operation retirement 继续覆盖 transfer 状态：旧下载的 progress、verifying 或 ready 不能覆盖新下载。
- 无 update API 时保持静默降级。

## 测试覆盖

- 进度百分比、字节格式、progress value 与取消动作。
- verifying 无操作按钮。
- ready 的安全手动安装文案、打开安装包、独立 Release 动作、可见打开失败。
- error 重试。
- 下载取消只传 operationId。
- 旧下载 ready 不能覆盖新下载，新下载 ready 可以完成。
- 无 API 与既有 check/available 回归继续通过。

## 验证结果

```text
npm test -- src/renderer/app/hooks/useUpdates.test.tsx src/renderer/app/components/UpdateNotice.test.tsx src/renderer/app/App.persistence.test.tsx
PASS — 3 files, 17 tests
```

```text
npm run typecheck
PASS

npm run check
PASS — sherpa-onnx-node darwin/arm64
PASS — TypeScript node + web
PASS — 24 test files, 164 tests
PASS — main, preload, renderer production build
```

## 风险结论

- P0：0。
- UI 自身新增 P1：0。
- 全量检查时未发现阻塞性问题。
