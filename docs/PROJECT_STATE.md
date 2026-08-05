# 静写项目状态

更新时间：2026-08-05

## 最终目标

将静写建设为以 macOS 为首发平台、未来支持 Windows 的沉浸式 Markdown 写作产品；正文保持本地文件所有权，应用通过公开 GitHub Releases 感知新版、展示更新说明，并在用户确认后下载和校验未签名安装包，由用户手动完成安装。

## 已确认设计

- macOS 先行，跨平台编辑、文件、更新领域不依赖 macOS UI 细节。
- Windows 本阶段只保留平台适配边界，不宣称可用。
- macOS 与 Windows 发行物均不签名，不使用应用商店。
- 未签名阶段的更新能力是“检查、说明、决定、下载、校验、打开安装包”，不承诺静默或原地安装。
- GitHub 仓库将在正式发行前公开；客户端不得内置 GitHub Token。
- `package.json.version` 是版本唯一来源，稳定版 Tag 使用 `vX.Y.Z`。
- 每个稳定阶段通过审查和相关测试后独立 commit，并 push 到远程功能分支；合并、打包、公开仓库和正式 Release 仍设人工门禁。

## 当前基线

- 默认分支：`main`；本次验收交接文档分支：`agent/ota-acceptance-handoff`
- 当前稳定版：`v0.1.2`（Tag 递归解引用到 `946898c5371672bde92cde277094945f58201a41`）
- 当前平台：macOS arm64
- `npm run check`：通过
- 自动化测试：26 个文件、196 项通过
- 远程 CI：PR #2 push/PR 检查通过；`v0.1.2` 双架构 Release Run `31017451504` 全部成功
- 本地验收：Apple Silicon 开发版与打包应用进程已成功启动，本机 DMG 已校验；窗口内 GUI、IME、强退恢复闭环、实际 ASR 和真实 AI 尚未验收
- 生产验收：公开发行与匿名更新源自动验收通过；干净用户机 GUI/OTA 实测待执行

## 角色进度

| 模块 | 代码进度 | 本地验收 | 生产验收 | 状态 | 证据 | 下一步 |
|---|---:|---:|---:|---|---|---|
| v0.1 代码基线 | 已存在 | 部分完成 | 未开始 | 完成，等待集成 | `docs/audits/v01-validation.md` | GUI 与打包验收 |
| 架构与历史审计 | 不适用 | 已完成 | 不适用 | 已完成 | `docs/audits/v01-architecture-audit.md` | 处理阶段 1 范围内 P1 |
| OTA 与发行审计 | 不适用 | 已完成 | 未开始 | 已完成 | `docs/audits/update-distribution-audit.md` | 建立更新领域和发行契约 |
| 平台能力与版本基线 | 已完成 | 自动验证完成 | 未开始 | 已集成 | `docs/audits/stage1-platform-validation.md` | 阶段 2 已消费稳定契约 |
| 更新检查闭环 | 已完成 | 自动验证完成 | 未开始 | 已集成 | `docs/audits/stage2-update-integration-validation.md` | 阶段 3 已接入下载器 |
| 下载与手动安装 | 已完成 | 自动验证完成 | 未开始 | 已集成 | `docs/audits/stage3-download-validation.md` | 阶段 4 已建立产物契约 |
| CI 与 Release Draft | 已完成 | 静态、工具与真实 runner 验证完成 | 双架构 Draft 已创建 | 已集成 | `docs/audits/stage5-draft-release-validation.md` | 两架构用户机功能验收 |
| 阶段 5 集成验收 | 不适用 | 自动检查、打包与进程启动通过 | Draft 待人工验收 | 进行中 | GitHub Actions run `30990895156` | GUI 强退恢复、实际 ASR/AI、干净 Mac OTA |

## 阶段 0 结论

现有 v0.1 在当前 Apple Silicon 开发环境中可安装依赖、加载本地 ASR 原生模块，并通过类型检查、自动化测试和生产编译。安全 IPC、文件冲突检测与恢复写入并发控制可保留。未发现阻止继续开发的 P0。

阶段 1 必须先建立最小平台能力边界和版本唯一来源。OTA 作为独立主进程领域实现；恢复中心问题登记为独立 P1，不混入平台/版本变更。公开发布前必须关闭发行契约、双架构验证和更新 IPC 三项发行 P0。

