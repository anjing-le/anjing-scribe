# OTA 与发行架构审计

日期：2026-08-05

范围：macOS 首发、Windows 预留、公开 GitHub Releases、双端不签名
审计对象：`package.json`、`electron-builder.yml`、README、产品宪法、主进程、Preload、IPC 与设置契约

## 结论

第一阶段应把“OTA”准确实现为**应用内更新感知 + 更新说明 + 用户确认下载 + SHA-256 完整性校验 + 手动安装引导**，不能称为自动安装或静默更新。

Electron 官方明确要求 macOS 应用经过签名才能使用自动更新；electron-builder 也明确说明 macOS 自动更新需要签名。因此，在当前明确不签名的前提下，不应接入 `autoUpdater` / `electron-updater` 的安装路径，也不应自行覆盖当前 `.app`。后者会扩大权限、并发退出、文件损坏和回滚风险，且不能补足发布者身份认证。

建议建立独立的更新领域层：GitHub 仅是远端发行源；检查、选择资产、下载和哈希校验属于跨平台核心；打开下载文件和展示安装指引属于平台适配；未来获得签名能力后，只替换 `InstallerAdapter`，不改变 UI 状态模型与 Release 契约。

当前仓库已经具备安全 IPC 的良好基础，但**尚无更新契约、更新设置、更新服务、发行 CI 或可消费的 Release 元数据**。现有打包脚本只生成当前运行机器架构的 macOS 产物，且 `publish: null`，还不能形成可重复的公开发行闭环。

## 不签名条件下的能力边界

### 可以承诺

- 启动后延迟检查，以及设置页中的手动检查。
- 展示当前版本、新版本、发布日期、可信的 GitHub Release 页面链接和 Markdown 更新说明。
- 用户选择“下载”“稍后提醒”或“忽略此版本”；永不强制更新。
- 依据 `process.platform` / `process.arch` 选择明确命名的资产。
- 下载到应用的临时或下载目录，显示进度；完成后校验 SHA-256。
- 校验通过后由系统打开 DMG，显示 Apple 官方的未签名应用开启说明。
- 检查或下载失败不影响编辑、保存与恢复；不修改当前安装和稿件。

### 不能承诺

- macOS 静默更新、应用内原地覆盖、自动重启到新版本或失败自动回滚。
- 绕过 Gatekeeper、移除 quarantine 属性，或替用户更改“隐私与安全”设置。
- 仅凭 SHA-256 证明发布者身份。哈希可以发现传输/文件不一致，但若 GitHub 仓库或 Release 发布权限被攻破，攻击者可同时替换安装包与哈希。
- “Apple 已验证安全”“已公证”或类似表述。Apple 说明未签名、未公证软件无法由 macOS 验证开发者与恶意软件检查结果。
- Windows 未来在不签名条件下的无警告安装、稳定 SmartScreen 信誉或可信自动安装。

产品文案应使用“检查更新”“下载更新”“打开安装包”，避免使用“自动更新完成”。安装引导只提供 Apple 官方路径：“首次尝试打开后，系统设置 → 隐私与安全 → 仍要打开”；不推荐 `xattr -dr com.apple.quarantine` 等命令。

## 推荐架构

```text
Renderer（只展示状态并接收用户决定）
  ↕ 受控、校验过的 IPC
UpdateService（单例、状态机、去重、策略）
  ├─ ReleaseProvider（GitHub Releases）
  ├─ ArtifactSelector（platform + arch + channel）
  ├─ ArtifactDownloader（HTTPS、进度、取消、大小上限）
  ├─ IntegrityVerifier（SHA-256）
  ├─ UpdateStore（检查时间、ETag、忽略版本；不存 Token）
  └─ InstallerAdapter
       ├─ macOS v1：打开 DMG + 手动安装引导
       └─ future signed：electron-updater / 平台安装器
```

所有网络、文件写入、哈希和 `shell.openPath` / `shell.openExternal` 必须留在主进程。Renderer 不接收任意本地路径写权限，不自行 fetch Release 或下载二进制。Preload 只暴露窄接口；IPC 延续现有 `isTrustedAppUrl` 与发送者校验模式。

