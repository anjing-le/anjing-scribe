# 技术债与历史背景登记

更新时间：2026-08-05

| ID | Observation | Classification | Evidence | Unknown History | Current Risk | Compatibility Target | Temporary Decision | Exit Criteria | Status |
|---|---|---|---|---|---|---|---|---|---|
| TD-001 | v0.1 约 1.9 万行集中在一个实现提交 | Unknown Cause | `12974f3`、架构审计 F-08 | 无法还原各局部决策的演变原因 | 回归定位和局部回滚成本高 | 保留已验证的外部行为 | 从当前基线开始按里程碑提交，不重写共享历史 | 关键决策有记录，后续提交边界可独立验证 | Repayment In Progress |
| TD-002 | Windows 原子覆盖和占用文件语义未验证 | External Constraint | 架构审计 F-01、`src/main/atomic-file.ts` | 尚无 Windows 真机运行历史 | 未来可能影响正文、恢复、设置和更新状态 | macOS 当前原子写入行为 | 本阶段保持实现，不以条件分支猜测 Windows 行为 | Windows/NTFS 覆盖、占用、崩溃和权限测试通过 | Needs Investigation |
| TD-003 | macOS 判断、窗口、快捷键和平台文案散落 | Technical Debt | 架构审计 F-02、阶段 1 平台验证 | 无 | Windows 接入会复制业务分支 | 保持现有 macOS 体验 | 已引入最小 `PlatformCapabilities`；窗口与权限适配随 Windows 阶段继续收口 | Renderer 和业务不再依赖散落的 macOS 字符串与平台判断 | Repayment In Progress |
| TD-004 | 更新和发行领域不存在 | Technical Debt | 架构审计 F-03、OTA 审计、阶段 2/3 验证 | 无 | 检查与下载闭环已完成，发行流水线仍缺失 | 不影响当前离线写作 | 已建立 UpdateService、受控 IPC 与校验下载；阶段 4 建立发行契约 | 状态机、Release fixture、下载校验和失败恢复测试通过 | Repaid |
| TD-005 | 多份恢复稿只展示最新一份 | Temporary Patch | 架构审计 F-04、`App.tsx` | 不清楚为何首版仅处理一份 | 合法恢复稿对用户不可发现 | 不删除现有恢复文件 | 与平台/OTA 分离，安排恢复中心专项 | 用户可逐份查看、接受或丢弃，损坏快照非破坏隔离 | Repayment Planned |
| TD-006 | deprecated API 仍有真实调用方 | Historical Compatibility | 架构审计 F-05、`useVoiceInput.ts` | 不清楚唯一实现提交为何同时引入新旧 API | 扩大桥接面和测试矩阵 | 保留当前语音行为 | 先迁移到 canonical `voice` API，再删除别名 | 无调用方、类型检查及语音测试通过 | Compatibility Isolated |
| TD-007 | main 服务直接绑定部分 Electron UI 对象 | Technical Debt | 架构审计 F-06 | 无 | 平台选择器和安装器可能继续耦合 | 保留现有文件选择体验 | 新增 OTA 时只提取所需窄接口，不做无边界重构 | 平台外部打开器/选择器可独立测试 | Repayment Planned |
| TD-008 | 损坏设置静默回默认值 | Intentional Design | 架构审计 F-07 | 缺少明确的产品恢复决策 | 用户可能误以为设置或密钥消失 | 应用必须仍能启动 | 保留损坏文件并增加可恢复提示 | schema 迁移、损坏保全和回滚测试通过 | Confirmed to Preserve |
| TD-009 | 未签名 macOS 无法可靠原地自动安装 | External Constraint | OTA 审计及 Electron 官方限制 | 无 | 安装体验较弱，不能承诺静默 OTA | 用户自主下载和手动替换 | 使用检查、说明、下载、SHA-256 校验和手动安装适配器 | 若未来获得签名能力，独立验收后替换安装适配器 | Compatibility Isolated |
| TD-010 | SHA-256 不能独立证明发布者身份 | External Constraint | OTA 审计 | 是否采用独立 manifest 签名尚未决定 | 仓库发布权限失陷时包与哈希可同时被替换 | 首版只承诺文件一致性 | 文案禁止声称“开发者身份已验证” | 引入离线密钥签名的 manifest 并完成轮换/恢复设计 | Repayment Planned |
| TD-011 | 路径身份检查到 path syscall 仍有同 UID 极窄竞态 | External Constraint | Stage 3 下载审计 | Node/Electron 当前无直接 dirfd/openat 或非路径式 `shell.openPath` | 同 UID 恶意进程可尝试精确竞速替换目录项；同 UID 本已能访问用户文件 | 私有 `0700` 目录、随机 part 名、逐操作目录身份校验、`O_NOFOLLOW` 与 dev/inode 绑定 | 获得安全 dirfd 系统调用封装或非路径式打开 API，并通过目录交换测试 | Compatibility Isolated |
| TD-012 | GitHub 双架构与 Draft Release 尚未真实演练 | External Constraint | Stage 4 CI 验证 | 真实 runner 配额、未签名 DMG 与原生 ASR 打包结果尚无证据 | 静态正确不代表公开发行链可用 | 工作流保持 Draft-only，正式发布前人工门禁 | 两架构 runner、DMG、artifact 聚合、manifest 和 Draft 创建演练全部通过 | Needs Investigation |

状态值沿用项目治理约定：Needs Investigation、Awaiting Historical Context、Confirmed to Preserve、Compatibility Isolated、Repayment Planned、Repayment In Progress、Repaid、No Longer Applicable。
