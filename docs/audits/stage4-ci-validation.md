# 阶段 4：CI 与发行流水线验证

验证日期：2026-08-05；基线：`634ba28`（验证期间未提交、未推送、未创建 tag 或 Release）。

## 结论

- PR 与 push 使用只读权限执行 `npm ci --include=optional` 和完整 `npm run check`，并用 concurrency 取消同 ref 的旧运行。
- tag 或手动入口先校验稳定版本格式、`package.json` 版本、tag 与提交一致，再分别在原生 arm64 / Intel runner 构建。
- prepare 输出 annotated/lightweight tag 最终指向的 commit SHA；所有后续 checkout 和 artifact 名称绑定该 SHA。Draft 创建前使用 GitHub Git Data API 再次递归解引用远端 tag，不一致即失败。
- builder 同时设置 `identity: null` 与 `CSC_IDENTITY_AUTO_DISCOVERY=false`，并传入 `--publish never`；产物预期未签名、未公证。
- 聚合步骤使用仓库发布工具生成并复验固定名称、SHA-256 和 manifest。Release 前再次复验，拒绝覆盖已有同 tag Release。
- Draft 阶段无法预知最终 `published_at`，且 GitHub Create Release API 不允许写入该字段；因此 manifest 不包含发布时间，客户端界面只使用人工发布后 API 返回的日期。
- 工作流默认 `contents: read`；仅最后的 Draft Release job 使用 `contents: write`。创建结果必须是 `draft=true`、`prerelease=false`，没有自动发布 stable 的路径。
- 所有可复用 Actions 均固定到官方仓库完整 commit SHA，而非浮动 tag。write job 不 checkout 仓库，发布 token 只进入最终 shell step；在它之前只有固定 SHA 的 GitHub 官方 download-artifact。

## 当前资料依据

- GitHub 标准 hosted runner 表当前列出 `macos-15` 为 arm64、`macos-15-intel` 为 Intel：[GitHub-hosted runners reference](https://docs.github.com/en/actions/reference/runners/github-hosted-runners)。
- artifact 官方文档说明上传、下载与跨 job 共享方式：[Store and share data with workflow artifacts](https://docs.github.com/en/actions/tutorials/store-and-share-data)。本工作流使用当前 `upload-artifact@v7` 与 `download-artifact@v8`，并设置 14/30 天留存。
- GitHub Releases REST 权限表要求创建 Release 具备 Contents write：[REST API endpoints for releases](https://docs.github.com/en/rest/releases/releases)。
- electron-builder 的 macOS 配置支持 `identity`，CLI 支持关闭自动发现；发布配置明确保持 `publish: null`：[electron-builder macOS configuration](https://www.electron.build/mac.html)。

2026-08-05 通过各官方仓库 `git ls-remote` 核实并固定：

| Action | 官方 release tag | 完整 commit SHA |
|---|---|---|
| `actions/checkout` | `v6.1.0` | `d23441a48e516b6c34aea4fa41551a30e30af803` |
| `actions/setup-node` | `v6.5.0` | `249970729cb0ef3589644e2896645e5dc5ba9c38` |
| `actions/upload-artifact` | `v7.0.1` | `043fb46d1a93c77aae656e7c1c64a875d1fc6a0a` |
| `actions/download-artifact` | `v8.0.1` | `3e5f45b2cfb9172054b4087a40e8e0b5a5461e7c` |

来源为各 Action 的官方 GitHub Releases 与 tag refs：[checkout](https://github.com/actions/checkout/releases)、[setup-node](https://github.com/actions/setup-node/releases)、[upload-artifact](https://github.com/actions/upload-artifact/releases)、[download-artifact](https://github.com/actions/download-artifact/releases)。固定 SHA 保留旁注版本，便于后续审计式升级。

## 本地验证范围

本地结果：Ruby YAML parser 成功解析两个 workflow 与 `electron-builder.yml`；确认 workflow 不含浮动 `@vN` Action 引用；`git diff --check` 通过；`npm run check` 通过（25 个测试文件、187 项测试）。所有 workflow 中的发布 CLI 参数已按最终契约静态核对。真实 runner 架构、DMG 生成、artifact 聚合和 Draft Release 权限只能在未来推送分支/tag 后由 GitHub Actions 验证；本阶段未以本地假执行代替这些平台证据。
