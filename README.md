<p align="center">
  <img src="assets/scribe-cover.svg" alt="静写：本地优先的沉浸式 Markdown 写作应用" width="100%">
</p>

<p align="center">
  <strong>让思绪自然落下，让文字安静变好。</strong><br>
  <sub>沉浸式写作、本地语音输入与可控 AI 修订，都放在一条安静的 Markdown 写作流里。</sub><br><br>
  <sub>macOS 13+ · 本地优先 · Markdown · 无账户 · Windows 规划中</sub><br><br>
  <a href="https://github.com/anjing-le/anjing-scribe/releases/latest"><strong>下载 macOS</strong></a>
</p>

> 当前 macOS 安装包未签名、未公证。请仅从本仓库 Release 下载并核对 SHA-256；首次打开时由用户通过 macOS“隐私与安全性”确认，不要关闭或绕过系统安全机制。

<details>
<summary>开发构建</summary>

需要 macOS 13+、Node.js 22.12+ 与 npm。

```bash
npm ci --include=optional
npm run dev
```

```bash
npm run check
npm run package:local
```

</details>

[产品原则](docs/PRODUCT.md) · [本地运行](docs/LOCAL_TESTING.md) · [发行说明](docs/RELEASING.md) · [MIT](LICENSE)
