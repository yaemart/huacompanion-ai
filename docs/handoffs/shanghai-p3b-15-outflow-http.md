# P3b-15 原生接口及提交结果恢复交接

2026-12-26 · `codex/shanghai-p3b-15-outflow-http` · [一页小结](../shanghai-p3b-15-outflow-http-summary.md) · [分批计划](../superpowers/plans/2026-12-23-shanghai-p3b-refunds-settlements.md#task-15-p3b-15-原生接口及提交结果恢复)

## 顺序

[#313](https://github.com/yaemart/huacompanion-ai/pull/313) 最终提交 `eee8faa` 两轮合计 16/16。合入 `897e8236baca55dd5dc36eb5c9fb43a2d612dc07` 后核实 [main CI #1604](https://github.com/yaemart/huacompanion-ai/actions/runs/51924279593) 8/8，确认合并树一致，再从该提交开分支。本批串行整合公共索引、总计划、分批计划、第 13 章及第 18 章。

## 原生接口

- 原有员工和客户资金入口用 `finance-outflow-v1` 分派至退款或应付服务。沿用原生会话、同源约束、实际隔离库校验、逐动作授权、事务、签名和重放规则。旧协议及历史摘要不变。客户只接收申请和同意两种动作的动作名、原键与结果码。
- 浏览器只提交严格解析的意图，不能自行签发退款评估、核实依据或授权。缺受信评估时拒绝形成方案。未新增外部入口。写入、回执和尝试查询均不缓存，其他方法显式拒绝。
- 先按当前身份和原操作键定位流水并复核签名及现有权限。员工原入口为 `/api/business/finance`，客户原入口为 `/api/business/customer/finance`。均以 `GET <入口>/receipt?operationKey=<原键>` 查最小回执。核对出款原文时用头 `X-Finance-Intent-Digest` 传 `digestOutflow(parseOutflow(原命令))`。仅按键查询的回执不能证明待核正文一致。
- 员工查询执行状态在同一回执接口加 `view=attempt`，须提供原启动命令的摘要。服务端先核原启动回执，再沿同一次尝试读取状态。仅返回回执、尝试键和状态，不允许将查证转为新指令。客户沿用本人已授权的退款概览。
- 400 表示请求格式错误，超长沿用 413。401 表示身份失效，403 表示动作不允许，404 表示记录不可见，409 表示内容或版本冲突，503 表示无法可靠核实。仅提交结果不明才附 `commit-unknown`。已登记的渠道 `unknown` 是业务状态，仍须核实。不得把空查、超时或异常当成未出款，无法可靠恢复时交人工核对，禁止自动重发。

## 验证

- `node scripts/test-crm.mjs finance-outflow-http` 初跑退出 1，合法的客户退款申请被旧入口拒绝。接入后验证提交时隔离库标记丢失、恢复标记后重启、注销会话、撤权、跨客户和跨域访问、同键异文、无回执、写回执失败回滚、签名损坏。结算测试收到响应头后丢弃响应体，重启服务查证。退款和结算均验证同次启动只产生一笔尝试。
- CMS 禁用端点按 Payload 实现返回 501。修正原先误期望 403/404 的断言，保留本地展开拒绝和敏感值检查。原分配恢复测试明确断言仍收旧协议回执。另复现查执行状态时只凭原键即成功，补充原文摘要检查，缺摘要或摘要不一致分别拒绝。定点最终退出 0。
- `npm run check` 退出 0，ESLint 0 错误、437 警告，格式、源码和类型检查通过，单元 1623/1623。以下 31 组按 `node scripts/test-crm.mjs <模式>` 串行运行，全部退出 0，每组自有库剩余 0。

`finance-outflow-http`、`finance-http`、`finance-storage`、`finance-identity`、`finance-grants`、`finance-terms`、`finance-confirm`、`finance-payments`、`finance-allocate`、`finance-corrections`、`finance-amendment`、`finance-transfer`、`finance-gate`、`finance-read`、`finance-staff-ui`、`finance-desk`、`finance-customer-ui`、`finance-restore`、`finance-acceptance`、`finance-outflow-storage`、`finance-outflow-read`、`finance-outflow-access`、`finance-refund-plan`、`finance-refund-holds`、`finance-refund-attempts`、`finance-refund-reversal`、`finance-supplier-payable`、`finance-remittance`、`finance-commission`、`finance-settlement`、`finance-outflow-day`。

## 独立审查与修正

首版 `4978953` 分支与 PR 两轮 CI 各 8/8。独立审查后补入三条真实 HTTP 断言。初跑返回 400、409、409，复现原退款方案缺评估无法重放、退款和结算撤权后先报跨动作冲突。修正后返回 200、404、404，定点退出 0。

- 仅对已签发的同键同文方案，按原员工当前权限核实原事件和回执，再从签名记录取回原评估复核。显式提供的受信评估仍须一致，首次创建不接受浏览器代填评估。
- 退款和结算先核实原动作当前可读，再检查新动作和原文摘要。仍有权时跨动作返回 409，撤权后统一 404。
- 修正后重跑上述 31 组，全部退出 0，31 组自有库剩余均为 0。

## 边界与接续

使用 Node 24.22.1 和本机 PG15 独占随机测试库，未修改环境变量、CMS 映射、实际业务库或数据库结构，无新增迁移。没有连接真实渠道、发起转账、部署或开放营业。未上传截图和原始日志，运行日志留在忽略目录 `.local/p3b15-*.log`。

P3b 主线已合并 14/18，本批待用户决定合并。提交及云端检查见 PR。核实合并提交 main CI 全绿后才接 P3b-16 员工处理与财务复核。G2 未完成。