## 阶段 1 结论

已建立 `PlatformCapabilities`、`RuntimeAppInfo` 与受控 `app:get-info` IPC。运行时版本由 main 进程的 `app.getVersion()` 提供，构建版本仍以 `package.json.version` 为唯一来源。renderer 的主快捷键、系统安全存储说明、语音能力和设备文案开始由能力契约驱动；Windows 只返回保守能力，不宣称语音或其他未验证功能。

独立审计发现的语音能力异步竞态已修复：能力未知时 fail-closed；能力被撤销时会停止加载中或活动 session、释放音频并清除 ghost text。最终完整检查通过 18 个测试文件、84 项测试，P0=0、P1=0。产品文档与 ADR 已明确未签名更新边界，并区分当前能力与目标状态。

## 阶段 2 结论

已建立受控的更新检查领域：固定公开仓库、严格 stable Release 与 manifest 解析、SemVer 比较、平台/架构精确选择、ETag/24 小时缓存、匿名限流处理、并发去重和结构化错误。主进程负责所有网络和持久化，renderer 只能提交检查来源或当前已验证版本，不能提供 URL、路径、hash 或 size。

应用提供非模态更新提示、纯文本更新要点、稍后处理、精确忽略、打开 Release 页面、手动检查和自动检查开关。下载能力明确标为下一阶段。安全审计推动网络层改为最多五跳的手动重定向，并逐跳限制 HTTPS、精确 GitHub 主机/路径和跨 origin 请求头；恶意旧缓存会重新经过当前 parser 并安全失效。最终完整检查通过 23 个测试文件、143 项测试，独立复审 P0/P1/P2 均为 0。

## 阶段 3 结论

已实现仅针对 macOS arm64/x64 固定命名 DMG 的安全下载：专用私有临时目录、`.part` 独占创建、流式 SHA-256、声明/响应/实际大小一致性、1 GiB 上限、严格 GitHub CDN 重定向、取消和退出中止、fsync 与原子 rename。已验证文件记录可在重启后恢复，但每次打开前仍会重新核对路径、类型、device/inode、大小和 hash。

安全审计发现并关闭了外部目录误删 P0、父目录长窗口交换、符号链接跟随和短写 P1。UI 提供进度、取消、校验、失败重试和未签名 DMG 手动安装说明，不提供 `xattr`、终端绕过或静默覆盖。最终完整检查通过 24 个测试文件、173 项测试，P0=0、P1=0；保留同 UID 在身份检查与路径 syscall 之间精确竞速的 P2，当前 Node/Electron 路径式系统 API 无法完全消除。

## 阶段 4 结论

已建立 PR/push 只读 CI，以及只由稳定 Tag 或人工触发的 macOS Draft Release 流水线。Apple Silicon 与 Intel 分别使用 `macos-15` / `macos-15-intel` 原生 runner，核对机器、Node 和 sherpa 架构后执行完整检查与显式无签名 DMG 构建。发行工具要求恰好两个固定名称 DMG，流式计算 SHA-256，生成两份 checksum 和严格四字段 manifest，并在聚合与 Draft 创建前独立复验。

供应链审计推动整条流水线绑定 prepare 阶段确认的不可变 commit SHA，Draft 创建前再次递归解引用远端 Tag；所有官方 Actions 均固定完整 commit SHA。只有最终 Draft job 拥有 `contents: write`，且 Token 仅进入最终 shell step。Draft-first manifest 已移除无法预知的 `publishedAt`，UI 日期只取人工发布后 GitHub API 的 `published_at`。真实双架构 runner、DMG、artifact、聚合与 Draft 创建已在 `v0.1.1` 演练中通过；证据见 `docs/audits/stage5-draft-release-validation.md`。

## 阶段 5 进展

远程功能分支在提交 `cbf465a` 上完成首次 push CI，GitHub Actions run `30985787852` 通过依赖安装、原生模块检查、25 个测试文件、187 项测试和生产编译。本机 Apple Silicon 也再次通过 `npm run check`；补齐一次曾中断安装而缺失的 Electron 运行时二进制后，`npm run dev` 成功启动主进程、preload、renderer、BrowserWindow 及其辅助进程，随后正常终止开发会话。

