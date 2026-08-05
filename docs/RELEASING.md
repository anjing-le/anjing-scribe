# macOS 发行指南

静写的正式 macOS 产物由 GitHub Actions 在 Apple Silicon 与 Intel runner 上分别构建。流程只创建 **Draft Release**；任何稳定版都必须由维护者检查、编辑更新要点并在 GitHub 页面手动发布。当前产物未签名、未公证，也不会自动安装。

## 发布前

1. 在普通提交中更新 `package.json` 版本，保持稳定的 `X.Y.Z` 格式，并完成代码审查与 CI。
2. 本地运行 `npm ci --include=optional && npm run check`。
3. 确认 Release 模板中的未签名警告仍准确，并准备面向用户的更新要点。
4. 在目标提交创建并推送唯一的 `vX.Y.Z` tag。tag 必须与 `package.json` 完全一致；不要移动、复用或覆盖已经发布的 tag。

推送 `v*` tag 会触发 `Build macOS draft release`。也可以在 Actions 页面手动运行并输入一个已经存在的 tag；手动运行不会替你创建 tag。

## 自动门禁

工作流使用标准 GitHub-hosted `macos-15`（arm64）和 `macos-15-intel`（x64）runner。prepare 阶段把 tag 解引用为不可变 commit SHA，后续检出、构建和 artifact 名称都绑定该 SHA；Draft 创建前还会通过 GitHub API 再次解引用远端 tag，任何移动都会失败。每个构建都会核对 `uname`、Node 架构和 sherpa 原生包，运行完整检查，再以 `CSC_IDENTITY_AUTO_DISCOVERY=false` 和 builder 的 `identity: null` 生成 DMG。

聚合任务只接受以下五个固定资产，缺失、额外文件、空文件、架构错误、版本/tag 不一致或摘要不一致都会失败：

```text
anjing-scribe-X.Y.Z-macos-arm64.dmg
anjing-scribe-X.Y.Z-macos-arm64.dmg.sha256
anjing-scribe-X.Y.Z-macos-x64.dmg
anjing-scribe-X.Y.Z-macos-x64.dmg.sha256
release-manifest-v1.json
```

`npm run release:prepare -- --tag vX.Y.Z --input <DMG目录> --output <新目录>` 生成摘要与清单；`npm run release:verify -- --tag vX.Y.Z --dir <目录>` 再验证。manifest 不伪造尚未发生的发布时间；应用展示的日期来自人工发布后 GitHub API 的 `published_at`。只有最后的草稿创建任务拥有 `contents: write`，且遇到同 tag 的现有 Release 会拒绝覆盖。该 job 不检出仓库；它只下载前一只读 job 从已锁定 commit 打包的发布工具、模板和资产，`GH_TOKEN` 仅暴露给最终的 tag 校验与 Release 命令。

Actions 中的单架构 DMG 暂存 14 天，完整发行资产暂存 30 天。Actions artifact 不是用户下载渠道；用户只从人工发布后的 GitHub Release 获取文件。

## 人工发布

1. 打开新建的 Draft Release，确认它仍为 Draft、不是 prerelease，并且恰好包含上述五个资产。
2. 把模板中的占位更新要点替换为真实、简明的用户可见说明。应用内更新提示会读取 Release 正文。
3. 在 arm64 和 x64 Mac 上分别下载对应 DMG，按 `.sha256` 校验，挂载、复制到“应用程序”，复测打开文件、保存、语音和更新提示。
4. 在未登录浏览器中确认 Release 页面、manifest 和两个 DMG URL 可匿名访问。仓库保持私有时不要发布：客户端无法匿名更新。
5. 确认警告明确说明“未签名、未公证”，然后由维护者在 GitHub 页面点击发布。工作流永远不会自动发布 stable。

未签名下载可能被 macOS Gatekeeper 阻止。只应引导用户按 Apple 官方“系统设置 → 隐私与安全性”界面决定是否打开；不得提供移除 quarantine 或关闭 Gatekeeper 的命令。SHA-256 能发现传输损坏或与清单不一致，但不能替代签名来证明发布者身份。

## 失败与回滚

- 构建或校验失败：保留 tag 供排查，不要创建或手工拼装 Release；修复后使用新版本和新 tag。
- 草稿内容错误：在发布前可删除草稿并重跑；不得替换已发布 Release 的同名资产。
- 已发布版本有问题：在 GitHub 将问题版本标记为非最新并记录原因，随后发布更高 patch 版本。客户端只接受更高稳定版本，因此不要移动旧 tag 或原地换包。
- 更新失败不会修改已安装应用或 Markdown 稿件；用户可继续使用旧版本并从先前 Release 手动下载已知良好的版本。

工作流定义见 [release-draft.yml](../.github/workflows/release-draft.yml)，发行架构与风险边界见 [ADR 0001](./decisions/0001-platform-and-unsigned-updates.md)。
