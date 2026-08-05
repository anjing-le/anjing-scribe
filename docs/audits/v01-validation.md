# v0.1 本地验证报告

- 验证日期：2026-08-05（Asia/Shanghai）
- 分支：`codex/macos-ota-foundation`
- 基线提交：`12974f3ae399ce6f55c79540d3ccf5d9b0ba0a56`
- 主机：macOS Darwin 25.5.0，Apple M5 Pro，`darwin arm64`
- 工具链：Node.js `v24.3.0`，npm `11.4.2`
- 验证边界：只验证现有代码，不修改产品代码、配置或锁文件，不打包、不发布。

## 结论

现有 v0.1 在当前 Apple Silicon Mac 上通过依赖安装、原生模块加载、TypeScript 类型检查、自动化测试及 Electron 生产编译，可作为“代码完成”层面的可信基线。GUI 功能、本地语音模型、真实模型服务以及 `.app` / DMG 产物均未在本次非交互验证中验收，因此“本地验收”和“生产验收”仍未完成。

| 层级 | 状态 | 证据与边界 |
|---|---|---|
| 代码完成 | 通过 | `npm run check` 退出码 0；17 个测试文件、76 项测试全部通过；main、preload、renderer 均成功编译。 |
| 本地验收 | 部分通过 | 当前架构原生组件可加载；未执行 GUI 十分钟冒烟、IME、文件恢复、麦克风、实际 ASR 模型和真实 AI 服务测试。 |
| 生产验收 | 未执行 | 本次禁止 package/release，未生成或启动 `.app` / DMG，也未验证 Gatekeeper、安装路径及 Intel 架构。生产编译成功不等同于生产产物验收。 |

## 命令与结果

### 环境与依赖

```text
node --version                         -> v24.3.0
npm --version                          -> 11.4.2
node -p "process.platform + ' ' + process.arch"
                                       -> darwin arm64
npm ci --include=optional              -> PASS，新增安装 539 个包，退出码 0
npm ls sherpa-onnx-node --depth=0      -> sherpa-onnx-node@1.13.4
```

`npm ci` 仅产生被忽略的依赖目录，未修改 `package-lock.json`。安装过程出现 5 类上游 deprecated 警告：`inflight@1.0.6`、`whatwg-encoding@3.1.1`、`glob@7.2.3`、`rimraf@2.6.3`、`boolean@3.2.0`；这些警告不阻塞当前构建，但应由依赖升级工作单独处理。

### 原生组件

```text
npm run verify:native                  -> PASS
                                           sherpa-onnx-node ready: darwin arm64
file node_modules/sherpa-onnx-darwin-arm64/sherpa-onnx.node
                                       -> Mach-O 64-bit dynamically linked shared library arm64
file node_modules/sherpa-onnx-darwin-arm64/*.dylib
                                       -> 全部为 Mach-O 64-bit arm64
```

模块可由当前 Node.js 进程加载并导出 `OnlineRecognizer` 等 23 个接口。此结果证明包和动态库的当前架构匹配，但不证明模型文件有效、麦克风可用或完整识别链路成功。

### 类型、测试与构建

```text
npm run typecheck                      -> PASS，退出码 0
npm run test                           -> PASS，17 files / 76 tests
npm run build                          -> PASS，退出码 0
npm run check                          -> PASS，退出码 0
```

`npm run check` 依次通过原生组件加载、两套 TypeScript 配置、Vitest 和 Electron Vite 生产构建。最终编译证据位于仓库内被忽略的 `out/`：

- `out/main/index.js`
- `out/main/worker-at8sx155.js`
- `out/preload/index.cjs`
- `out/renderer/index.html`
- `out/renderer/assets/index-Sm2ANOCD.js`
- `out/renderer/assets/index-BmJ-JrBy.css`
- `out/renderer/assets/asrCapture.worklet-B79Z8nKT.js`

renderer JavaScript bundle 为约 1.69 MB；当前构建未报告失败，但后续可单独评估首屏加载及拆包需求。

## 未执行项与原因

1. 未执行 `npm run dev` 的 GUI 人工冒烟：本次目标要求非交互可验证项，窗口内的 IME、聚焦、保存、恢复和撤销必须由人工或桌面自动化观察，不能凭进程启动推断通过。
2. 未下载约 1 GB 的 sherpa-onnx 模型，也未请求麦克风权限：因此实际中英识别、并行键入、锚点插入与单次撤销尚未验收。
3. 未配置真实 OpenAI-compatible / Anthropic 服务及密钥：流式修订和 Keychain 持久化尚未验收。
4. 未执行 `package:local` / `package:local:dmg`：任务明确禁止 package；因此 `.app` 内原生依赖装载、未签名启动和 DMG 安装流程没有证据。
5. 未验证 Intel (`darwin x64`)：当前机器和已安装可选原生包均为 arm64。

## 失败与根因

本次已执行命令无失败。现阶段缺口不是已观察到的代码失败，而是尚未获得 GUI、真实模型、真实外部服务、打包产物和另一 CPU 架构的运行证据。

## 后续验收入口

生产候选进入发布前，按照 `docs/LOCAL_TESTING.md` 补齐十分钟冒烟、完整验收清单与打包产物冒烟；分别记录 Apple Silicon 与 Intel 机器、实际 `.app` 路径、模型版本及测试 Markdown 路径。密钥不得写入报告。
