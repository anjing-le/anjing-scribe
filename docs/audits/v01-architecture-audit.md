# v0.1 架构与历史技术债审计

审计日期：2026-08-05

审计基线：`12974f3 feat: add desktop scribe app implementation`（当前功能分支由 `origin/agent/build-v0-1` 建立）
范围：模块边界、平台耦合、deprecated 兼容层、文件/恢复/IPC 安全与未来 Windows 接入风险。本文是只读审计结论，不代表运行、打包或双架构验证结果。

## 结论摘要

- 未发现必须立即停止所有开发的 P0。
- 现有三进程边界清楚：renderer 负责写作交互，preload 只暴露窄 API，main 持有文件、设置、AI、ASR 和系统权限；共享契约集中在 `src/shared`。这是可继续演进的可信起点。
- Windows 接入前的主要阻塞不是编辑器，而是文件替换语义、窗口/快捷键/文案、权限与原生 ASR 的平台能力尚未形成显式适配层。
- GitHub Releases 更新机制当前完全缺席；应作为独立领域服务加入，而不是直接耦合到 React 弹窗或 `electron-builder`。
- 文件冲突检测、恢复稿写入顺序与 IPC 发送者校验设计总体审慎；但恢复 UI 只采用最新一份快照，使其余合法恢复稿不可发现，是当前最高的数据可用性风险。
- 历史只有产品文档提交和一个约 1.9 万行实现提交，无法从提交历史还原 deprecated 层或局部设计的演变原因。

## 已确认的边界与正向设计

### A-01 — 主进程持有特权能力

- 优先级：P2（保持项）
- 分类：Intentional Design
- 证据：`src/main/index.ts` 组装 `FileService`、`SettingsStore`、`AiService`、`AsrService`；`src/preload/index.ts` 通过 `contextBridge` 暴露 `ScribeDesktopApi`；`src/renderer/app/App.tsx` 只调用桥接 API。
- 判断：领域服务虽仍依赖部分 Electron 类型，但 renderer 没有 Node 能力，后续 OTA 也应遵循同一方向：网络/下载/校验/打开产物在 main，renderer 只消费状态和发出用户意图。
- 退出条件：无；新增能力继续通过 shared contract + preload + main service 接入。

### A-02 — IPC 信任边界合理

- 优先级：P2（保持项）
- 分类：Intentional Design
- 证据：`src/main/window.ts:50-60` 开启 context isolation、sandbox、web security 并关闭 Node/webview；`src/main/ipc.ts:35-46,149-162` 对所有 invoke 校验窗口实例、主 frame 与可信 URL；`src/main/window.ts:80-102` 禁止新窗口/非可信导航，并只允许可信页面请求音频权限。
- 风险：开发模式按 origin 信任 Vite 页面（`src/main/window.ts:28-33`），因此开发服务器本身属于受信任计算基；这是开发期约束，不应扩展到生产 URL。异步事件监听参数由 preload 直接传给 renderer，当前全部来自 main，未来 OTA 事件仍需在 main 构造受控对象。
- 退出条件：生产环境继续只允许精确本地入口；新增外链必须用系统浏览器打开，不得导航持有 preload 的窗口；新增 IPC 必须复用统一 sender 校验与运行时验证。

### A-03 — 文件冲突与恢复并发有明确语义

- 优先级：P2（保持项）
- 分类：Intentional Design
- 证据：`src/main/file-service.ts:97-151` 以 size + SHA-256 比较磁盘内容并要求显式覆盖；`:165-193,222-243` 用 recovery epoch 与按文档队列避免陈旧写入复活；`src/main/atomic-file.ts:6-39` 使用同目录临时文件、fsync、rename 和尽力目录同步。
- 风险：正文与恢复稿均设 32 MB 上限；恢复稿以明文存入 Electron userData，这是本地优先产品的可解释取舍，但应在隐私文档中明确。
- 退出条件：跨平台实现仍须通过冲突、并发保存、强退恢复、磁盘满和权限失败测试；正文写入成功后，最近文件和恢复清理仍保持 best-effort，不能反向报告保存失败。

## 问题登记

### F-01 — Windows 上“原子覆盖既有文件”尚未被证明

