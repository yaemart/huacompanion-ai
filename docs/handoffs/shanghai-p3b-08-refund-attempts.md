# P3b-08 · 原路尝试、结果未知和独立核实

[一页小结](../shanghai-p3b-08-refund-attempts-summary.md) · [总计划](../superpowers/plans/2026-12-01-shanghai-first-orders.md) · [分批计划](../superpowers/plans/2026-12-23-shanghai-p3b-refunds-settlements.md) · [合并证据](../planning/shanghai-first-orders/13-implementation-position.md) · [排期](../planning/shanghai-first-orders/18-release-roadmap.md)

## 基线与分工

[#306](https://github.com/yaemart/huacompanion-ai/pull/306) 的 `0bd6ca5` 分支 #1567 备份单项重跑后 8/8，PR #1568 首轮 8/8。按用户决定以指定头提交合入 `76cd2ba`，核对树相同。[main #1569](https://github.com/yaemart/huacompanion-ai/actions/runs/51676819222) 8/8 后从 `76cd2badfe7d6f6640392748e735d60745baa1fd` 开出 `codex/shanghai-p3b-08-refund-attempts`。本分支串行更新两个公共索引、总计划、分批计划和第 13、18 章。

## 业务与实现

- 继续由内部 `refundCommand` 严格解析，沿用 P3b-05 逐动作授权及自然人分工。确认客户授权、独立审批和原付款分配仍有效后，`startAttempt` 一次提交唯一处理记录。无尝试不能登记，有尝试不能撤销或换号。提交无响应时，`readRefundAttempt` 先按原操作键核对签名回执和当前权限，再返回原尝试状态，不产生写入。
- `resolveAttempt` 区分渠道未知、成功登记待核、核实及确证未执行。客户按分项查看状态，不展示凭据、尝试键或渠道参考。未取得明确结果继续占 H。仅接受同单已受控的非客户私有事实，须与原交易渠道及账户、收款主体、分项、原路、金额币种、时间和尝试一致。参考号仅用已支持的虚构渠道规则规范化，覆盖待核记录和历史核实交易。失败凭据须明确表明原尝试未执行。已登记成功后遇到矛盾凭证，不能直接按失败释放。
- 成功时 H 转 R。核实交易、收入调整或押金／代收／直收／溢款分类变动、供应与佣金待核来源、对账来源和签名回执同事务写入。复用既有退付表，变动存入签名头，待核行也进入验签范围。版本 1 表示待核来源格式，不指定费率。尚未启用真实冲佣或供应付款。
- 只拦截新的处理动作。已开始的尝试仍能凭证据独立核实，保留原争议。当前按同一原合同行检查全部相关原款，未决差异可能推迟该行其他退款。退款与结算可共用退付写入和签名机制，此批只放开隔离库退款。

## 验证过程

- Node 24.22.1。定点 `node scripts/test-crm.mjs finance-refund-attempts` 首次在开始尝试处返回 403。增加内部处理路径后，先复现同一来源行只冻结一笔时另一笔仍能开始，再将启动和审批统一到原行核对。最终定点退出 0，随机测试库剩余 0。初次类型检查发现查询结果类型未收窄，已修正。
- 双连接争用、同键回执、改键重发、提交丢响应、新 Node 进程重读未知尝试、审批后撤执行权、本人核实、账户与时间错误、重复规范参考、坏签名和待核写入失败回滚、溢款与争议均有定点断言。FIN05／T10 覆盖 400 元未知或核实后余 150 元，明确未执行后恢复 550 元。两笔先后核实后累计退 700 元、保留 300 元，原付款未分配余额不增加。
- `npm run check` 退出 0。格式、源码、类型检查和单测 1619/1619 通过，ESLint 0 错误、437 警告。另按同一 PG15 入口逐项运行 `finance-refund-holds`、`finance-refund-plan`、`finance-outflow-access`、`finance-outflow-read`、`finance-outflow-storage`、`finance-payments`、`finance-allocate`、`finance-corrections`、`finance-amendment`、`finance-transfer`、`finance-gate`、`finance-read`、`finance-acceptance`，13 组退出 0，各剩余 0 库。既有回归中仍有 pg 客户端并发查询弃用警告。

## 后续

无数据库迁移、环境变量或营业开关变化。使用本机已核实的独占 PG15，库由测试脚本创建和回收。未上传截图、原始报告或凭证。项目内没有真实渠道调用、自动重试、客户执行按钮或线上放行。当前财务事实来自受控虚构库。真实渠道规则、服务商结算、冲佣、G2 和上线验收后续单列。待用户决定合并并确认该提交 main CI 全部通过，再开 P3b-09。
