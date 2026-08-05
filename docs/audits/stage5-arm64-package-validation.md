# Stage 5 Apple Silicon 本机打包验证

验证日期：2026-08-05  
来源提交：`8f8ca763e672081c21406738f3bd8ecf157ee39f`  
环境：macOS arm64，Node.js arm64

## 执行结果

- `npm run package:local` 成功，生成未签名应用目录；命令先完成原生依赖检查、TypeScript、25 个测试文件、187 项测试和生产构建。
- `npm run package:local:dmg` 成功，生成当前机器架构的 DMG；再次完成相同检查。两个命令均使用 `CSC_IDENTITY_AUTO_DISCOVERY=false`、`identity: null` 和 `--publish never`。
- electron-builder 明确记录 `arch=arm64` 与 `skipped macOS code signing`。
- 打包前后远端没有 Release，未创建 Tag；`release/` 产物被 Git 忽略，功能分支工作区保持干净。

## 产物证据

```text
应用：release/mac-arm64/静写.app
应用磁盘占用：367M
DMG：release/anjing-scribe-0.1.0-macos-arm64.dmg
DMG 字节数：143605157
DMG SHA-256：639ba3ee981ef627c7866ea2c21242936eb696c3e0e2ec694bcb758d7631f22e
```

`hdiutil verify` 完成全部分区 CRC 校验并报告 DMG checksum valid。只读挂载后确认镜像包含 `静写.app`、指向 `/Applications` 的拖拽入口和展示资源；卷内应用版本为 `0.1.0`，主程序为 arm64。将卷内应用复制到独立临时目录后，应用主进程、renderer、GPU 与网络辅助进程均能启动，随后正常退出。

## Bundle 与原生架构

- `CFBundleIdentifier`：`com.anjing.scribe`
- `CFBundleShortVersionString` / `CFBundleVersion`：`0.1.0`
- `CFBundleName`：`静写`
- 麦克风说明：`静写需要使用麦克风，将你的声音实时转成文字。`
- `Contents/Resources/app.asar` 存在。
- 主程序为 Mach-O arm64。
- unpacked `sherpa-onnx.node` 为 Mach-O arm64。

## 未签名边界

electron-builder 没有对应用执行发行签名。主 Electron Mach-O 带有链接器产生的 ad-hoc 标记，但没有 Team Identifier、Developer ID 或公证；整个 `.app` 的 `codesign --verify --deep --strict` 与 `spctl` 评估均失败。该结果符合当前“未签名、未公证、由用户通过 Apple 官方界面决定是否打开”的产品边界，不能表述为已签名或已认证。

## 验收结论

当前本机 arm64 `.app` 与 DMG 的构建、静态契约、镜像完整性和进程启动验证通过，P0=0。此结论仅适用于 Apple Silicon 本地候选，不代表 Intel/x64、双架构 Draft Release 或生产 OTA 通过。

以下人工证据仍未完成，因此候选尚不能标为产品验收通过：

- 打包窗口内中文 IME、聚焦、保存重开、撤销和文件对话框。
- 等待恢复写入后强制退出，再分别接受与丢弃恢复稿。
- 真实本地 ASR、麦克风释放、API Key 持久化和真实 AI 修订。
- 从 DMG 复制后的完整功能复测，以及另一台干净 Mac 的 Gatekeeper 官方 UI 路径。
- Intel/x64 原生构建与启动、两个公开稳定版本 A→B 的真实 OTA。

打包候选及最终生产验收继续按 `docs/LOCAL_TESTING.md` 与 `docs/CLEAN_MAC_ACCEPTANCE.md` 执行。
