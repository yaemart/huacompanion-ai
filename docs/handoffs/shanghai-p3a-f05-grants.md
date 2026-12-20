# P3a F05 资金授权、锁序与回执交接

2026-12-20 · `codex/shanghai-p3a-f05-grants` · [一页小结](../shanghai-p3a-f05-grants-summary.md) · [P3a Task 5](../superpowers/plans/2026-12-18-shanghai-p3a-funds.md) · [P3 设计](../superpowers/specs/2026-12-18-shanghai-p3-finance-design.md)

## 主线与整合范围

[#272](https://github.com/yaemart/huacompanion-ai/pull/272) 合入 `82d4257`，[main #1396](https://github.com/yaemart/huacompanion-ai/actions/runs/50567512127) 8/8。#273 同步该主线后，`482d0fc` 的 [push #1397](https://github.com/yaemart/huacompanion-ai/actions/runs/50567942954) 和 [PR #1398](https://github.com/yaemart/huacompanion-ai/actions/runs/50567947303) 各 8/8。随后 [#273](https://github.com/yaemart/huacompanion-ai/pull/273) 合入 `33090ba676bf093581f8ee9507a83bf403b35b72`，文件树与验证版本一致。[main #1399](https://github.com/yaemart/huacompanion-ai/actions/runs/50570151222) 8/8 后从该点开 F05。本批串行维护公共索引，补 [AI 战略交接](ai-agent-strategy.md)。

## 权限与存储

- [迁移](../../src/migrations/20261220_120000_finance_grants.ts) 新增私有 SQL 表 finance_roster、finance_grants 和 finance_grant_audits。仅追加，未注册 CMS 或 HTTP。空名册默认拒绝，只有隔离夹具预置管理员与名册。普通管理员和财务角色均无默认授权。授权管理须按独立名册核对，不能由业务命令自行设立首任管理员。
- [授权](../../src/server/finance/grants.ts) 逐账号核对人员 UUID、团队、主体、服务单和有效期。拒绝全单通配。绑定从版本 0 开始，员工授权版本按绑定累计，客户授权按客户与服务单累计。换键重复覆盖同一权限和时段会冲突。付款核实、纠错审核与条款批准须提供受信原事实中的经办员工 ID，按自然人排除本人。实际审批及核款在后批接入。
- [基础查看](../../src/server/customer/access-auth.ts) 沿用已切换的客户授权和当前账号状态，绑定当时有效的查看来源集合。至少一个原来源仍有效才能使用，补发新来源不能复活旧能力。客户原生会话每次重验。仅授予能力，不写付款或转款事实。
- [命令](../../src/server/finance/commands.ts) 仅开放内部人员绑定、员工及客户授权与撤销。[事务](../../src/server/finance/transaction.ts) 复用 F03 的交付和报价外层锁序。只读走共享锁。子命令只接收现有事务上下文。先验身份与范围，同键同文在仍有权时回放，异文 409，撤销或失去查看来源后原授权回执 404。
- [签名](../../src/server/finance/receipts.ts) 绑定员工、事件、规范化输入、结果和数据库事实摘要。授权事实、审计、事件和回执同事务，提交后独立只读复查。已登记的未来授权允许管理员查回执，生效前不能用。无法证实时返回 503 和 `commit-unknown`，只准核对原键。
- 无新环境变量、依赖或线上配置。继续禁用 schema push。升级前备份并核实恢复，存在名册或授权历史时禁止降级。未部署、未创建真实人员、未调用外部服务。迁移和测试仅用仓库运行器的独立随机 PG15 虚构库。

## 本地证据

- Node 24.22.1。[定点 FIN01／08](../../tests/integration/finance-grants.ts) 首次失败是新名册、授权表均不存在。并发检查改在外层发起独立连接，保留拒绝嵌套事务的限制。测试复现并修复未来授权误报结果未知、缺原经办人仍可复核和换键重复授权。新增外键后将 F03、F04 的清表拒绝用例补齐关联表，仍验证原触发器拒绝。
- 本地使用同仓库的专用 PG15 测试实例。定点与聚合同时运行时，另一组临时库退出会使实例清单比对失败。保留原保护，改为逐组串行。原始日志仅存本机忽略目录，未上传。
- `node scripts/test-crm.mjs finance-grants` 及 `node scripts/test-crm.mjs finance` 串行退出 0。包含同邮箱、同人多账号、跨团队和收款主体、换键重叠、两种 PG 锁等待顺序、实际提交后丢响应、独立读取不可用再查原键、损坏签名、审计失败整笔回滚、撤销再授不复活。空库和已填充前版升级、重复迁移、拒绝非空降级、备份恢复通过。财务各模式本轮随机库残留均为零。
- 同一运行器的 `customer-access-core`、`quote-snapshot-core`、`delivery-storage`、`staff-session-race` 依次退出 0。`npm run check` 通过，ESLint 零错误、439 条既有警告，Prettier、1,666 个文件行宽、TypeScript 和 1,583/1,583 单测通过，无跳过。未在本机跑全站浏览器验收。

## 独立评审复测

首版 `304049f` 的三项问题均先用隔离库复现，再修正。

1. 停用员工无法撤权，原命令返回 404。现允许同团队的授权管理员撤销其已核实绑定下的权限。停用时仍不能授予，复职重新登录也不能使用已撤销权限。
2. 双角色员工能拿到不改变实际管理权的 `manage-grants` 回执。管理权只由独立名册确定，命令一律拒绝转授，避免签发无效凭据。
3. 从原生报价事务直接传入交付上下文时，原写入触发器因缺少事务标记拒绝。现在先校验实际归属，在同一连接设置事务内标记，写后复核。测试在子命令完成后中止外层报价，确认绑定和财务各表行数不变、原键无回执。此路径的提交及提交后核对归外层调用者，本批未接入实际报价命令。

## 后续

本批不改变真实开关或营业状态。由用户决定合并。核实 F05 合并提交自己的 main CI 后，按[整体计划](../superpowers/plans/2026-12-01-shanghai-first-orders.md)核对双企业、个人自费、原服务商退出和 A02 草稿交接。隔离权限测试不能替代该整单核对。F06 再实现付款计划冻结、联合摘要与独立批准，未在本批提前接入。
