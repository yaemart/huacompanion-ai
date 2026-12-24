# P3b-05 · 退付逐动作授权与复核人隔离

## 合并基线

[#303](https://github.com/yaemart/huacompanion-ai/pull/303) 合入 `ba349e5`，[main CI #1551](https://github.com/yaemart/huacompanion-ai/actions/runs/51565687216) 8/8 通过。排期复核 [#302](https://github.com/yaemart/huacompanion-ai/pull/302) 合入 `9adf5a1`，[main CI #1554](https://github.com/yaemart/huacompanion-ai/actions/runs/51577218419) 报价快照重跑后 8/8 通过。#302 复核提交 `25bf1f3` 将排期改为已完成 4/18 批，剩余 14 批从 05 开始。#1554 首轮报价快照取消，仅重跑该作业，提交未变。两次主线通过后从 `9adf5a15e370696dae7820971a0279d2250b297b` 建 `codex/shanghai-p3b-05-outflow-access`，由该分支串行补公共索引、[第 13 章](../planning/shanghai-first-orders/13-implementation-position.md)、[第 18 章](../planning/shanghai-first-orders/18-release-roadmap.md)与[分批计划](../superpowers/plans/2026-12-23-shanghai-p3b-refunds-settlements.md)。[一页小结](../shanghai-p3b-05-outflow-access-summary.md)

## 接入边界

- 资金授权协议增加客户 2 项、员工 21 项独立能力。岗位只决定能否被授权。当前负责人可按授权代提，主管或管理员须有单独审批权，核实另需财务岗和对应授权。复用现有名册、不可变绑定和验签授权表。已核对 20261220_120000 的动作约束和 JSONB，无需改历史迁移、账本版本、环境变量或数据库结构。
- 同一事务调用 `authorizeOutflow`，重读原生会话、团队、服务单、有效授权、已签计划和余额。退款按实际付款与分配找主体，客户另需当前查看来源、资金查看、本人付款证明和对应动作。第三方代付不能由下单人单独处置。公司结算核对应付来源、服务单、受益人及币种。
- 从已签对象历史归并员工 personID。申请人不能审批或核实，审批人不能执行，执行人不能核实。申请人另获执行权才可执行，独立审批人另获核实权才可核实。缺人时拒绝该步，保留原状态。只在内部通过 `readOutflowReceipt` 按身份域、本人和原键核对，按原事件之前的历史重验当前授权，客户只返回动作、原键与结果。
- 生产退付命令、HTTP、页面和外部渠道均未接通。夹具直接写入的已签事实仅供独占虚构库。授权结果不能替代写入前的库时复核、原路证明、方案摘要与同意、占额上限、应付到期和争议检查。这些依照 06–13 在各写入事务内验收。B01–B08 和 G2 尚待完成。

## 验证记录

Node 24.22.1。首次 `node scripts/test-crm.mjs finance-outflow-access` 退出 1，既有协议拒绝 request-refund 授权，返回 400。补齐虚构分配和明细后，撤权重试先返回版本冲突，改为先验动作。另一次负测发现不存在的应付单可通过申请鉴权，已补逐笔来源核对。最终结果如下。

| 命令                                               | 退出码 | 核对结果                                                                                       |
| -------------------------------------------------- | ------ | ---------------------------------------------------------------------------------------------- |
| `npm run check`                                    | 0      | ESLint 0 错误、437 条既有警告，格式、行长和类型通过，单测 1619/1619                            |
| `node scripts/test-crm.mjs finance-outflow-access` | 0      | 转交、跨团队、自授、同人换号、管理员、过期、代付、独立同意、币种、应付来源、撤权前后及最小回执 |
| `node scripts/test-crm.mjs finance-identity`       | 0      | 会话、停用、兼职变化、双向锁序和恢复                                                           |
| `node scripts/test-crm.mjs finance-grants`         | 0      | 授权撤销双向锁序、签名、回滚与客户权限                                                         |
| `node scripts/test-crm.mjs finance-outflow-read`   | 0      | 原回放、未知占额、代收退回、转用和更正                                                         |
| `node scripts/test-crm.mjs finance-acceptance`     | 0      | F20 整单、重复请求、恢复前后指纹一致                                                           |

独立复核补测先复现三项偏差。失败确认会释放占额，改为由另获该动作授权的独立人员核实，关联已签尝试。溢款后来分配完毕不影响仍有权人员取旧回执，转交后依然拒绝。仅具机构授权时查询公司对象先返回 404，不回报其版本。

五组 PG15 运行后各自剩余数据库均为 0。本机忽略目录保留日志，未上传原始报告或截图。新分支及草稿 PR 的两轮 CI 以 GitHub 对应提交为准。待用户决定合并且 main 全绿后，另开 P3b-06。
