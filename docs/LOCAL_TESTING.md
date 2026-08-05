# 静写 v0.1 本地运行与验收

这份指南用于在自己的 Mac 上完成源码运行、功能验收和本地打包。v0.1 不要求 Apple Developer 证书，也不执行签名或公证；最终得到的是为当前这台 Mac 架构构建的应用。

> 当前基线已实现更新检查、说明、用户决策、安全下载、完整性校验和手动安装引导。本指南中的构建命令不会发布 GitHub Release；当前仓库仍为私有，真实匿名更新闭环需等仓库公开并存在合规 Release 后验收。完整边界见第 7 节。

## 1. 环境准备

- macOS 13 或更新版本
- Node.js 22.12+（推荐当前 Node.js LTS）
- npm 10+
- 用于语音识别的 sherpa-onnx Paraformer 中英双语流式模型

在项目目录运行：

```bash
npm ci --include=optional
npm run verify:native
npm run check
npm run dev
```

`npm ci --include=optional` 会严格按仓库中的锁文件安装依赖，并明确包含本地语音所需的可选平台包。`npm run verify:native` 应输出当前的 `darwin` 与 `arm64` / `x64`，`npm run check` 应依次通过原生组件检查、TypeScript、Vitest 和生产构建；`npm run dev` 会打开静写开发版窗口。

## 2. 准备本地语音模型

静写使用 `sherpa-onnx-node` 在本机识别，录音不会上传。v0.1 推荐使用 sherpa-onnx 官方的 `sherpa-onnx-streaming-paraformer-bilingual-zh-en` 中英双语流式模型。可在终端执行：

```bash
mkdir -p "$HOME/Library/Application Support/静写/models"
cd "$HOME/Library/Application Support/静写/models"
curl -L -o paraformer-zh-en.tar.bz2 \
  https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-streaming-paraformer-bilingual-zh-en.tar.bz2
tar -xjf paraformer-zh-en.tar.bz2
rm paraformer-zh-en.tar.bz2
```