进程启动只能证明开发运行链可用，不能代替窗口内产品验收。当前仍有两项 P1 证据缺口：核心 GUI/IME/系统对话框人工冒烟，以及“输入未保存内容、等待恢复写入、强制退出、重启、接受与丢弃恢复稿”的完整应用级闭环。真实 ASR、AI、双架构 DMG 和 Draft Release 同样未验收；在获得打包与发行授权前不执行这些动作。

已新增 `docs/CLEAN_MAC_ACCEPTANCE.md`，把最终生产验收固定为两个真实稳定版本 A→B：先在无源码、无开发依赖且未登录 GitHub 的干净 Mac 上完成 A 的匿名下载、摘要校验、未签名首次启动、保存和恢复，再由 A 完成对 B 的更新说明、稍后、忽略、断网、取消、下载校验和用户手动替换。文档包含可直接交给另一台电脑助手的逐步提示词；单纯下载最新版不计为 OTA 通过。

获得打包授权后，已在本机 arm64 生成 `.app` 与 `anjing-scribe-0.1.0-macos-arm64.dmg`。DMG 的系统镜像校验、SHA-256、Bundle 版本、主程序与 sherpa 原生架构、未签名边界、挂载布局及从镜像复制后的进程启动均已验证；证据见 `docs/audits/stage5-arm64-package-validation.md`。该结果只代表 Apple Silicon 本地候选，不代表窗口内功能、Intel、双架构 Draft 或真实 OTA 通过。

首次双架构演练使用不可移动的 `v0.1.0` Tag，Run `30987492353` 中 arm64 构建成功，x64 在原生依赖检查阶段失败，assemble 与 Draft job 按设计跳过，没有创建 Release。根因是 arm64 开发机生成的 lockfile 缺少 npm 官方已发布的 `sherpa-onnx-darwin-x64@1.13.4`；修复候选提升为 `0.1.1`，补齐带 SHA-512 完整性信息的 x64 lock entry，并让普通 `verify:native` 同时守卫两种 macOS 架构，防止回归。

`v0.1.1` Run `30990895156` 中 arm64/x64 原生依赖、完整检查、DMG 构建和聚合复验全部通过，并成功创建包含五个完整资产的 Draft Release。原后置检查因 GitHub 按 Tag API 不返回 Draft 而误报失败；现改为 `gh release view` 加受测试的严格 Draft 契约。该次演练结束时 Draft 尚未发布、仓库仍为 private；随后按下述发布门禁完成公开。

仓库现已公开，PR #1 将完整首发基础合并到 `main`；Release immutability 已在首次 stable 前启用。`v0.1.1` 作为版本 A 发布后，匿名仓库、Tag、Release 页面、manifest 和两架构资产可访问，Release 为 stable 且 `immutable=true`。

PR #2 提供真实的用户可见版本 B：更新提示明确区分“待下载的安装包”未签名、未公证，并补充对应测试。`v0.1.2` Run `31017451504` 的 prepare、arm64/x64 原生构建、26/196 检查、DMG、assemble 与修复后的 Draft 后置验证全部成功。远端 Draft 下载回验和两份 `hdiutil verify` 通过后发布 stable，Release 为 `immutable=true`。无 Token 请求 `/releases/latest` 返回 v0.1.2，manifest 与 API 中两架构资产的名称、大小、URL 和 SHA-256 完全一致，两份 DMG 匿名 Range 下载返回 206。

## 当前发布状态

- Commit / Push：阶段提交均已推送；PR #1、#2 已合并到 `main`
- Packaging：v0.1.1 与 v0.1.2 的 arm64/x64 未签名 DMG 均由真实原生 runner 构建并完成远端资产回验
- Release：v0.1.1、v0.1.2 均已公开发布为不可变 stable；latest 为 v0.1.2
- 仓库公开：已完成
- Production acceptance：发行源、匿名访问与 A→B 服务端契约通过；另一台干净 Mac 的用户交互与安装升级实测待执行

## 下一步

使用 `docs/ACCEPTANCE_PROMPT_V011_TO_V012.md` 在另一台干净 Mac 上完成 v0.1.1 → v0.1.2 用户交互实测；Apple Silicon 与 Intel 分别记录。通过后进入下一轮产品功能迭代。