建议的领域接口：

```ts
interface ReleaseProvider {
  check(input: CheckContext): Promise<ReleaseCheckResult>;
}

interface InstallerAdapter {
  capability(): "manual" | "automatic";
  launchVerifiedArtifact(artifactPath: string): Promise<void>;
}
```

`InstallerAdapter` 不拥有检查和下载职责。未来签名后可增加 `SignedMacInstallerAdapter`，但必须通过独立验收后才能把 capability 改成 `automatic`。

## 状态机与并发规则

建议对 UI 暴露以下互斥状态：

```text
idle
  └─ check → checking
checking
  ├─ newer stable release → available
  ├─ no newer release → up-to-date
  ├─ ignored version → ignored
  └─ network/rate/schema error → error
available
  ├─ user confirms → downloading
  ├─ user defers → idle
  └─ user ignores → ignored
downloading
  ├─ complete → verifying
  ├─ cancel → available
  └─ failure → error
verifying
  ├─ hash + size valid → ready-to-install
  └─ mismatch/schema failure → integrity-error
ready-to-install
  ├─ open artifact → awaiting-manual-install
  └─ later → idle（保留已校验路径）
```

`offline` 与 `rate-limited` 可以作为结构化错误原因，而不是长期占用的独立状态。每次状态事件包含 `operationId`，Renderer 忽略旧 operation 的事件。

关键规则：

- 同一时刻只允许一个检查和一个下载；重复调用返回已有任务，不并发请求。Electron 官方也警告重复调用更新检查会造成重复下载。
- 启动检查至少延迟 30 秒，不阻塞编辑器 ready；两次自动检查最少间隔 24 小时。
- 手动检查可以越过 24 小时 TTL，但仍服从进程内 60 秒去抖与 GitHub rate-limit reset。
- 下载允许显式取消；校验失败立即删除该临时文件，不提供“仍然安装”。
- 应用退出时取消未完成下载；已校验文件可记录绝对路径、版本、哈希并在下次启动重新核验后恢复。
- `ignoredVersion` 只匹配精确版本；更高版本仍提示。降级版本一律不提示。
- v1 只消费稳定 Release；`draft` 和 `prerelease` 均不可见/不可选。以后若增加 beta 通道，必须显式 opt-in。

## Release 与版本契约

### 版本

- 唯一版本源为 `package.json.version`；运行时使用 `app.getVersion()`，不要由 Renderer 常量或 Git Tag自行推断。
- Tag 固定为 `v${version}`，Release `tag_name` 必须严格匹配 SemVer；版本比较使用成熟的 SemVer 库，不使用字符串比较。
- CI 在产物生成前验证：`package.json.version === tag.slice(1)`；否则失败。
- Release 发布后不可替换同名资产。任何修复都递增版本并创建新 Release。

### 资产命名

首阶段建议固定 ASCII、可机器解析的文件名：

```text
anjing-scribe-${version}-macos-arm64.dmg
anjing-scribe-${version}-macos-x64.dmg
anjing-scribe-${version}-macos-arm64.dmg.sha256
anjing-scribe-${version}-macos-x64.dmg.sha256
release-manifest-v1.json
```

未来 Windows 直接扩展：

```text
anjing-scribe-${version}-windows-x64.exe
anjing-scribe-${version}-windows-x64.exe.sha256
```

不要用 `latest.dmg`，不要依赖中文 productName 解析架构，也不要允许多个同名/同平台候选资产。选择器必须精确匹配 manifest 中的 `platform` 与 `arch`。

### `release-manifest-v1.json`

建议把 GitHub Release API 的 `body` 仅作为 changelog 展示源，将机器契约放入版本化 manifest：

