# 阶段 2：更新服务主进程集成验证

日期：2026-08-05

## 集成范围

- `UpdateService` 管理公开状态、`operationId`、检查生命周期、忽略/稍后和固定 Release 页面打开。
- `update-state.json` 原子持久化 ETag、合法 Release/manifest 缓存、最后检查时间、限流复位时间、忽略版本与自动检查偏好；损坏时回退默认状态。
- 设置增加 `updates.autoCheck`，旧设置缺少该字段时默认开启。
- 主进程启动后延迟 30 秒自动检查，不阻塞窗口创建和写作；24 小时 TTL 由更新核心执行。
- IPC 只注册 `getStatus`、`check`、`defer`、`ignore`、`openReleasePage`，并复用可信 sender 校验及运行时参数校验。
- 下载、取消下载和打开已下载文件没有注册特权 IPC；Preload 明确返回 capability unavailable。
- `dispose()` 清除自动检查定时器、中止活动 GitHub 请求并停止状态广播。
- GitHub 请求使用 `redirect: "manual"`，最多逐跳验证 5 次：固定 API 不允许离开精确 endpoint；Release 资产只允许从固定仓库下载路径跳到 `release-assets.githubusercontent.com/github-production-release-asset/`。每跳拒绝 HTTP、相对地址、用户信息、非默认端口、未知 host/path、循环和超限。
- 跨域跳转只保留公开 User-Agent，不转发 ETag、API 版本、Accept 或未来可能加入的认证头。

## 安全约束验证

- Renderer 只能提交 source、已验证版本号或 operationId，不能提交 URL、文件名、哈希或本地路径。
- `defer`、`ignore` 和 `openReleasePage` 只接受当前主进程状态中已经验证的精确版本。
- Release 页面 URL 来自严格校验过的固定仓库 Release，不采用 Renderer 参数。
- 并发检查共享核心网络任务，只有最新 `operationId` 可以发布完成状态，旧操作结果被忽略。
- 网络、schema、限流、资产和平台错误映射为结构化更新状态，不抛到写作启动路径。
- 手动检查不执行长达数十分钟的退避等待；当前集成不做自动网络重试，后续如加入必须由可取消调度器承担。

## 自动验证

执行：

```bash
npm test -- --run src/main/updates
npm run check
git diff --check
```

结果：

- 更新核心与服务专项：2 个测试文件、48 个测试通过。
- 全量：23 个测试文件、143 个测试通过。
- 原生依赖：`sherpa-onnx-node ready: darwin arm64`。
- Node 与 Web TypeScript：通过。
- main、preload、renderer production build：通过。
- diff whitespace 检查：通过。

专项测试覆盖网络错误映射、损坏/旧版/非法缓存重新验证并安全回退、精确忽略与更高版本重新出现、并发去重/陈旧 operation、未验证版本拒绝、固定 URL 打开、缓存/忽略/autoCheck 持久化、自动检查单一定时器与最新设置/dispose 生效，以及 dispose 中止活动请求并抑制后续广播。

跳转安全测试覆盖正常 GitHub CDN 跳转、固定 API 非法跳转、缺少 Location、相对路径逃逸、HTTP 降级、evil host、过宽 `githubusercontent.com` 子域、异常 CDN 路径、用户信息、非默认端口、循环和超过 5 跳；同时验证跨域不转发 API 请求头。

## 阶段边界

本阶段不下载安装包、不计算已下载文件的 SHA-256，也不打开 DMG。公开状态明确返回 `download: "unavailable"` 与 `installation: "manual"`；这些能力在阶段 3 完成并验证前不得宣称可用。
