# P3a F07 联合签认与存量补签交接

2026-12-20 · `codex/shanghai-p3a-f07-confirm` · [一页小结](../shanghai-p3a-f07-confirm-summary.md) · [Task 7](../superpowers/plans/2026-12-18-shanghai-p3a-funds.md) · [当前实施位置](../planning/shanghai-first-orders/13-implementation-position.md)

## 合并与兼容性

1. [#275](https://github.com/yaemart/huacompanion-ai/pull/275) 合入 `0812f59`，[main #1411](https://github.com/yaemart/huacompanion-ai/actions/runs/50585369936) 8/8。第 16 章的九项运营计划与 T21–T32 保留，未新增经营权限。
2. 将该主线合入 F06，复核六份文档、四类场景、原验收项与资金开发顺序。重新运行 check 和 finance-terms。组合提交 `79d44f9` 的 [push #1412](https://github.com/yaemart/huacompanion-ai/actions/runs/50588194840) 与 [PR #1413](https://github.com/yaemart/huacompanion-ai/actions/runs/50588198368) 各 8/8 后合并 [#276](https://github.com/yaemart/huacompanion-ai/pull/276)。
3. `acba379` 的 [main #1414](https://github.com/yaemart/huacompanion-ai/actions/runs/50591173486) 8/8 后独立开 F07。本分支串行更新交接、进度、阶段位置和计划。F08 等 F07 经用户决定合并且新 main CI 全过后另开。

## 数据与事务

- [原生确认](../../src/server/customer/quote-v3-confirm.ts)先核历史回执。新写入由服务端标记选择协议，未登记单仍走原协议。受管新报价必须明确同意联合摘要和审批封套，重验原生会话、单据确认权、独立审批人和当前版本。[签认](../../src/server/finance/sign.ts)使用同一事务内的原确认凭据。报价确认、双方依据关联、签认和回执一起提交，重试和建项复核签名。
- [存量补签](../../src/server/finance/supplement.ts)由主管提交，按人员区分提交和批准。核对[当前有效合同及原成交依据](../../src/server/finance/historical.ts)，按原行核金额、方向、主体与受益人。未签方案可重审，客户只能签最新有效版本。独立回执不重复记录报价成交。旧格式 1／2 仍人工核对。
- 改约、暂停、已交付、已完成、取消、争议、已过固定截止或无法结构化核实的押金不自动补签。人工复核原约定，禁止倒推到期或倒填签认。尚未建付款计划的已确认格式 3 仍按原权限建项。客户同意、到账和履约放行各自判定。
- [迁移](../../src/migrations/20261220_160000_finance_confirm.ts)新增仅追加的 finance_supplements、finance_term_bindings 两表。允许多版未签方案引用同一原报价和审核事件，每份报价最多一条最终签认。非空拒绝降级。没有新环境变量、依赖、CMS 集合、真实迁移、部署、收款、对外接口或页面开放。仅 PG15 专属虚构库可以写入。HTTP 和客户入口分别留给 F16、F18。

## 验证记录

- Node 24.22.1，锁定依赖。初跑 finance-confirm，旧协议将错误封套当成无效正文返回 400，预期 409。接入解析后注入第二份证明写失败，原范围保护先返回 409，未到达预期的写入故障 503。接入同事务签认后验证原确认、签认、两类回执没有残留。
- 首轮回归发现员工回执类型未区分客户最小投影，财务单角色读取他人回执时被业务权限检查提前拒绝。按原生身份分流返回类型，先检查回执归属再核主管权限。
- `npm run check` 退出 0。ESLint 0 错误、439 条警告，格式、1,680 个源码文件行宽及类型通过，单测 1,583/1,583，零跳过。
- `node scripts/test-crm.mjs` 分别运行 finance-confirm、finance-grants、quote-snapshot-confirm、delivery-itemize、customer-access-confirm，均退出 0。观察 PG 两连接锁等待，首个有效请求胜出后第二个被拒，首个摘要错误回滚后第二个有效请求成功。已签证明被改动时回放拒绝。
- 另验证旧页面、只读客户、不同身份、批准后到期、补签改价、未签方案替换、建项、原回执及 B15 成交不变。PG15 空库、含双审数据升级、重复迁移、非空拒降级和虚构库备份恢复通过。原始日志仅本机保留。
- 最终 `node scripts/test-crm.mjs finance` 聚合退出 0，含取消清理及 storage、identity、grants、terms、confirm 五个模式，各自独占库剩余 0。新增或修改行的 56 处相对链接均可解析。云端结果以任务分支最新提交的两轮 CI 为准。

## 独立复核后的补充验证

在 `a5ef87b` 上分别复现两种原本应拒绝却成功的补签。两次测试均先报告 `Missing expected rejection`，修复后 finance-confirm 退出 0。

- 普通履约暂停与改约暂停分别判断。虚构库按交付项追加预约、确认、暂停、恢复四版安排，验证最新状态为暂停时拒绝，恢复后旧暂停记录不阻止签认。这里直接构造数据库状态，未新增前端操作。
- 历史补签取所有分期中最早的固定截止。写入时用数据库时钟和签认时间同时复核截止及批准有效期。测试在回执写入处等到截止，用独立序列证明已进入写入阶段，核对事务回滚后没有多出的事件、签认或回执。
- 修复后重跑 `npm run check` 与完整 finance 聚合均退出 0。1,583 项单测全过，ESLint 0 错误、439 条警告，五个资金模式专属库剩余均为 0。