```json
{
  "schemaVersion": 1,
  "version": "0.1.1",
  "publishedAt": "2026-08-05T12:00:00Z",
  "releaseUrl": "https://github.com/anjing-le/anjing-scribe/releases/tag/v0.1.1",
  "artifacts": [
    {
      "platform": "darwin",
      "arch": "arm64",
      "name": "anjing-scribe-0.1.1-macos-arm64.dmg",
      "size": 123456789,
      "sha256": "64-lowercase-hex",
      "downloadUrl": "https://github.com/anjing-le/anjing-scribe/releases/download/v0.1.1/anjing-scribe-0.1.1-macos-arm64.dmg"
    }
  ]
}
```

客户端同时校验：schema 版本、SemVer、Release tag/version 一致、HTTPS、host 为允许列表、下载 URL 位于预期仓库 Release 路径、资产精确名称、GitHub API 返回的 size、manifest size、实际字节数和 SHA-256。GitHub Release Asset API 目前也返回 `digest: sha256:...`；可作为第三份一致性信号，但客户端仍以随 Release 发布的 manifest 和实际计算值进行比对。若任一来源冲突，拒绝下载/安装并报告发行错误。

安全上更强的下一步是对 manifest 做独立离线密钥签名（如 Ed25519，公钥内置客户端）；这不等同于 Apple 代码签名，却能降低 GitHub Release 权限被盗后同时替换包与哈希的风险。第一阶段若不做，UI 不应把“完整性校验通过”描述为“开发者身份已验证”。

## GitHub 匿名检查、缓存与限流

使用公开 API：

```text
GET https://api.github.com/repos/anjing-le/anjing-scribe/releases/latest
Accept: application/vnd.github+json
X-GitHub-Api-Version: 2022-11-28（实现时选定并固定仍受支持的版本）
User-Agent: anjing-scribe/${appVersion}
```

公开资源可匿名获取；GitHub 官方的匿名 REST 主限额是每来源 IP 每小时 60 次。该额度由同一 NAT 后的用户共享，因此不能按“单台设备每小时 60 次”设计。

缓存策略：

- 持久化 `lastCheckedAt`、`etag`、最近一次合法 Release 摘要、`rateLimitResetAt`、`ignoredVersion`。
- 自动检查：24 小时 TTL；若缓存仍新鲜，不发网络请求。
- 缓存过期后带 `If-None-Match`；304 时刷新 `lastCheckedAt` 并复用经过验证的缓存。
- 注意：GitHub 文档只明确保证**正确授权**的 304 不计主限额；本产品不会在客户端内置 Token，因此不能假设匿名 304 免费。ETag 仍有带宽和响应时延价值。
- 读取 `X-RateLimit-Remaining`、`X-RateLimit-Reset`、`Retry-After`；403/429 后在 reset 前禁止自动重试，手动检查显示明确的稍后时间。
- 网络错误使用有界指数退避（例如 1 分钟、5 分钟、30 分钟），但只在应用仍运行且不影响写作时尝试；不形成紧密重试循环。
- 超时建议连接/整体 15 秒；Release/manifest 响应设置小尺寸上限（例如各 1 MiB），防止异常响应占用内存。
- 下载必须跟随有限次数重定向，并在每次跳转重新验证 HTTPS 与允许的 GitHub 资产 host；不携带认证头或用户秘密。

应用中绝不能内置 GitHub PAT、`GH_TOKEN` 或 Actions `GITHUB_TOKEN`。发布凭据只能存在于 GitHub Actions 的短期工作流上下文中。

## 平台与架构选择

运行时使用主进程的 `process.platform` 和 `process.arch`，首期只允许：

| `process.platform` | `process.arch` | 资产 |
|---|---|---|
| `darwin` | `arm64` | `macos-arm64.dmg` |
| `darwin` | `x64` | `macos-x64.dmg` |

任何未知值返回 `UNSUPPORTED_PLATFORM`，提供 Release 页面链接，不猜测资产。不要仅用硬件 CPU 判断：在 Rosetta 下，x64 构建的进程可能报告 `x64`，此时选择 x64 包是与当前运行环境最一致的保守行为。未来可明确增加 universal 包，但不要让 universal、arm64、x64 同时产生不确定优先级。

