# P3a F06 付款计划、审批与发送交接

2026-12-20 · `codex/shanghai-p3a-f06-terms` · [中文小结](../shanghai-p3a-f06-terms-summary.md) · [Task 6](../superpowers/plans/2026-12-18-shanghai-p3a-funds.md) · [四类业务核对](../planning/shanghai-first-orders/06-mixed-order-check.md)

## 合并依据与分工

[#274](https://github.com/yaemart/huacompanion-ai/pull/274) 已合入 `0aa2a3d`。[main push #1404](https://github.com/yaemart/huacompanion-ai/actions/runs/50577176693) 八项通过后核对四类场景，补充第 6、15 章，再实施 F06。本分支串行更新公共交接、进度、阶段位置和总计划的 F06 位置。[#275](https://github.com/yaemart/huacompanion-ai/pull/275) 在同一基线上维护第 16 章、总计划的服务商段落和独立交接，未叠加。合并一项后必须用新 main 复核另一项。第 16 章的 T21–T32 是计划，尚未执行。

## 范围和不变量

- [迁移](../../src/migrations/20261220_140000_finance_terms.ts)新增四张私有 SQL 表。finance_term_scopes 持久标记服务单，finance_terms 逐版冻结计划，finance_term_reviews 关联原报价批准事件，finance_term_approvals 关联资金批准事件。仅可追加，非空拒绝降级。沿用 F03 库归属、事务锁和恢复限制。无新环境变量、无 CMS 集合、无部署或真实数据写入。
- 仅由 finance-terms 虚构夹具登记服务单，未提供外部开关和任命入口。未登记订单沿用已有流程，不能带入付款计划。登记后新报价必须带 paymentPlan 及预期前版，旧格式写入及旧客户确认关闭。已签历史回执仍优先按原协议核验。F07 前不开放新签认。
- [冻结](../../src/server/finance/terms-facts.ts)与报价创建共用事务。按原始行顺序匹配 clientLineKey，由服务端绑定版本、lineId、报价指纹。按私有引用核实真实收款方、代收受益人和金额，按 F02 验分期、节点、用途和公开说明。文字是否与合同矛盾仍需人工审核，不能将未入约押金塞入已有服务行。
- [审批](../../src/server/finance/terms.ts)的内容摘要绑定报价、计划、有效期和前版。原报价审批留存同一摘要的签名凭据，另由具备财务岗位和对应主体、团队、单据授权的主管或管理员批准。按人员排除起草人、报价审核人及其别名。最终封套绑定两份事件及审批人。发送重验原证据和当前授权。新报价版本使前一计划不能再次发送，原键仍可依权限核对。未开放单独 submit-terms、客户签认、自动收款、资金放行或服务商门户。

## 实测

- Node 24.22.1，锁定依赖，PG15 专用虚构库。前置场景的模式、模拟边界和缺口见[场景记录](../planning/shanghai-first-orders/06-mixed-order-check.md)。外部助手仅验证模拟草稿进入原生咨询服务。
- 初次运行 `node scripts/test-crm.mjs finance-terms` 发现 finance_terms 不存在。迁移后，旧解析器对新草稿返回 400，未执行范围校验。接入后，缺行、错收款方、受益人替换、分期不平、缺联合摘要、未完成双审和沿用旧版均返回 409。同人别名被拒绝。复核前后业务、事件、回执数量及原报价指纹。空库、含原报价旧库升级、重复迁移、非空降级拒绝、PG15 备份还原及还原库拒写通过。
- 依赖 F07 的存量补签以客户明确同意的生效时间与原完成证据分别记录。已完成服务若无法约定合法的后续期限，保留待核并人工澄清，不回填签认时间，不自动倒推到期或形成逾期。F07 前禁止从旧入口绕过联合确认。

- `npm run check` 通过，ESLint 0 错误、439 条警告，格式、行宽、类型与 1,583 项单测通过。含独立生成的 finance-terms-v1 固定摘要。按顺序运行 `node scripts/test-crm.mjs` 的 finance 聚合、quote-snapshot-commands、quote-snapshot-review、quote-snapshot-lifecycle、quote-snapshot-confirm、customer-access-business，均退出 0。
- 追加检查先复现未生成格式 3 前旧写未拦截、已发送报价仍展示确认入口。补上服务单范围校验后复跑 finance-terms 通过。验证并发同键只批准一次、作废前版、撤权后禁止发送及回查。运行器确认本次专属数据库剩余 0。开发环境须先应用迁移，不能仅靠 CMS schema push 创建私有表。

## 独立复核补验

- 模拟应用时钟停在批准后，等数据库时钟越过约定到期点，复现发送未拒绝。改为送审、审批和发送前核对库时，写入 sent 前再核实有效性。发送失败回滚同事务的旧报价状态变动。
- 已登记的服务单若仍有已发出的旧格式报价，原权限列表和旧关联入口会显示不可用的确认控件。改为保留可读历史并隐藏确认。新增两套投影和服务端渲染断言。另测客户先按原协议完成确认，再启用付款计划，仍可原键回查。

- 修订后 `npm run check` 再次通过，1,583 项单测，ESLint 0 错误、439 条警告。finance-terms、customer-access-business、customer-access-confirm、customer-access-projections、quote-snapshot-lifecycle 顺序复跑均退出 0。

## 接续

由用户决定合并，核实该次 main push 全绿后从最新主线开 F07。未执行线上升级、真实支付、业务放行或跨电脑同步。原始日志保留在本机忽略目录，未上传截图。

## 与第 16 章合并后的兼容性

2026-12-20 · #275 合入 `0812f59` 后，[main #1411](https://github.com/yaemart/huacompanion-ai/actions/runs/50585369936) 8/8。将该主线合入 #276，差异仅六份规划文档。总计划两方内容均保留，第 16 章九项及 T01–T32、四类场景、F06 与 F07 顺序已复核。组合上 `npm run check` 通过，单测 1,583/1,583，`node scripts/test-crm.mjs finance-terms` 通过，测试库剩余 0。
