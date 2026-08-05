# 阶段 4：发行契约与 manifest 工具验证

日期：2026-08-05

## 工具

```bash
npm run release:prepare -- \
  --tag v0.1.0 \
  --input /absolute/built-dmgs \
  --output /absolute/release-contract

npm run release:verify -- \
  --tag v0.1.0 \
  --dir /absolute/release-contract
```

两个命令默认从仓库 `package.json` 读取版本，也可在隔离测试环境用 `--package` 指定版本文件。它们只准备或验证已有 DMG，不执行 electron-builder、不签名、不上传、不创建 Tag/Release。

## 契约

- Tag 必须严格等于 `v${package.json.version}`；只接受稳定 `X.Y.Z`。
- 输入目录只能包含以下两个非符号链接普通文件，缺失、重复语义或额外文件均拒绝：
  - `anjing-scribe-${version}-macos-arm64.dmg`
  - `anjing-scribe-${version}-macos-x64.dmg`
- 工具以流式方式复制和独立计算 size/SHA-256，生成两个严格格式的 `.sha256` 以及 `release-manifest-v1.json`。
- manifest 固定且只允许 `schemaVersion`、`version`、`releaseUrl`、`artifacts` 四个顶层字段，并固定 `darwin`、arm64/x64、仓库 `anjing-le/anjing-scribe`、`vX.Y.Z` Release URL 和资产下载 URL，与客户端 parser 契约一致。
- 输出目录必须不存在。工具在同父目录 staging 中使用独占文件创建，完整自验证通过后才 rename；任何失败删除 staging，不覆盖既有输出。
- verify mode 要求恰好五个文件且全部为非 symlink 普通文件；重新从 DMG 计算 size/hash，并校验 checksum 文本、manifest 精确字段集合、顺序无关的双架构唯一性、名称与全部 URL。
- 输入与 verify 文件均采用 `lstat → O_NOFOLLOW open → fstat`，device/inode/size 必须一致；DMG 从同一输入文件描述符单遍流式复制并计算 hash，读取结束后再次 fstat。manifest 与 checksum 也只从已绑定的文件描述符读取，拒绝检查到打开之间的 symlink/文件交换。
- staging 输出继续使用 `O_CREAT | O_EXCL | O_WRONLY | O_NOFOLLOW`，失败会清理 staging，既有正式输出仍不覆盖。

manifest v1 不包含 `publishedAt`。GitHub Draft 在发布前无法预知或设置最终 `published_at`，把该字段写入预生成 manifest 会形成不可实现的循环依赖。客户端展示的发布日期只来自稳定 GitHub Release API 的 `published_at`，不影响 Draft 阶段生成和验证 manifest。

## 测试覆盖

- 成功生成并独立验证；
- Draft 尚无 `published_at` 时可以生成，最终 Release 日期与 manifest 独立；
- DMG 篡改；
- 缺少架构；
- Tag/version 不一致；
- 错名或额外输入；
- 输入 DMG symlink；
- 既有输出拒绝覆盖且 sentinel 保留；
- verify 发现额外文件、恶意 URL、symlink checksum/manifest。
- generate 输入和 verify manifest 的 lstat→open 受控交换，确保 outside 内容不被读取或发布。

## 验证命令

```bash
npx vitest run scripts/release/release-contract.test.mjs
npm run check
git diff --check
```

结果：发行工具专项 12/12 通过；全量 25 个测试文件、187 个测试通过；TypeScript、darwin arm64 原生依赖加载及 main/preload/renderer production build 通过；`git diff --check` 通过。