下载包约 1 GB；解压期间请预留约 2 GB 空间，命令删除压缩包后模型约占 1 GB。官方模型说明见 [sherpa-onnx Online Paraformer models](https://k2-fsa.github.io/sherpa/onnx/pretrained_models/online-paraformer/paraformer-models.html)。解压后的模型目录至少需要包含：

```text
你的模型目录/
├── encoder*.onnx
├── decoder*.onnx
└── tokens.txt
```

文件可以位于模型目录下一层子目录中。优先使用 Paraformer 中英双语 streaming 模型；若同一模型目录内同时存在普通版和 `int8` 文件，静写会优先选择 `int8`。如果所选目录下有多套完整模型，应用会要求你改选其中一套的准确目录，避免把不同模型的文件混在一起加载。

打开“设置 → 本地语音”，点击“选择…”并选中解压后的 `sherpa-onnx-streaming-paraformer-bilingual-zh-en` 目录，保存设置。第一次启动语音时，macOS 会询问麦克风权限，请选择“允许”。若之前拒绝，可在“系统设置 → 隐私与安全性 → 麦克风”中重新开启。

## 3. 十分钟冒烟测试

1. 点击“新建”，输入一段中英文混排 Markdown，按 `⌘S` 保存为 `.md`。
2. 依次切换底栏的“句 / 段 / 关”，点击不同句子并用方向键移动光标，确认聚焦范围随光标变化且布局不抖动。
3. 开启“打字机”，连续输入数行，确认当前行大致稳定在视口 45% 高度。
4. 使用拼音输入一整句中文，确认候选词组合期间不提前拆句、不移动光标。
5. 开启“本地语音”，边说边继续键入；停止后，最终转写应在开始说话时的锚点进入稿件，并可用一次 `⌘Z` 撤销。
6. 打开右侧“修订建议”，确认本地规则能显示口头禅或重复词的替换建议。
7. 在设置中配置一个模型服务，选中文字后发起模型修订；确认建议完成前不覆盖原文，接受后可撤销。若你同时拥有两类服务，分别切换 OpenAI-compatible 与 Anthropic 各测试一次。
8. 关闭并重新打开刚才的 `.md`，确认内容与普通文本编辑器中看到的内容一致。

## 4. 完整验收清单

### 编辑与沉浸

- [ ] 连续中文、英文和日文输入时光标不跳动。
- [ ] `compositionstart` 到 `compositionend` 期间不重新聚焦或强制滚动。
- [ ] 点击任意句子、用上下方向键移动时，当前句立即正确更新。
- [ ] “当前句 / 当前段落 / 关闭”三档切换正确；关闭后无残留透明度。
- [ ] 打字机模式稳定在设置高度，关闭后不再强制滚动。
- [ ] 系统开启“减少动态效果”后不出现平滑滚动或不必要动画。
- [ ] 粘贴长文本、选择、复制、`⌘Z`、`⇧⌘Z` 和 `⌘F` 正常。
- [ ] 浅色、深色、全屏和各正文字体均可用。

### 文件与恢复

- [ ] 新建、打开、另存为和自动保存均写入普通 UTF-8 `.md`。
- [ ] 保存时不会留下半写入文件，外部编辑器可直接打开。
- [ ] 输入未保存内容后停止输入至少 2 秒，通过 macOS“强制退出应用”终止静写；再次启动后能看到完整恢复稿，并可分别验证接受与丢弃恢复稿。
- [ ] 最近文件可重新打开，已失效路径会给出可理解的错误。

### 本地语音

- [ ] 未配置模型时，应用清楚提示如何修复且不影响键盘输入。
- [ ] 开启语音后可以同时键入，实时预览不会抢走光标。
- [ ] 中英混说可识别；停顿或停止后最终文字只插入一次。
- [ ] 一段最终语音可用一次撤销移除。
- [ ] 关闭语音后停止占用麦克风；断网时仍可识别。

### 修订

- [ ] 本地口头禅、重复词和常见表达检查无需联网。
- [ ] OpenAI-compatible 与 Anthropic 可分别保存 Base URL、Model 和 API Key；API Key 不写入验收记录。
- [ ] API Key 不回显到渲染页面，重新打开设置只显示“已配置”。
- [ ] 模型只接收主动选择的文字；无选区时只处理当前段落。
- [ ] 分别选择 OpenAI-compatible 与 Anthropic，对同一段短文各完成一次真实流式修订；HTTP 错误均有清楚反馈且不改原文。
- [ ] 两种协议的流式建议均可停止，原文在接受前保持不变。
- [ ] 接受建议、保留原文和后续撤销都正常。

### 长文

- [ ] 用至少一篇 20,000 字的中英文混排 Markdown 连续编辑 10 分钟。
- [ ] 聚焦、搜索、滚动和本地检查没有明显卡顿。
- [ ] 输入一个字符时不会重建整个编辑器或丢失选区。

## 5. 在本机打包

构建当前 Mac 架构的应用目录：

```bash
npm run package:local
```

生成物位于 `release/` 下的 `mac*` 目录，可在本机测试其中的 `静写.app`。需要便于保存或传输的磁盘镜像时运行：

```bash
npm run package:local:dmg
```

这两个命令都明确关闭签名证书自动发现，并且使用 `--publish never`，不会向 GitHub 或其他服务上传文件。自己从源码构建的 `.app` 通常可以直接启动。来自网络或另一台机器的未签名应用可能被 Gatekeeper 阻止；只有在你确认来源和校验值可信时，才应先尝试打开应用，再按 Apple 官方说明前往“系统设置 → 隐私与安全性 → 仍要打开”。静写不会自动更改该设置，也不建议通过命令移除 quarantine 属性。

### 打包产物冒烟

开发版验收后，请完全退出开发版，再从 `release/mac*/静写.app` 启动打包产物并至少复测：

1. 记录“关于本机”中的芯片架构，以及实际打开的 `.app` 路径。
2. 新建、保存并重开一份 `.md`，确认正文仍是普通 UTF-8 Markdown。
3. 选择本地模型，允许麦克风，完成一次中英混合语音输入并撤销。
4. 保存一个测试 API Key，完全退出后重启，确认设置只显示“已配置”；测试结束后清除它。
5. 对一小段文字发起一次模型修订，确认接受、保留原文与撤销都正常。

如果制作了 DMG，还需挂载 DMG、把静写复制到“应用程序”后，从复制后的应用再重复第 2～4 步。未签名且未公证是当前源码自构建发行方式的预期状态。

## 6. 常见问题

### 点击语音后提示模型无法加载

确认选择的是包含 `encoder*.onnx`、`decoder*.onnx` 与 `tokens.txt` 的模型根目录或其直接上级目录。重新保存设置后再启动语音。

若错误中包含“原生组件”或 `NATIVE_PACKAGE_MISSING`，先在项目目录运行：

```bash
npm ls sherpa-onnx-node
npm run verify:native
```

若依赖缺失，确认没有设置 `omit=optional`，再运行 `npm ci --include=optional`。仍然失败时，请记录 `node -p "process.platform + ' ' + process.arch"` 的输出，确认依赖和打包目标都与当前 Mac 架构一致。

### 点击语音后没有麦克风权限

到“系统设置 → 隐私与安全性 → 麦克风”允许静写，然后完全退出并重新打开应用。

### 模型修订没有返回

依次检查协议类型、Base URL、模型名称和 API Key。OpenAI-compatible 地址可以填写服务根地址或 `/v1` 地址；Anthropic 地址填写服务根地址即可。静写不会在后台自动重试或改写稿件。

### 本地打包很慢

首次打包需要处理 Electron 和本地 ASR 原生依赖。后续构建会使用本机缓存；`package:local` 只生成当前架构，不会同时制作 Intel 与 Apple Silicon 两套应用。

## 7. 更新与发行验收

当前基线已实现客户端更新闭环和 Draft Release 流水线。每个发布候选版本仍需按以下清单人工验证；创建 tag、双架构构建、资产门禁与回滚步骤见[发行指南](./RELEASING.md)：

- [ ] 运行时版本来自 `package.json` 构建出的应用版本，且与 `vX.Y.Z` Tag、Release 和安装包名称一致。
- [ ] 应用只消费公开、稳定且比当前版本新的 GitHub Release；draft、prerelease 和旧版本不会触发提示。
- [ ] 更新提示展示版本、发布日期和更新要点，并提供“下载”“稍后”和“忽略此版本”。
- [ ] 自动检查可关闭；断网、超时或 GitHub 限流不阻塞启动和写作。
- [ ] Apple Silicon 下载 arm64 DMG，Intel / x64 进程下载 x64 DMG；未知平台或架构不猜测安装包。
- [ ] 下载完成后实际文件大小和 SHA-256 均与 Release 清单一致；不一致时删除临时文件并阻止打开。
- [ ] 校验通过后只打开 DMG，由用户退出旧版本并手动替换应用；应用不自行覆盖、提权、重启或修改 Gatekeeper。
- [ ] Release 页面和应用内都明确标注产物未签名、未公证，以及系统可能显示的安全警告。
- [ ] 更新检查、下载和安装引导失败时，现有应用与所有 Markdown 稿件保持可用和未修改。

正式公开发行需要分别构建并验收 arm64 与 x64 产物，不能用当前机器的一次 `package:local:dmg` 代表双架构通过。发行架构决策见 [ADR 0001](./decisions/0001-platform-and-unsigned-updates.md)。
