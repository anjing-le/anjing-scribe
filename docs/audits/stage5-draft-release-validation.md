# Stage 5 双架构 Draft Release 验证

验证日期：2026-08-05  
发行候选：`v0.1.1`  
Tag 目标：`2dbc46924d4259c67740b81fab7e2810a417a22e`  
GitHub Actions：Run `30990895156`  
Draft Release ID：`365395455`

## 两次真实演练

首次 `v0.1.0` Run `30987492353` 在 Intel runner 的 `verify:native` 安全停止；arm64 成功，assemble 与 Draft job 均跳过。根因是 arm64 开发机生成的 lockfile 缺少 npm 官方已经发布的 `sherpa-onnx-darwin-x64@1.13.4`。修复候选提升到 `0.1.1`，补齐官方 tarball 与 SHA-512 integrity，并增加同时守卫 macOS arm64/x64 lock entry 的普通检查。

第二次 `v0.1.1` 演练中，`macos-15` arm64 与 `macos-15-intel` x64 均完成：runner/Node/原生包架构核对、`npm ci --include=optional`、实际 `sherpa-onnx-node` 加载、当时基线的 25 个测试文件与 187 项测试、生产构建、未签名 DMG 和 artifact 上传。assemble job 成功生成并复验两份 checksum 与 manifest。后置契约修复加入 9 项测试后，当前完整检查为 26 个测试文件、196 项测试。

## Draft 资产

`gh release create` 成功创建 `draft=true`、`prerelease=false` 的 `v0.1.1` Draft，包含且仅包含：

```text
anjing-scribe-0.1.1-macos-arm64.dmg       143605086 bytes
anjing-scribe-0.1.1-macos-arm64.dmg.sha256       102 bytes
anjing-scribe-0.1.1-macos-x64.dmg         147860938 bytes
anjing-scribe-0.1.1-macos-x64.dmg.sha256         100 bytes
release-manifest-v1.json                         850 bytes
```

GitHub 报告五个资产均为 `uploaded`、非空并提供 `sha256:` digest。Tag 为 annotated tag，递归解引用后精确指向候选提交。

## 远端下载回验

工作流完成后，使用 `gh release download v0.1.1` 从 GitHub Draft 重新下载五个远端资产，而非复用 runner 或本机构建目录。`npm run release:verify -- --tag v0.1.1` 对下载集执行严格契约和 checksum/manifest 复验并通过；arm64 与 x64 DMG 分别通过 `hdiutil verify`。

两份 DMG 只读挂载后均包含 `静写.app` 与指向 `/Applications` 的拖拽入口，Bundle 版本均为 `0.1.1`。arm64 镜像中的主程序和 `sherpa-onnx.node` 均为 Mach-O arm64；x64 镜像中的两者均为 Mach-O x86_64。该证据确认 GitHub Draft 实际保存的资产保持版本与原生架构一致，不只是 Actions 临时 artifact 正确。

## 后置验证误判与修复

原工作流在创建后调用 `GET /releases/tags/v0.1.1`；GitHub 对 Draft 的该端点返回 404，因此 job 最终显示失败，但创建和五资产上传已经成功。修复改用能读取 Draft 的 `gh release view --json`，再由受信任提交中的纯契约脚本验证：匹配 Tag、仍为 Draft、不是 prerelease、五个固定资产名、非零大小、`uploaded` 状态及 GitHub SHA-256 digest。

新契约包含正向和失败测试，覆盖错误 Tag、已发布状态、prerelease、缺失/额外/重复/改名资产、空文件、未上传状态和错误 digest。当前真实 `v0.1.1` Draft 已通过新 CLI 验证。

## 结论与边界

双架构 runner、原生依赖、测试、DMG、artifact、checksum/manifest 和 Draft 创建已获得真实平台证据。工作流后置误判已修复并加入回归门禁。Draft 尚未人工编辑更新要点、下载到两种真实用户 Mac 做功能验收，也没有发布 stable；仓库仍为 private，匿名 OTA 仍不可用。
