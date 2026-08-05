# 阶段 2：更新共享契约验证

验证日期：2026-08-05

基线：`13d50b1 feat: establish platform and version capabilities`

## 契约边界

- 检查阶段互斥状态：`idle`、`checking`、`up-to-date`、`available`、`ignored`、`error`。
- 每个状态均带非空 `operationId`，供 renderer 丢弃旧事件；检查上下文区分 `automatic` / `manual`。
- Release 摘要包含版本、发布日期、更新说明、Release 页面 URL，以及当前平台/架构资产的名称与大小；不向 renderer 暴露下载 URL、本地路径或校验 hash。
- `ignored` 同时携带精确 `ignoredVersion` 和已验证 Release，语义是只忽略该 SemVer。
- 错误以 `UpdateErrorCode` + `UpdateErrorReason` 双重判别，覆盖离线、限流、schema、缺失资产、不支持平台、下载与完整性失败。
- `UpdateCapabilities` 明确 `manual` / `automatic` 安装能力，并以 `download: unavailable | available` 防止阶段 2 冒充已实现下载。
- `downloading`、`verifying`、`ready-to-install` 只作为阶段 3 稳定预留类型；注释明确阶段 2 不得发出。
- renderer 请求严格限于 check source、已验证版本号或 operationId；不能传 URL、路径、hash、size。
- `ScribeDesktopApi.updates` 暂为可选，仅在 main/preload 完成接线后存在；本角色未接入任何特权实现。

## IPC

新增 `updates:*` 命名空间：状态读取、检查、稍后、精确忽略、下载、取消下载、打开已验证产物、打开 Release 页面和状态事件。下载相关 channel 是阶段 3 预留，不表示阶段 2 已注册 handler。

## 验证

```text
npm run typecheck
PASS

npm test -- src/shared/update-contracts.test.ts
PASS — 1 file, 4 tests

npm run check
PASS — sherpa-onnx-node darwin/arm64
PASS — TypeScript node + web
PASS — 19 test files, 88 tests
PASS — main, preload, renderer production build
```

类型 fixture 覆盖全部阶段 2 检查状态和阶段 3 下载预留状态；`@ts-expect-error` 证明 URL、path、hash、size 不能进入 `UpdateVersionRequest`。运行时 fixture 验证每个检查状态有 operationId，以及所有更新 IPC channel 唯一且位于 `updates:` 命名空间。

## 风险

- P0：0。
- 本契约新增 P1：0。
- 已知边界：运行时必须验证 renderer 版本请求与当前 main 已验证 Release 精确一致；本阶段只有类型约束，不能替代 main 的运行时验证。
