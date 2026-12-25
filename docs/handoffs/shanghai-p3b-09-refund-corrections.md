# P3b-09 · 核退后的补款、反向更正和改约

[中文小结](../shanghai-p3b-09-refund-corrections-summary.md) · [总计划](../superpowers/plans/2026-12-01-shanghai-first-orders.md) · [分批计划](../superpowers/plans/2026-12-23-shanghai-p3b-refunds-settlements.md) · [开发位置](../planning/shanghai-first-orders/13-implementation-position.md) · [排期](../planning/shanghai-first-orders/18-release-roadmap.md)

## 基线和范围

[#307](https://github.com/yaemart/huacompanion-ai/pull/307) 的 `88f58ff` 在 #1572、#1573 各 8/8，无阻塞意见。按指定头提交合并后核实文件树一致。[main #1574](https://github.com/yaemart/huacompanion-ai/actions/runs/51776181784) 8/8 后从 `80322a7c2ef78a0a6ba9894d7405c4b0bfd069fc` 新开 `codex/shanghai-p3b-09-refund-corrections`。本分支串行更新公共索引、总计划、分批计划和第 13、18 章。

## 业务实现

- 沿用原分配、改约签认、履约放行和入款更正校验。未决退付扣覆盖但不能提前补，核退后仍履约才允许补原缺口。验证签减、终止、争议和取消。补款不重置原售后，按原分期上限核算本金。
- 内部 `previewRefund` 核算影响摘要，`refundCommand` 解析已有的两种冲正命令，`reverseOutflow(ctx, scope, cmd)` 接收原事件、理由、唯一来源、摘要、金额币种及证据。只允许按已有签名和影响分类核实一个完整退款分项。原路实际入账事实由虚构库预置。单有申请或驳回不减少已退金额。补款和追回叠加产生的超额单列，未分配余额不会由此增加。溢款退款追回只还原原款溢款。
- 申请和独立复核分别核对权限、自然人、原交易、凭证、版本与余额。入账追加原分类的反向变动、唯一入账交易、供应商与佣金待核、对账来源和签名回执。历史回放按原分项抵减净已退，保留原出款，客户按分项看到 `reversed`。没有自动冲佣、付供应款或解除争议。

## 数据库

新增迁移 `20261225_200000_finance_refund_reversals`。旧交易明细触发器只允许退付出款和代收返还。迁移扩展明细约束并为冲正来源、已批准的原事件设唯一索引，保留出入款共用的交易参考去重。读写检查最新迁移。先在独占虚构库按序迁移，再运行新代码。未写冲正事件时可回退本迁移，有历史则拒绝降级，须保留历史前向修复。未改变环境变量、营业开关或生产数据。

## 验证

Node 24.22.1。定点命令 `node scripts/test-crm.mjs finance-refund-reversal` 首次在未支持的冲正预览返回 403。并发复核发现触发器表别名与 PostgreSQL 的 OLD 记录重名，已更名。补足后追回的算例曾显示 130 元可用，修正后仅 100 元可用、30 元待核。定点重跑通过，含同键丢响应、重复来源、重复参考、撤权、并发、签名损坏、待核写入失败、迁移升降级与含冲正历史的备份恢复。

- `npm run check` 退出 0，单测 1619/1619，格式、行宽、类型通过，ESLint 0 错误、437 警告。
- 经 `node scripts/test-crm.mjs <模式>` 逐项串行跑完 18 组，均退出 0。16 组财务测试逐组报告自有数据库剩余 0，另两组报告已回收。部分既有测试仍有 pg 并发查询弃用警告。
- 模式包括 `finance-refund-reversal`、`finance-refund-attempts`、`finance-refund-holds`、`finance-refund-plan`、`finance-outflow-access`、`finance-outflow-read`、`finance-outflow-storage`、`finance-payments`、`finance-allocate`、`finance-corrections`、`finance-amendment`、`finance-transfer`、`finance-gate`、`finance-read`、`finance-acceptance`、`finance-storage`、`delivery-storage`、`quote-snapshot-acceptance`。

## 独立复核

在 `ad5013e` 上新增客户分项占额断言，复现原退款冲正后账本已无占额、客户分项仍显示占用 3,000 分。改为只统计批准待办、处理中、结果未知、登记待核四种状态。普通退款和溢款退款冲正后均验证占用为零。修正后上述 18 组集成全部重跑通过。

## 后续

仅在隔离测试库验证。部分追回、无法证实的跨渠道差异需人工核对，未启用主动催收、真实支付或 HTTP 操作。未上传原始报告、截图或凭据。待用户决定合并并确认合并提交 main CI 全部通过后进入 P3b-10。G2 与营业验收另行核对。