CI 构建两种架构时必须显式传 `--arm64` / `--x64`，并分别在对应架构环境验证原生 `sherpa-onnx-node` 是否被打包且可加载。不能把“electron-builder 能产出 DMG”等同于原生 ASR 在另一架构可运行。

## 下载与完整性实现约束

- 下载目录使用 `app.getPath("temp")` 下由应用创建的专用目录，文件名由已验证 manifest 决定，不接受远端路径片段；写入 `.part`，完成和 fsync 后再原子 rename。
- 创建文件时避免覆盖已有任意路径；限制最大尺寸（应由发行预算明确，且不得超过 manifest size 容差）；检测磁盘空间不足。
- 流式计算 SHA-256，不把 DMG 整体载入内存。
- 下载完成必须满足 HTTP 成功、字节数等于声明 size、实际 SHA-256 相等；之后才进入 `ready-to-install`。
- 日志不得记录查询令牌、用户稿件路径或 AI Key。下载错误只记录稳定错误码和必要的 GitHub request id。
- `shell.openPath` 只接受更新服务生成、重新校验并位于专用目录内的文件；Renderer 不能传任意路径。
- `releaseUrl` 只允许预期 GitHub 仓库 HTTPS URL，并通过主进程 `shell.openExternal` 打开；延续当前窗口禁止导航/弹窗策略。

## 设置与 IPC 契约建议

现有 `PublicSettings.version: 1` 有向后兼容解析逻辑。增加更新设置时，不应为了新增可选字段强制清空旧设置。建议：

```ts
updates: {
  autoCheck: boolean;       // 默认 true
  ignoredVersion: string;   // 默认 ""
}
```

内部缓存（ETag、检查时间、下载记录）不要混入用户偏好，可使用单独的 `update-state.json`，以原子写入保存；损坏时安全回退为空状态。

建议的 Preload API：

```ts
updates.getStatus()
updates.check({ source: "manual" })
updates.download(version)
updates.cancelDownload()
updates.ignore(version)
updates.openDownloaded(version)
updates.openReleasePage(version)
updates.onStatus(listener)
```

主进程必须验证 version 与当前已检查 Release 完全一致，不能信任 Renderer 传入 URL、文件名、路径、hash 或 size。新增错误码至少区分：`UPDATE_RATE_LIMITED`、`UPDATE_SCHEMA_INVALID`、`UPDATE_ASSET_MISSING`、`UPDATE_DOWNLOAD_FAILED`、`UPDATE_INTEGRITY_FAILED`、`UNSUPPORTED_PLATFORM`。

## 现有打包与发行缺口

### P0（公开发布前必须关闭）

1. **没有可验证的发行契约。** `publish: null`，没有 Release provider、manifest、固定资产名、checksum 生成与 Release CI。客户端即使加入检查，也没有稳定数据源。
2. **没有双架构可重复构建/验证。** `dist` 与 `package:local:dmg` 只使用 `--mac`，未显式构建 arm64 与 x64；原生 `sherpa-onnx-node` 的双架构加载更未验证。
3. **没有更新安全边界。** contracts、IPC、Preload、主进程均无 update namespace；若直接让 Renderer fetch/下载将破坏现有最小权限模型。
4. **公开仓库尚是前置条件。** 匿名客户端不能依赖私有 Release，且不能内置 Token。公开前更新检查只能处于禁用或开发模拟状态。

### P1（首个可下载 Release 前关闭）

