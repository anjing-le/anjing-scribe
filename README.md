<p align="center">
  <img src="./assets/scribe-cover.svg" alt="静写沉浸式写作界面" width="100%" />
</p>

<h1 align="center">静写 · Scribe</h1>

<p align="center">
  <strong>让思绪自然落下，让文字安静变好。</strong>
</p>

<p align="center">
  macOS 上本地优先的沉浸式 Markdown 写作应用
</p>

<p align="center">
  <code>macOS</code>&nbsp;&nbsp;<code>Local-first</code>&nbsp;&nbsp;<code>Markdown</code>&nbsp;&nbsp;<code>v0.1 · building</code>
</p>

> [!NOTE]
> 静写正在完成第一个可用版本。现在的 README 是产品承诺，也是我们判断每个功能是否应该存在的准绳。

## 为什么是静写

静写不是代写工具，也不是把聊天框搬进编辑器。它把键盘和语音放在同一条写作流里：你负责表达，AI 只在需要时指出可以修复的地方，并把每一次修改的决定权留给你。

> **AI 是编辑，不是作者。**

我们想解决的不是“如何让模型替你写得更多”，而是三个更朴素的问题：怎样更少打断地把想法写下来，怎样让口述自然进入一篇文章，以及怎样在不失去本人语气的前提下把文字修得更准确。

## 核心体验

| | 体验 | 静写怎么做 |
|---|---|---|
| ✦ | **安静地写** | 当前句或当前段落保持清晰，其余内容自然退后；可选打字机模式把书写位置稳定在视口约 45%。 |
| ◉ | **自然地说** | 键盘和本地语音是同等输入方式。实时转写先以轻量预览出现，确认后进入同一份稿件和撤销历史。 |
| ⌁ | **克制地改** | 本地规则先发现口头禅、重复和常见表达问题；可选模型只给出差异建议，接受前不改变原文。 |
| ◫ | **真正拥有文字** | 普通 `.md` 文件是唯一事实来源。离线可写、随处可读，稿件始终属于作者。 |

## 语音和键盘，是同一种输入

开启语音后，你仍然可以正常码字。静写检测到人声时持续转写，停顿后把结果落在开始讲话时的锚点；你在识别期间继续输入，语音也不会抢走光标或覆盖新文字。

- 本地流式 ASR：`sherpa-onnx` + 中英双语 Paraformer
- 组合输入安全：拼音、日文等 IME 输入期间不切句、不强制滚动
- 可撤销：每段最终语音是一个完整的原生编辑事务
- 可修订：先保留原始转写，再展示标点、口语和措辞建议

静写与 [VoicePen](https://github.com/anjing-le/anjing-voicepen) 分工明确：VoicePen 负责把一句话送进任何输入框；静写负责陪一篇文字从想法生长为稿件。

## AI 如何参与而不打扰

静写默认不要求联网。只有当你主动开启模型修订时，选中的文本才会发往你配置的服务。

- 支持 OpenAI-compatible 与 Anthropic 协议
- 可配置 Base URL、模型名称和 API Key
- API Key 使用 macOS Keychain / Electron `safeStorage` 保存
- 建议以 diff 呈现，逐条接受或忽略
- 不在后台改写，不用整篇稿件换取一句建议

## v0.1

第一版只做一条完整、可信的写作路径：

- [ ] 新建、打开、编辑、自动恢复和原子保存 Markdown 文件
- [ ] 当前句 / 当前段落 / 关闭三档聚焦
- [ ] 打字机模式、亮暗主题、全屏和多种正文字体
- [ ] 本地中英混合语音识别，支持边说边写
- [ ] 本地口头禅、重复词与常见表达检查
- [ ] OpenAI-compatible / Anthropic 模型设置与流式修订建议
- [ ] 建议 diff、接受 / 忽略、撤销 / 重做
- [ ] 最近文件、文内搜索、字数和基础导出

v0.1 不做账号、云同步、多人协作、知识库、训练评分，也不做自动长文生成。克制不是少做功能，而是保护写作的主线。

## 技术架构

```text
┌──────────────────────── Electron for macOS ────────────────────────┐
│  React + CodeMirror 6                                              │
│  编辑 / Focus decorations / IME / Voice ghost / Diff suggestions  │
│                          │ typed IPC                               │
│  File service ─ Settings & Keychain ─ AI providers ─ ASR worker   │
│  plain .md       local JSON + safeStorage      sherpa-onnx         │
└────────────────────────────────────────────────────────────────────┘
```

编辑器通过 CodeMirror decoration/plugin API 实现视觉聚焦，不替换编辑 DOM；语音、AI 和文件能力留在受控的 Electron 进程边界内。更完整的产品原则见 [docs/PRODUCT.md](./docs/PRODUCT.md)。

## 本地与隐私

| 数据 | 默认位置 | 是否联网 |
|---|---|---|
| 稿件 | 你选择的本地 `.md` 文件 | 否 |
| 语音 | 内存中的本地 ASR 流 | 否 |
| 设置 | Electron 用户数据目录 | 否 |
| API Key | macOS Keychain 加密存储 | 否 |
| 模型修订文本 | 仅发送到你主动配置的服务 | 可选 |

## 开发

工程骨架正在搭建，目标环境为 macOS 13+ 与 Node.js LTS。可运行命令会随首个实现提交补充到这里。

## Roadmap

1. **0.1 · 落笔** — 完成 Markdown、Focus、语音输入与可控修订闭环。
2. **0.2 · 成稿** — 大纲、版本快照、导出与更细腻的长文导航。
3. **以后 · 连接** — 只在不破坏本地所有权和安静体验的前提下，讨论跨设备与协作。

## License

[MIT](./LICENSE) © 2026 [anjing-le](https://github.com/anjing-le)

