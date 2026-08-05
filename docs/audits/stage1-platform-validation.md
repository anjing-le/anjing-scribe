# 阶段 1：平台能力与运行时版本验证

验证日期：2026-08-05

基线：`c1235ac docs: establish project baseline and update boundaries`

## 实现边界

- 新增 `PlatformCapabilities` 与 `RuntimeAppInfo` 共享契约。
- 新增只读 `app:get-info` IPC；main 以 `app.getName()`、`app.getVersion()`、`process.platform`、`process.arch` 创建运行时信息。版本不在 renderer 或平台模块重复定义，`package.json` 仍是构建版本唯一来源。
- macOS 能力保持为：`⌘` 主快捷键、traffic lights、macOS Keychain、本地语音可用、麦克风权限可请求、仅手动安装更新。
- Windows 仅预留能力描述：`Ctrl`、native window controls、系统安全存储、手动安装；本阶段不宣称本地语音可用，也未实现 Windows 产品功能。
- renderer 的快捷键、凭据存储说明、设备说明与语音可用性改由能力契约驱动；浏览器预览 fallback 改为平台中性文案。
- `useVoiceInput` 从 deprecated `asr` / `microphone` alias 迁移到 canonical `voice` API；兼容接口本阶段仍保留，避免超出任务范围。
- 语音能力采用 fail-closed：能力未知或明确不支持时，不查询 ASR、不请求麦克风且不能启动；能力从支持变为不支持时，会停止已公告/活动 session、释放音频轨道并清除编辑器语音预览。
- 设置页在能力未知时禁用模型目录选择并显示确认状态；明确不支持时显示“当前版本不支持本地语音”，继续禁用原生选择动作。

## 自动验证

相关测试：

```text
npm run typecheck
PASS

npm test -- src/main/platform.test.ts src/renderer/app/hooks/useVoiceInput.test.tsx src/renderer/app/components/SettingsPanel.test.tsx src/renderer/app/App.persistence.test.tsx
PASS — 4 files, 19 tests
```

覆盖证据：

- macOS runtime info 精确映射平台、架构、快捷键、窗口、凭据、语音和手动更新能力。
- Windows 能力保持保守，不把未验证 ASR 标为可用。
- 未知平台/架构显式降级为 `unknown`。
- renderer 在 runtime capability 为 `control` 时使用 `Ctrl+S`，不再硬编码只接受 `metaKey`。
- 现有语音错误释放、快速停止与加载中取消回归通过。
- capability pending→false 全程不查询状态、不请求权限、不启动 ASR。
- 已发出的 `voice.start` 在 capability true→false 后若延迟返回 session，会立即 stop 该 session，且不会创建采集或 ghost text。
- active→false 会停止 session、停止媒体轨道、关闭 AudioContext、取消 ghost text 并进入 unavailable。
- 设置页不支持态有明确文案且模型选择按钮禁用。

完整检查：

```text
npm run check
PASS — sherpa-onnx-node darwin/arm64
PASS — TypeScript node + web
PASS — 18 test files, 84 tests
PASS — main, preload, renderer production build
```

## 风险结论

- P0：0。
- 本变更引入的 P1：0；独立审计提出的语音 fail-open P1 已关闭。
- 已知剩余 P1：Windows 原子文件替换与真机验证、Windows 窗口/权限/ASR 实现、完整 OTA 领域，均不在本阶段允许范围。
- P2：renderer 为兼容现有局部测试 mock，对 `api.app.getInfo` 使用存在性保护；真实 preload 始终提供该契约。deprecated aliases 尚未删除，但 renderer 语音已无真实调用。
