# 阶段 2：更新检查核心验证

日期：2026-08-05

## 范围

本阶段只实现主进程可组合的更新检查核心，不连接 IPC、Preload、Renderer 或应用启动流程，也不下载或打开安装包。

实现包括：

- 固定公开仓库的 GitHub stable latest Release provider；
- 可注入 `fetch`、15 秒默认超时、1 MiB 默认响应上限；
- 固定 Accept、GitHub API Version 与 User-Agent；
- 严格 Release / `release-manifest-v1.json` 解析；
- SemVer 比较与平台/架构精确资产选择；
- ETag、24 小时 TTL、rate-limit reset、有限重试与并发去重；
- 结构化 `UpdateError`，不接触编辑、文件或恢复服务。

## 自动验证

执行：

```bash
npm run check
```

结果：

- 原生依赖：`sherpa-onnx-node ready: darwin arm64`
- TypeScript：通过
- Vitest：完整检查时 20 个测试文件、111 个测试全部通过；随后新增预发布 Tag 防护，更新专项复跑为 24 个测试全部通过
- Electron production build：main、preload、renderer 全部成功

更新核心专项覆盖 24 个测试场景，包括：newer、equal、older、draft、prerelease 标志与预发布 Tag、畸形 Release、Tag/URL 不一致、manifest/version/asset/hash 不一致、未知架构、304、403、429、timeout、24 小时缓存、并发去重、有限重试和 rate-limit reset 抑制。

## 仍未覆盖的后续阶段

- 缓存的磁盘原子持久化；
- IPC 与 Renderer 状态机接线；
- 安装包下载、流式 SHA-256 校验和手动打开 DMG；
- 真实 GitHub Release 集成测试与双架构安装包验证。
