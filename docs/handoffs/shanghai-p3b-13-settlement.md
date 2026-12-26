# P3b-13 到期、部分结算、争议与追偿

2026-12-26 · `codex/shanghai-p3b-13-settlement` · [中文小结](../shanghai-p3b-13-settlement-summary.md) · [分批计划](../superpowers/plans/2026-12-23-shanghai-p3b-refunds-settlements.md)

## 基线和整合顺序

[#311](https://github.com/yaemart/huacompanion-ai/pull/311) 的 `5371ae8` 两轮 CI 各 8/8。合入 `a24e0af54640d5044cd5b207ae4e93d7a4477194` 后核实 [main CI #1594](https://github.com/yaemart/huacompanion-ai/actions/runs/51878185966) 8/8，核对主线树一致后才开本分支。本批串行维护总计划、分批计划、第 13、18 章和公共索引。

## 本批处理

- `settlementPosition` 从签名流水重建单笔应付，区分草拟、批准未到期、到期、部分结算和结清，分别给出已付、占额、净冻结、可结与追偿差额。按最小货币单位从低到高分配未占用的区间，取消后释放原区间，保留其他记录的位置。
- `approveSettlement` 在共用写锁内核对授权、申请摘要、应付版本、分配、到期日及期限，按应付编号逐项核对，整批成功才记账。仅华伴付款方，同单、同受益人、同币种。代收保留原分配和划付授权检查，共用 J、S 及原路返还逻辑。
- `settlementChain` 复用启动、未知、登记、核实和确败流程。新执行复核占用及审批授权。退款先获批时暂停受影响的新启动，已启动的真实结果仍能核实。退款及代收保持原账户校验，华伴自有义务由私有出款证据核对账户、分配、参考号及总额。
- `reviewPayable` 对原应付按区间登记争议。独立复核须有对应私有凭据，明确解除或冲减。仅供应服务可按复核区间冲减并追加调整。佣金、代收继续走各自来源，不开放任意人工调账。解冻不恢复受影响的原任务，追偿不抵其他款。

## 验收

`node scripts/test-crm.mjs finance-settlement` 初跑确认 T18 两名服务商的 100 元及 240 元依据后，因结算模块缺失退出 1。补齐后发现解冻曾连带阻止未争议的 80 元执行，复现 409 后按占用区间修正。定点、代收和佣金回归均退出 0。

- T12、T18 验证乙 240 已付 100、争议 60 后可结 80。另案 500 已付 300，处理中 120 时可结 80。争议与未知占款重叠不重复扣，确认失败后冲减 250，应追偿 50、可结 0。800 元一笔出款分摊 300 和 500。
- T30 本批覆盖不同人员复核、证据错配拒绝、争议解除后受影响任务失效。另验混单、异受益人、错币、重复分配、未到期、旧版本、出款合计不符、审计失败、签名损坏、丢响应、原键重试、撤权和 PG15 恢复。
- 两连接分别验证退款先获批阻止旧任务、结算先启动后仍可核实。出款参考号不能同时用作退款。退款后伙伴已付 80、应计 75，单列追偿 5。

`npm run check` 退出 0。ESLint 0 错误、437 警告，格式、源码检查、类型检查通过，单元测试 1623/1623。按 `node scripts/test-crm.mjs <模式>` 串行运行以下 23 组，全部退出 0，21 组资金测试均报告自有库剩余 0。

`finance-settlement`、`finance-commission`、`finance-remittance`、`finance-supplier-payable`、`finance-outflow-access`、`finance-outflow-read`、`finance-outflow-storage`、`finance-refund-reversal`、`finance-refund-attempts`、`finance-refund-holds`、`finance-refund-plan`、`finance-allocate`、`finance-corrections`、`finance-amendment`、`finance-transfer`、`finance-gate`、`finance-acceptance`、`finance-storage`、`finance-grants`、`delivery-storage`、`quote-snapshot-acceptance`、`finance-payments`、`finance-restore`。

## 分支复核与修正

独立复核提出四项问题，都先在隔离库复现再修正。

- 应付批准后又录入覆盖该时段的验收争议，原先仍能申请结算，争议解除后旧任务也可启动。现在重验原验收依据，签入交付决定序号和最近一次重叠争议事件。定点使用后补的供应验收争议，未单独模拟客户界面操作。
- 两笔代收同受益人、同目标账户但原商户账户分别为 7 和 8，原先可以合并、后续却无法用一张出款凭证核实。现在申请、审批、启动均检查原渠道和商户账户。同一账户的两笔各 10 元已验证合并出款，J 归零、S 为 20 元。
- 代收 100 元，40 元结果未知时协议到期，原先余额查询返回 409。现在仍可核对占额，可新增划付为零。到期后仍能核实已启动的 40 元，实付保留。
- 两笔各 40 元的旧申请都能使用首次占额前的快照。现在核对申请后的占用、释放、核实及返还事件，第二笔旧申请须重提。保留代收分配本身的版本供原路返还使用。

修正后重跑 `npm run check` 及上述 23 组集成，均退出 0，测试数量和清理结果与前述一致。测试辅助代码同步收紧了目标账户 UUID 的类型。

## 未开放范围和下一步

使用 Node 24.22.1 与本机 PG15 独占隔离测试库。复用已有表和命令，无新增迁移，无 CMS 或环境变量变更。没有使用真实凭证、发起渠道出款、执行追偿、部署或开放营业。内部计算未接外部页面，T30 的质量复训和门户仍按后续排期。无截图，原始日志仅留在本机忽略目录 `.local/p3b13-*.log`。

P3b 已合并 12/18，本批待合并，提交与云端检查见 PR。用户决定合并且该提交 main CI 全过后才开 P3b-14。G2 未完成。
