# 阶段 3：安全下载与手动安装验证

日期：2026-08-05

## 实现边界

本阶段在主进程开放 `download`、`cancelDownload` 与 `openDownloaded`。仍不静默安装、不覆盖当前 `.app`、不提权，也不修改 Gatekeeper；校验通过后仅由 Electron `shell.openPath` 打开 DMG，安装由用户完成。

## 安全设计

- Renderer 只提交当前版本号或活动 `operationId`；URL、SHA-256、size、文件名和落盘路径全部来自主进程已严格验证的 Release/manifest 内存缓存。
- 仅支持 `darwin` 的 `arm64` / `x64` DMG，并要求固定文件名 `anjing-scribe-X.Y.Z-macos-{arch}.dmg`；其他平台、架构、扩展名与路径全部 fail closed。
- 文件只写入系统 temp 下 `anjing-scribe-updates` 专用目录；目录会经过 lstat/realpath 检查并拒绝符号链接，文件名必须为 basename，不允许斜杠、反斜杠、NUL 或目录逃逸。
- 下载使用 `.part` 独占创建和流式写入，同时流式计算 SHA-256，不把 DMG 整体载入内存。
- 最大允许 1 GiB；声明 size、Content-Length（存在时）、实际累计字节数和 SHA-256 必须一致。
- GitHub 下载手动逐跳验证，最多 5 跳，只允许固定仓库 Release 地址到明确 GitHub Release CDN 路径；每跳仅发送公开 User-Agent。
- 成功后 fsync 文件、原子 rename，并尽力 fsync 专用目录；失败或取消删除 `.part`，校验失败不会进入可安装状态。
- 已验证元数据原子写入 `update-state.json`。恢复时重新验证缓存契约与本地文件；每次打开前再次检查专用目录、精确路径、普通文件、size 和流式 SHA-256。
- 重验使用 `O_NOFOLLOW` 打开目标；打开前后的 `fstat` 必须与预先 `lstat` 的 device/inode、普通文件类型和 size 一致，哈希只读取这个文件描述符。交给 `shell.openPath` 前再执行一次完整重验，以缩小调度间隙中的交换窗口。
- 清理不是 lexical unlink：目录不存在、符号链接、realpath 身份异常时直接放弃；目标必须是固定发行名、精确专用路径、非 symlink 普通文件，并在 unlink 前再次确认目录及 device/inode 身份。清理失败不会扩大到目录外。
- 每个网络 chunk 通过显式短写循环写满；`bytesWritten <= 0` 立即失败，rename 前通过文件句柄 `stat` 再确认落盘 size。
- 下载开始捕获专用目录的 realpath/device/inode 身份；长网络请求返回后、创建 `.part` 前、rename 前后均必须仍是同一目录。`.part` 以 `O_CREAT | O_EXCL | O_WRONLY | O_NOFOLLOW` 创建，并把其 device/inode 绑定到文件描述符及 rename 前后的目录项。
- 不预先 unlink 已有 target；macOS 同目录 rename 负责原子替换非目录 entry。异常清理只在原专用目录身份仍一致、`.part` 仍是相同 device/inode 的非 symlink 普通文件时执行，否则保留并完全不触碰当前路径。
- 退出中止活动下载；进度事件复用同一 operationId 并按 100ms 节流，最终字节数不被节流。

## 验证命令

```bash
npm test -- --run src/main/updates
npm run typecheck
npm run check
git diff --check
```

专项覆盖：成功流式下载、GitHub CDN 正常链、Content-Length/实际大小/hash 不一致、路径穿越、错误扩展名、错误平台/架构、网络取消、专用目录外文件保护、打开前 size/hash/path 重验、当前版本约束、陈旧 operation 取消拒绝、下载恢复和篡改拒绝。

验证结果：

- 更新模块专项：3 个测试文件、72 个测试通过。
- 全量：24 个测试文件、173 个测试通过。
- `sherpa-onnx-node`：darwin arm64 加载通过。
- Node/Web TypeScript 与 main/preload/renderer production build：通过。
- `git diff --check`：通过。

## 仍需发行环境验证

- 使用真实公开 GitHub Release 的大文件 CDN 跳转与下载。
- arm64 与 x64 实际 DMG 的独立校验、挂载和手动替换流程。
- 磁盘空间不足、只读临时目录和应用退出时真实慢速网络的人工验收。

## 同用户竞态剩余边界

Node/Electron 的 `shell.openPath` 只能接收路径而不能接收已经验证的文件描述符。实现已使用 `O_NOFOLLOW`、device/inode 绑定和调用前第二次完整重验，能拒绝静态 symlink 和测试中可控的交换；拥有同一用户权限的恶意进程理论上仍可能在最终重验返回后、系统按路径打开前进行极窄竞态替换。获得平台签名能力后仍应以签名验证作为最终发行身份边界。

Node 当前也没有在已打开目录 FD 上直接暴露 `openat` / `renameat` / `unlinkat` 的完整工作流，因此每次目录身份检查与随后的 path syscall 之间仍存在同 UID 攻击者可竞争的极窄窗口。实现消除了整个网络下载期间的长窗口，并在身份不确定时保留临时文件而不是冒险清理；若未来切换原生辅助进程，可用 directory-FD-relative syscall 进一步收口。