- 优先级：P1
- 分类：External Constraint
- 证据：`src/main/atomic-file.ts:17-31` 直接将同目录临时文件 `rename` 到目标；`src/main/file-service.ts:141` 对正文、设置、最近文件和恢复稿统一依赖该实现。当前测试与文档只面向 macOS。
- 风险：跨平台文件替换、占用文件、杀毒软件扫描和目录 fsync 的行为不同。若 Windows 上替换失败，普通自动保存、恢复稿、设置与 OTA 元数据都会一起受影响；若以“先删目标”修补，又会破坏断电安全。
- 退出条件：定义 `AtomicFileWriter` 平台契约；在真实 Windows/NTFS 上覆盖既有文件、文件被占用、崩溃点、权限错误测试通过；任何替代算法不得出现目标与临时文件同时丢失的窗口。

### F-02 — 平台能力没有形成可替换适配层

- 优先级：P1
- 分类：Technical Debt
- 证据：`src/main/window.ts:39-62` 直接硬编码 `hiddenInset` 与 traffic lights；`src/main/microphone-service.ts` 直接分支 `darwin/win32`，但请求权限只实现 macOS；`src/main/index.ts:58-60` 内联生命周期差异；renderer 多处显示“仅在 macOS 客户端可用”，并以 `metaKey` 处理快捷键（`src/renderer/app/App.tsx`）。`electron-builder.yml` 只有 `mac`。
- 风险：平台判断散落后，Windows 版本容易以条件分支复制业务逻辑；UI、权限、窗口关闭和快捷键会出现行为不一致。Electron `safeStorage` 本身可跨平台，但 `SettingsPanel` 将它表述为 macOS Keychain，也泄漏了实现假设。
- 退出条件：建立最小 `PlatformCapabilities`（平台/架构、窗口外观、快捷键标签、权限、凭据存储说明、安装更新能力）；业务与 renderer 只依赖能力，不依赖字符串 `macOS`；macOS 行为回归测试通过后再接 Windows 实现。

### F-03 — 更新/发行领域当前不存在

- 优先级：P1
- 分类：Technical Debt
- 证据：`src/shared/contracts.ts`、`src/shared/ipc.ts`、`src/main/index.ts` 均无版本、检查更新、Release、下载或校验契约；`electron-builder.yml` 的 `publish: null`；`package.json` 只有 macOS 本地打包命令。
- 风险：若直接在组件内请求 GitHub API，会把网络、版本比较、架构选择和状态持久化耦合到 UI，并扩大 renderer 网络权限；未签名场景还可能被误实现成不安全的原地覆盖。
- 退出条件：新增独立 `UpdateService` 及纯领域状态机；版本唯一来源明确；main 完成 GitHub Release 获取、稳定版过滤、架构产物选择、SHA-256 校验和打开下载物，renderer 只显示 changelog/进度并接收“稍后/忽略/下载”；失败不触碰当前应用与稿件。

### F-04 — 多份恢复稿只有最新一份可见

- 优先级：P1
- 分类：Temporary Patch
- 证据：`src/main/file-service.ts:195-219` 会返回所有有效恢复快照；但 `src/renderer/app/App.tsx:246-280` 排序后只自动采用第一份，没有恢复列表或其余入口。损坏快照在 `src/main/file-service.ts:207-214` 被静默忽略。
- 风险：连续处理多份未保存文稿或转场/异常时，旧快照仍在磁盘却对用户不可发现；用户会认为内容已经丢失。静默跳过损坏条目也无法提示用户保留原文件做人工救援。
- 退出条件：启动时提供恢复中心/逐份决策，展示标题、路径、时间与预览；接受或丢弃必须针对明确 id；损坏项隔离并给出非破坏性提示，不自动删除原始恢复文件；覆盖多快照测试。

### F-05 — deprecated API 仍有真实调用方，移除条件不成立

