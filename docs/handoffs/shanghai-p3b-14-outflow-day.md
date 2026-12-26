# P3b-14 每日核对与授权查询交接

2026-12-26 · `codex/shanghai-p3b-14-outflow-day` · [中文小结](../shanghai-p3b-14-outflow-day-summary.md) · [实施计划](../superpowers/plans/2026-12-23-shanghai-p3b-refunds-settlements.md#task-14-p3b-14-每日核对和授权查询)

## 基线与顺序

[#312](https://github.com/yaemart/huacompanion-ai/pull/312) 头提交 `332ae03` 两轮 CI 合计 16/16。合入 `17ab3a090a8b05ce58d2623106d37e06ef6fe487` 后核实 [main CI #1599](https://github.com/yaemart/huacompanion-ai/actions/runs/51899942805) 8/8，再从该提交开本分支。本批串行维护公共索引、总计划、分批计划及第 13、18 章。

## 复核规则

- `dailyReport` 先分服务单、实际主体、商户账户、渠道、币种及上海经营日，再用方向和规范化参考逐笔匹配，旧渠道行缺方向按原入款解释。核对金额和时刻，保留 UTC、对账单原偏移和入账日。出款与返还分列，不抵服务收入，不修改 B15。
- `outflowDay` 沿签名事件回查原付款或结算分摊。未核登记有差异标记，核实后替代登记。同笔多项结算只匹配一条渠道流水。结果未知及处理中的尝试、应付状态按主体和币种列示，不计入选定账户的当日现金。
- `reconcile` 按截止事件和摘要重算。新版本签入范围、前版、复核人和期限。沿用复核人负责、24 小时处理。旧版本保留，按各范围最新版冻结关联付款和应付，阻止受影响的新结算及启动，已启动的核实仍可处理。
- `readFinance` 按授权范围查分类、来源或差异后计数分页。凭证另需查阅授权，写入审计失败则不返回。按受益人形成的 `statement` 仅列经营日、币种、类别、方向和金额，不可外发整个员工视图。客户沿用本人的退款目的地白名单，仅增核实和冲正金额。未开外部登录。

## 环境与迁移

Node 24.22.1，PG15 自有随机测试库。先迁移 `20261226_143000_finance_outflow_day` 并登记版本，缺表或版本不符拒绝资金读写。供应款和佣金未必有关联入款，新增只追加的 `finance_outflow_reads`，按员工、服务单、事件、凭证和时间留痕。空表降级再升级已验证。已有审计或新版报表时拒绝回退，保留账本按恢复流程核对。未改环境变量、CMS 或实际业务库。

## 验证

`node scripts/test-crm.mjs finance-outflow-day` 首跑因缺少未知出款分组退出 1。补齐后退出 0。覆盖跨日补录、同参考不同方向、重复及缺失、金额不符、两个连接竞争同一版本、同键重取与异文拒绝、代收返还、佣金冻结及解冻、退款冲正、越权与撤权、查阅审计失败和报表损坏。首次项目检查遇总计划表格格式告警，格式化后复跑通过。

旧库升级初次因资金表计数 44 与原期望 43 不同退出 1。把新表纳入空表、缺表和整组禁止清空校验，沿用原受保护断言。自动审批超时一次，重试后完成。前 12 组及从升级测试起重跑的 17 组共 29 组全部通过，27 个资金模式均报告自有库剩余 0。按 `node scripts/test-crm.mjs <模式>` 串行运行以下模式。

`finance-outflow-day`、`finance-read`、`finance-desk`、`finance-http`、`finance-customer-ui`、`finance-staff-ui`、`finance-settlement`、`finance-commission`、`finance-remittance`、`finance-supplier-payable`、`finance-outflow-access`、`finance-outflow-read`、`finance-outflow-storage`、`finance-refund-reversal`、`finance-refund-attempts`、`finance-refund-holds`、`finance-refund-plan`、`finance-allocate`、`finance-corrections`、`finance-amendment`、`finance-transfer`、`finance-gate`、`finance-acceptance`、`finance-storage`、`finance-grants`、`delivery-storage`、`quote-snapshot-acceptance`、`finance-payments`、`finance-restore`。

`npm run check` 退出 0，ESLint 0 错误、437 警告，格式、源码检查、类型检查通过，单元测试 1623/1623。未上传截图或原始日志，日志保留在本机忽略目录 `.local/p3b14-*.log`。

## 分支复核与修正

首版 `0d744c2` 两轮 CI 各 8/8。独立审查发现三处问题。追加断言后定点退出 1，复现未启动结算和跨日核实的截止事件落后、缺净应付、退款沿原付款号标成入款。修正后定点退出 0。

- 应付快照同时纳入应付链、占额变化和调整事件。跨日核实更新累计已付，仍不计入另一日的现金。
- 原佣金 80 元，服务退款 50 元后净应付 75 元。日结并列原额、调整后金额、已付、占额、争议和待追回。
- 原有员工日结确认页展示出入方向、原付款关联、当前应付与未知状态。浏览器验证同参考的出款渠道记录可与入款区分。未新增 HTTP 路由。

修正后再次串行运行上述 29 组，全部退出 0，27 个资金模式自有库剩余均为 0。`npm run check` 再次通过，单元 1623/1623，ESLint 警告数不变。

## 交接

本批待用户决定合并，提交和两轮云端验证见 PR。主线已合并 13/18，G2 尚未完成。未部署、未接真实渠道或外部资金操作，未做真实营业验收。合并提交的 main CI 全通过后才接 P3b-15 原生接口及提交结果恢复。
