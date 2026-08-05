<p align="center">
  <img src="./assets/scribe-cover.svg" alt="静写沉浸式写作界面" width="100%" />
</p>

<h1 align="center">静写 · Scribe</h1>

<p align="center">
  <strong>让思绪自然落下，让文字安静变好。</strong>
</p>

<p align="center">
  macOS 首发、面向 Windows 演进的本地优先沉浸式 Markdown 写作应用
</p>

<p align="center">
  <code>macOS 13+</code>&nbsp;&nbsp;<code>Local-first</code>&nbsp;&nbsp;<code>Markdown</code>&nbsp;&nbsp;<code>v0.1.2 · release candidate</code>
</p>

> [!NOTE]
> v0.1.2 是静写的 OTA 验证发行候选。当前代码已实现检查更新、展示更新说明、用户决策、安全下载、完整性校验和手动安装引导；不提供签名或公证后的安装包。

## 静写是什么

静写不是代写工具，也不是把聊天框搬进编辑器。它把键盘和语音放进同一条写作流：你负责表达，AI 只在需要时提出修改建议，每一次改变仍由你决定。

> **AI 是编辑，不是作者。**

## 核心体验

| | 体验 | 静写怎么做 |
|---|---|---|
| ✦ | **沉浸地写** | 当前句或段落保持清晰，其余内容自然退后；打字机模式让书写位置稳定在视口中。 |
| ◉ | **自然地说** | `sherpa-onnx` 在本机实时识别中英语音；说话时仍可继续码字，语音不会抢走光标。 |
| ⌁ | **克制地改** | 本地规则发现口头禅和重复；可选模型以 diff 给出建议，接受前不改变原文。 |
| ◫ | **真正拥有文字** | 普通 `.md` 文件是唯一事实来源，支持自动恢复、原子保存和任意编辑器打开。 |

当前候选还包括亮色 / 暗色主题、多种正文字体、全屏、文内搜索、最近文件、撤销与重做，以及对中文、日文 IME 的组合输入保护。

第一版不做账号、云同步、多人协作、知识库和自动长文生成。我们先把一条安静、可靠的写作路径做好。

## 从源码运行

需要 macOS 13+、Node.js 22.12+ 与 npm：

```bash
npm ci --include=optional
npm run dev
```

运行完整检查并生成当前 Mac 架构的未签名应用：

```bash
npm run check
npm run package:local
```

应用生成在 `release/mac*/静写.app`。上述命令不会签名、公证或上传产物；完整步骤见[本地运行与验收指南](./docs/LOCAL_TESTING.md)。

## 平台与发布方向

静写先把 macOS 写作体验做稳，同时从工程边界上为 Windows 留出空间。当前版本只支持 macOS；“Windows 预留”不代表已有 Windows 安装包，也不构成可用性承诺。

未来的公开版本计划通过本仓库的 GitHub Releases 发布。当前应用可以检查公开稳定版、展示更新要点，让用户稍后处理或忽略当前版本，并安全下载当前 Mac 架构的 DMG。文件大小与 SHA-256 校验通过后，应用只负责打开安装包并说明手动替换步骤。项目不具备代码签名能力，因此不会静默覆盖当前应用，也不会替用户绕过系统安全设置。仓库公开和首个合规 Release 完成前，真实匿名更新源仍不可用。

版本号以 `package.json` 为唯一来源；正式版本使用与之对应的 `vX.Y.Z` Git Tag。流水线只创建双架构未签名 Draft Release，稳定版必须人工验收与发布。步骤见[发行指南](./docs/RELEASING.md)，完整决策见 [ADR 0001](./docs/decisions/0001-platform-and-unsigned-updates.md)。

### 本地语音

推荐使用 `sherpa-onnx-streaming-paraformer-bilingual-zh-en` 中英双语流式模型。在“设置 → 本地语音”中选择模型目录即可，录音不会上传。模型下载、目录结构和麦克风权限说明见[本地运行与验收指南](./docs/LOCAL_TESTING.md#2-准备本地语音模型)。

### AI 修订

静写支持 OpenAI-compatible 与 Anthropic 协议，可配置 Base URL、模型名称和 API Key。只有主动发起修订时，选区文字——无选区时为当前段落——才会发送到所配置的服务。

## 技术与隐私

- Electron、React、TypeScript 与 CodeMirror 6
- Focus、IME、语音预览和修订建议均通过编辑器事务与 decoration 实现，不替换编辑 DOM
- 语音识别完全本地运行；离线时仍可写作和口述
- API Key 使用 Electron `safeStorage` 加密，解密能力由 macOS Keychain 保护
- 语音、AI、文件和设置能力通过受控 IPC 留在 Electron 进程边界内

产品原则见 [docs/PRODUCT.md](./docs/PRODUCT.md)，安装、模型准备、测试与打包见 [docs/LOCAL_TESTING.md](./docs/LOCAL_TESTING.md)。在另一台没有源码与开发依赖的 Mac 上验证公开安装包和版本更新时，使用[干净 Mac 安装与 OTA 验收协议](./docs/CLEAN_MAC_ACCEPTANCE.md)；当前 `v0.1.1 → v0.1.2` 实测可直接复制[已填写真实版本与摘要的验收提示词](./docs/ACCEPTANCE_PROMPT_V011_TO_V012.md)。

## Roadmap

1. **当前基线 · 落笔** — 验证 Markdown、Focus、本地语音与可控修订闭环。
2. **macOS 首发基础** — 统一版本与发行机制，实现 GitHub Releases 更新感知、下载校验和手动安装引导。
3. **成稿能力** — 大纲、版本快照、导出和长文导航。
4. **Windows 与连接** — 在不重写写作核心、不破坏本地所有权的前提下扩展 Windows；之后再考虑跨设备与协作。

## License

[MIT](./LICENSE) © 2026 [anjing-le](https://github.com/anjing-le)
