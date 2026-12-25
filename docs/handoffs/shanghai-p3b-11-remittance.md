# P3b-11 代收划付与客户退款共用上限

2026-12-26，分支 `codex/shanghai-p3b-11-remittance`，串行整合总计划、第 13、18 章和公共索引。[中文小结](../shanghai-p3b-11-remittance-summary.md) · [分批计划](../superpowers/plans/2026-12-23-shanghai-p3b-refunds-settlements.md)。

## 基线

[#309](https://github.com/yaemart/huacompanion-ai/pull/309) 的 `461d647` 两轮 CI 各 8/8 通过。合入 `49b0a067501948ac7d42e9110b1fb997409a29de` 后核对 [main CI #1584](https://github.com/yaemart/huacompanion-ai/actions/runs/51842019681) 8/8，确认主线树一致才开本分支。

## 实施

- 沿用 `commands.ts` 导出的内部 `payableCommand`。划付协议的签验范围包括当前付款条款、付款及分配版本、受益人、收款目的地、有效期、金额、币种和到期时间。普通服务款、直收款、无协议或不能核实受益人的来源不得生成代收应付。新协议字段随原命令封存，兼容旧只读样本。
- `reserveRemittance(ctx, scope, cmd)` 接收完整的已解析命令，保留分配版本、提报摘要、授权及幂等键。当前只允许单一代收来源。批准事件及其分摊就是占额，P3b-13 整合多项结算时必须在同一事务内复用核验，不能另记一次占额。
- `readBalances` 在共用写锁下依序锁定原分配、转分贷方和退付历史。使用原有 `coverage`、退款审批和转分可用额算法。可划金额同时受应付余量、该分配扣除已退及占用后的余额、分期可用额限制。执行前重验，结果未知继续占额，已划净额不再减少客户付款覆盖。
- 返还只认对应原划付、分配及受益账户、同渠道同商户的已结算入款证据。复核人独立验明后逐笔冲减，防止重复使用交易或超额返还。直收按原机构核实外部退款。内部 `directReceiptReview` 仅返回外部收款或人工核查分类，不自动判违规或发起外部联系。

## 运行边界

复用现有 PG15 表、签名和交易唯一约束，无新增迁移，未修改环境变量、依赖或 CI 时限。仅限独占隔离库，协议及渠道事实均由虚构夹具提供。未接生产签发、银行、真实汇款、垫付、运营界面或自动重试。无依据的私人收款尚未接人工队列。未部署。

## 验证

定点 `node scripts/test-crm.mjs finance-remittance` 先建真实测试分配和已同意的退款方案，初始缺少划付支持，缺协议旧入口返回 403。补齐单源审批后，取消再开及机构直收核对分别在旧入口和缺少分类函数处失败，修正后通过。两连接正反竞争覆盖先划 80 剩 20、先退 50 剩 50。另测撤销重批、结果未知、原路返还 30 后退 50、异文同键、丢响应、撤权、写回执失败、签名损坏、T27 外部直收及退款、PG15 备份恢复。

按 `node scripts/test-crm.mjs <模式>` 串行运行以下 21 组。

`finance-remittance`、`finance-supplier-payable`、`finance-outflow-access`、`finance-outflow-read`、`finance-outflow-storage`、`finance-refund-reversal`、`finance-refund-attempts`、`finance-refund-holds`、`finance-refund-plan`、`finance-allocate`、`finance-corrections`、`finance-amendment`、`finance-transfer`、`finance-gate`、`finance-acceptance`、`finance-storage`、`finance-grants`、`delivery-storage`、`quote-snapshot-acceptance`、`finance-payments`、`finance-restore`。

Node 24.22.1，`npm run check` 退出 0，格式、行宽、类型通过，单测 1619/1619，ESLint 0 错误、437 警告。首轮及补齐转分行锁、到期和账户回归后的完整复跑均为 21 组退出 0，19 组财务逐组报告自有库剩余 0，另两组报告已回收。部分回归保留 pg 并发查询弃用警告。日志仅在本机忽略目录，未上传截图或原始报告。

## 独立复核

复现并修正三项问题。初版在改约保留了原代收行时仍因整单摘要变更而拒绝划付，现回查最初签验的条款和其后每个版本，要求代收行完全一致且分配未关闭。人为延迟写入时曾出现跨截止后仍能启动的情况，现按协议及批准两者的较早截止时间，在写入回执时用数据库时间复验，过期整笔回滚。

已划 80 元后申请退 50 元，初版拒绝预览且未留新申请。现允许登记尚待受益人返还的退款需求，不放宽提案、同意、审批或执行额度。`remittanceGaps` 从签名流水推导每个申请的差额和对应原划付，多个申请不能累加作为新权益。原同意方案和新申请均可查到 30 元差额，返还只登记时仍为 30 元，核实后为 0。三项定点通过，完整复跑 21 组均退出 0。

## 下一步

提交、分支及 PR 两轮 CI 以本批 PR 最新记录为准。用户决定合并且该提交 main CI 全过后再开 P3b-12，按已核来源计算伙伴佣金调整。G2 尚未完成。
