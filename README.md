<p align="center">
  <img src="./assets/scribe-cover.svg" alt="静写沉浸式写作界面" width="100%" />
</p>

<h1 align="center">静写 · Scribe</h1>

<p align="center">
  <strong>让思绪自然落下，让文字安静变好。</strong>
</p>

<p align="center">
  macOS 上本地优先、语音友好的沉浸式 Markdown 写作应用
</p>

<p align="center">
  <code>macOS 13+</code>&nbsp;&nbsp;<code>Local-first</code>&nbsp;&nbsp;<code>Markdown</code>&nbsp;&nbsp;<code>v0.1.0 · source release</code>
</p>

> [!NOTE]
> v0.1.0 是静写的首个源码发布版本。当前不提供签名或公证后的安装包；你可以在自己的 Mac 上直接运行或打包。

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

v0.1.0 还包括亮色 / 暗色主题、多种正文字体、全屏、文内搜索、最近文件、撤销与重做，以及对中文、日文 IME 的组合输入保护。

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

产品原则见 [docs/PRODUCT.md](./docs/PRODUCT.md)，安装、模型准备、测试与打包见 [docs/LOCAL_TESTING.md](./docs/LOCAL_TESTING.md)。

## Roadmap

1. **0.1 · 落笔** — Markdown、Focus、本地语音与可控修订闭环。
2. **0.2 · 成稿** — 大纲、版本快照、导出和长文导航。
3. **以后 · 连接** — 只在不破坏本地所有权和安静体验的前提下考虑跨设备与协作。

## License

[MIT](./LICENSE) © 2026 [anjing-le](https://github.com/anjing-le)
