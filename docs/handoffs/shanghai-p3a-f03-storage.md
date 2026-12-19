# P3a F03 · PG15 隔离运行器与追加存储交接

2026-12-20 · `codex/shanghai-p3a-f03-storage` · [一页小结](../shanghai-p3a-f03-storage-summary.md) · [P3a Task 3](../superpowers/plans/2026-12-18-shanghai-p3a-funds.md) · [P3 设计](../superpowers/specs/2026-12-18-shanghai-p3-finance-design.md)

[#270](https://github.com/yaemart/huacompanion-ai/pull/270) 合入 `318a08d`，[main CI #1382](https://github.com/yaemart/huacompanion-ai/actions/runs/50545059028) 七项成功。已核对该次 main push 的完整 SHA 为 `318a08d3e67a9a3695cb83ae8259026e17756bc9`。F03 从该点独立开发，公共索引由本分支串行整合。PR 的实际提交和两轮 CI 以 GitHub 对应提交记录为准。未合并、未部署。

## 运行与数据边界

- [运行器](../../scripts/test-crm.mjs) 与 [允许列表](../../scripts/lib/finance-target.mjs) 注册 `finance` 聚合及唯一子模式 `finance-storage`。CI 在原七项外新增独立 PG15 作业。原有交付、客服、全新库 modules 与离线备份恢复入口保留。
- 仅运行器注入 `HUA_FINANCE_PURPOSE`（子模式）、`HUA_FINANCE_SOURCE`（ledger）、`HUA_FINANCE_STORAGE_RUN_ID`（本次随机标记）和 `HUA_FINANCE_RESTORE_DB`（恢复目标库名）。无需修改部署环境、.env 或产品开关。禁止手填这些值启用业务。
- [预检](../../tests/helpers/finance-preflight.mjs) 先于迁移及 Payload 导入，核实本机专用目标、角色、库名、数据目录、PG15、库所有者、CRM 注释及交付与财务各自持久归属。环境标记一致仍须通过实际数据库校验。备份副本不带财务写入资格。清理前逐库核对创建时 OID、名称及本次注释，结束后对比库清单。
- [事务](../../src/server/finance/storage.ts) 复用报价与交付的同一事务、既有四把锁及 726286 共享锁。只读路径不设置财务写标记。首尾校验归属，写入标记仅在本事务有效。[交付付款核对](../../src/server/delivery/payment-gate.ts) 遇到财务环境或财务库归属即返回待核实。财务端发现旧演练表拒绝运行。
- [迁移](../../src/migrations/20261220_080000_finance_core.ts) 新增 `finance_events` 与 `finance_receipts`。主体域、主体 ID 和操作键共同唯一，事件关联实际员工或客户账户。复合外键绑定事件、主体、操作键、动作、输入与事实摘要，延迟约束拒绝孤立事件。数据库触发器限制追加，拒绝修改、删除和清空。[隐藏集合](../../src/cms/finance/collections.ts) 拒绝包括 overrideAccess 的直接操作。未授予业务权限，数据库管理员仍须受独立运维控制。
- 后续资金表沿用相同的写保护、受限外键和非空降级保护。迁移前先备份并验证恢复，禁止 schema push。降级仅适用于两表均空的情况，有记录时保留数据、向前修复。集合配置变更后开发进程需重启。无内容、媒体或真实数据迁移。

## 验证记录

Node 24.22.1，PG15。当前工作区的 55443 端口由同仓库另一工作区的专用 CRM 测试实例使用。使用忽略目录内的独立源码副本并关联该实例配套的本机测试目录，保持原端口、角色和实际目录断言。未停止其他进程、未改认证、未复制密钥。日志仅保留本机，未上传原始报告或截图。

- 首次 `node scripts/test-crm.mjs finance-storage` 已完成迁移，撤销实际财务归属后仅靠报价预检仍退出 0，命中 `FIN10 wrong database accepted with matching environment`，专项退出 1，遗留 0。
- [FIN10](../../tests/integration/finance-storage.ts) 及[升级恢复与演练对照](../../tests/helpers/finance-storage-fixture.ts) 完成后，定点与 `node scripts/test-crm.mjs finance` 均通过。缺目的、错角色或目录、错归属及读源混用均拒绝。检查事务末撤销归属、错绑、缺回执和重复键后的全表指纹。验证空库迁移、已填充前版升级、重复迁移、PG15 备份恢复、拒绝非空 down 及本批零遗留。
- `npm run check` 初次因子进程的局部环境覆盖项被声明为完整环境而类型失败，同时影响交付构建。改为部分覆盖后复跑，ESLint 0 错误、439 条既有警告，格式、行宽和类型通过，单测 1,583/1,583，零跳过。
- `node scripts/test-crm.mjs support-handoff` 通过。`node scripts/test-crm.mjs modules` 全新库回归通过。`node scripts/test-crm.mjs delivery` 10 个子模式全部通过，含原演练凭据、HTTP、整单验收和恢复回放。
- 拼错子模式 `finance-typo` 在建库前明确拒绝。核对 116 处本地文档链接。移除新增财务作业后，CI 文件与基线逐字相同。

## 整分支复核

- 首轮 `803d824` 的财务聚合与子任务超时相同，外层中断可能跳过清理。新增[取消回归](../../tests/integration/finance-cancel.mjs)先因缺少信号处理失败。改为异步转发取消信号，子步骤超时 10 分钟，财务聚合为每个子模式保留 25 分钟、额外 60 秒退出宽限。其他模式保持原有宽限。
- 修复后单独测试和 `finance` 聚合都在两个库与私有项目已创建、预检成功后发送真实 SIGTERM。持库进程非零退出，清单核对本批遗留 0，私有目录已移除。该保证不涵盖强制杀进程或断电。
- 延期小项。若首库归属变化或删除失败，运行器会报错停止，另一个仍属本批的库可能遗留。后续可逐库核验、独立清理并汇总异常，归属不明的库必须保留。

## 后续边界

本批只用合成签名测试存储结构和绑定。正式可信身份、签名生成、提交后验签、授权与同键回放分别由 F04、F05 继续完成。F15 完成旧入口拒绝验收前，资金命令仅限专用隔离运行器。不得将演练凭据、测试回执或恢复结果认作到账证明。

用户合并并核实该次 main CI 后，才从最新主线单独开 F04。沿用[平台规划](../planning/shanghai-first-orders/14-provider-platform.md)的经营准备与财务并行安排，F05 后核对企业及混合分单场景，F20 交接分段结算依据。T16–T20 未执行。