- 优先级：P2
- 分类：Historical Compatibility
- 证据：`src/shared/contracts.ts:251-285` 声明 `ai.startRevision/cancelRevision`、`files`、`microphone`、`asr` 为 deprecated；`src/preload/index.ts:56-88` 仍全部暴露；`src/renderer/app/hooks/useVoiceInput.ts:73-170` 仍调用 `api.asr` 与 `api.microphone`。`src/shared/ipc.ts` 的 `LEGACY_IPC` 只是同名映射，仓库内未见使用。
- 风险：公共桥接面积和测试矩阵扩大；“0.1 renderer migration”没有版本/期限，容易永久化。好处是没有注册重复 privileged channel，风险暂不升级为 P1。
- 历史说明：这组兼容接口与 canonical API 同在唯一实现提交 `12974f3` 中；Git 历史不能证明曾存在独立旧 renderer，具体来源属于 Unknown Cause。
- 退出条件：先把 `useVoiceInput` 全部迁移到 `api.voice`；确认仓库外不存在需要兼容的已发布客户端（preload 与 renderer 随应用一起发布，通常无需跨版本兼容）；删除 deprecated contract/preload alias 与未使用 `LEGACY_IPC`，并通过类型检查和语音测试。

### F-06 — main 领域服务仍直接绑定 Electron UI 对象

- 优先级：P2
- 分类：Technical Debt
- 证据：`FileService` 构造函数接收 `BrowserWindow` getter 并直接调用 dialog；模型目录选择器同样依赖 `BrowserWindow`；`registerIpcHandlers` 同时承担鉴权、验证、领域调用和事件投递。
- 风险：服务单测需要模拟 Electron，未来 Windows 特有选择器/安装器会继续堆入服务；但当前依赖集中且规模可控，不需要先做大规模框架重构。
- 退出条件：在引入 OTA/Windows 时提取窄接口（文件选择器、目录选择器、外部打开器、平台能力）；保持 `FileService` 的冲突/恢复逻辑与 Electron 展示层分离。

### F-07 — 设置损坏会无提示回退默认值

- 优先级：P2
- 分类：Intentional Design
- 证据：`src/main/settings-store.ts` 的 `readSettings` 在 JSON 或校验错误时返回 `DEFAULT_SETTINGS`；`readSecrets` 对损坏内容返回空 secrets。
- 风险：保证应用可启动，但用户可能误以为设置/API Key 消失，并在下一次写入时覆盖可人工恢复的原文件。Windows 凭据迁移或 schema 升级时风险增大。
- 退出条件：读取失败时先保留/旁路损坏文件，向 renderer 返回可恢复警告；设置 schema 升级有显式迁移与回滚测试；不得把解密失败误判为“未配置”。

### F-08 — 单提交历史不足以承担架构决策记录

- 优先级：P2
- 分类：Unknown Cause
- 证据：Git 历史仅有 `58d231d docs: define the scribe product` 和 `12974f3 feat: add desktop scribe app implementation`；后者一次新增 80 个文件、约 1.9 万行。
- 风险：无法按提交定位兼容层、恢复并发或安全策略的引入原因，回归定位与局部回滚成本高。
- 退出条件：从当前基线开始按可独立验证阶段提交；关键决策（更新信任模型、未签名安装边界、跨平台原子写入、恢复策略）写 ADR 或审计记录；不为“美化历史”重写已共享提交。

## Windows 接入前的最小门槛

1. 先建立平台能力接口，但不复制编辑器、文件领域或更新状态机。
2. 在 Windows 真机证明原子覆盖、文件冲突、恢复与关闭流程，再宣称写作闭环可用。
3. 将 UI 中的 macOS 文案、`metaKey` 快捷键和 hiddenInset 窗口配置改由平台能力决定。
4. 单独验证 `sherpa-onnx-node` 的 win32/x64 产物和模型加载；语音失败必须降级，不得阻塞写作。
5. 凭据说明使用“系统安全存储”等平台中性文案，并验证 Windows `safeStorage` 的可用/不可用路径。
6. 更新领域先以“检查—展示—下载—校验—手动安装”为稳定契约；未签名版本不实现静默覆盖。

## 优先级汇总

- P0：0
- P1：F-01 Windows 原子覆盖；F-02 平台适配层；F-03 更新领域缺失；F-04 恢复稿可发现性。
- P2：F-05 deprecated 迁移；F-06 Electron UI 解耦；F-07 损坏设置保全；F-08 历史粒度。