1. **版本一致性缺少自动守卫。** package 目前是 `0.1.0`，README 也手工写版本；没有 Tag、应用版本、manifest 和资产名一致性检查。
2. **未签名提示不完整。** README 说明当前仅源码发布，但应用内尚无风险说明、Apple 官方“仍要打开”路径或“手动替换”流程。
3. **架构产物命名不稳定。** electron-builder 当前使用默认 artifact 名称；中文产品名和默认后缀不适合作为客户端解析契约。
4. **`hardenedRuntime: true` 容易造成错误预期。** Hardened Runtime 不能替代 Developer ID 签名或公证；发行文案必须明确仍是未签名产物，并在 CI 强制 `CSC_IDENTITY_AUTO_DISCOVERY=false` 或 `mac.identity: null`，防止某台 runner 偶然签名导致产物不一致。
5. **没有发布原子性规则。** Draft 应先聚合所有产物和校验文件并完成 smoke test，最后一次性发布；客户端不得看见半套 Release。GitHub latest endpoint 不返回 draft，但发布流程仍要保证发布时资产齐全。
6. **没有尺寸、重定向、超时、缓存和 rate-limit 策略。** 这些必须在服务层测试，不留给 UI 临时处理。

### P2（可在首版后演进）

1. manifest 尚无独立数字签名，SHA-256 只能保证一致性，不能独立认证发布者。
2. 没有 beta/稳定通道、灰度发布或撤回策略；首版只用 stable 是合理范围。
3. 没有 Windows NSIS 产物与适配实现；工程接口应预留，但本阶段不宣称 Windows 可用。
4. 没有断点续传和差分更新；对手动 DMG 下载不是首发阻塞项。

## 推荐发行流程与验收门

1. 合并前：typecheck、单测、Electron build；更新领域用固定 fixture 覆盖版本、资产选择、304、403/429、超时、损坏 manifest、hash mismatch 和取消。
2. Tag 前：确认 `package.json.version`，生成 `vX.Y.Z`，禁止覆盖既有 Tag。
3. 构建：arm64 与 x64 分开执行，显式禁用签名自动发现；每个 runner 加载原生 ASR 并对 `.app` 做启动 smoke test。
4. 聚合：重命名固定资产，计算 SHA-256，生成 manifest，再独立重新计算一次校验。
5. Draft Release：上传 DMG、`.sha256`、manifest，填写面向用户的 changelog 和未签名风险说明。
6. 发布门：验证所有 URL 可匿名下载、size/hash/manifest/tag 一致、两架构资产均存在；人工批准后把 Draft 发布为 stable。
7. 客户端验收：旧版本发现新版、展示要点、忽略/稍后、下载正确架构、损坏包拒绝、离线不影响写作、打开 DMG 后仍由用户手动完成安装。

正式 Release 不能删除后复用同一版本。发现严重问题时，将 Release 标为非推荐并尽快发布更高补丁版本；已下载的旧包在客户端再次打开前应重新对照当前合法 Release 状态与 hash。

## 官方依据

- Electron `autoUpdater`：macOS 自动更新要求应用签名；重复检查会导致重复下载。
  https://www.electronjs.org/docs/latest/api/auto-updater/
- electron-builder Auto Update：macOS 自动更新要求代码签名；说明可更新目标、元数据与 GitHub provider。
  https://www.electron.build/docs/features/auto-update/
- electron-builder macOS Code Signing：无证书时会跳过签名，可用 `CSC_IDENTITY_AUTO_DISCOVERY=false` 或 `mac.identity: null` 明确禁用。
  https://www.electron.build/docs/features/code-signing/code-signing-mac/
- electron-builder Publish / GitHub Actions：publish 配置控制元数据和产物发布；Draft Release 可用于发布前审查。
  https://www.electron.build/publish/
  https://www.electron.build/docs/features/github-actions/
- GitHub REST Rate Limits：公开数据可匿名请求，匿名主限额按来源 IP 计为每小时 60 次。
  https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api
- GitHub REST Best Practices：支持 ETag / 条件请求；官方只明确保证正确授权的 304 不计入主限额。
  https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api
- GitHub Releases / Assets：公开 Release 可匿名读取，latest endpoint、`browser_download_url`、size 与 SHA-256 digest 均有正式 API 契约。
  https://docs.github.com/en/rest/releases/releases
  https://docs.github.com/en/rest/releases/assets
- Apple “Open apps safely on your Mac”：未签名/未公证应用的风险，以及“隐私与安全 → 仍要打开”的官方流程。
  https://support.apple.com/en-us/102445
