# P3a F10 入款更正、撤销与错单归属交接

2026-12-20 · `codex/shanghai-p3a-f10-corrections` · [一页小结](../shanghai-p3a-f10-corrections-summary.md) · [Task 10](../superpowers/plans/2026-12-18-shanghai-p3a-funds.md) · [阶段位置](../planning/shanghai-first-orders/13-implementation-position.md)

## 基线与交付顺序

[#279](https://github.com/yaemart/huacompanion-ai/pull/279) 合入 `8417210`，合并树与 F09 最终提交 `03f1566` 相同。[main push #1431](https://github.com/yaemart/huacompanion-ai/actions/runs/50619277704) 8/8 通过后，从该主线开 F10。本分支串行更新公共索引、阶段位置和计划。F11 须等用户决定合并并核实该次 main CI 后单独启动。

## 数据与业务

- [更正命令](../../src/server/finance/corrections.ts)沿用 F02 请求格式和 F08 付款编号。申请、复核各推进一次付款版本。原键同文且当前仍获授权才能重读。申请后整笔冻结，原分配暂停覆盖，不能再次消费。驳回不改归属，批准换单后新单须重新分配。
- [权限和凭证](../../src/server/finance/correction-scope.ts)按实际收款主体授权，同团队两张服务单按编号升序处理。经办人与复核人按自然人区分。批准时重核经办人的在职岗位、原授权记录、双方版本、有效计划及受控凭证。授权撤销后重新发放也不能沿用原申请批准，需独立驳回后重新申请。客户、账号、付款人、币种、金额和原始流水以受控证明为准。
- [追加账本](../../src/migrations/20261220_220000_finance_adjustments.ts)增加更正事件、分侧审计、下游阻断记录三张私有表及当前归属视图。原始交易根和初始归属保留，前序归属只允许一个换单后继。分配改为核对当前归属、交易根和计划，保留原分配签名。更正记录非空拒绝降级。
- [回执](../../src/server/finance/adjustment-receipts.ts)覆盖不可变事实、证据、审批及双侧审计。审计每侧仅记录本单、事件与处理结果。回执不含客户、凭证或另一单号。[余额](../../src/server/finance/balances.ts)按事件顺序重新计算，每笔本金只属于一个当前服务单。换单或全额冲正撤回对应旧分配，修订凭证保留原金额和原交易号。
- 部分冲正限未分配余额。需要从多个已分配分期中选择扣减来源时保留冻结，等待人工核对。全额冲正仍须独立证明和无下游阻断。当前按原单检查履约消耗、验收、争议和结案。P3b 的退款、划付、结算及未知状态仅使用隔离测试阻断记录，接真实读源前必须重验。
- 无新增环境变量、依赖、CMS 集合或生产迁移。未部署，未接真实渠道、客户页面、付款指令、退款或结算。日志仅留本机，最终 push 和 PR 检查按远端精确提交核实。

## 本地验收

- 在 Node 24.22.1 和专属 PG15 虚构库中，[更正专项](../../tests/integration/finance-corrections.ts)首次使用两张同团队签认单，无权限时旧入口返回 503，预期 404。补测发现冻结的 40 仍被服务费统计，凭证修订后没有当前凭证事件指针，均已加入断言。
- `node scripts/test-crm.mjs finance-allocate`、`delivery-storage` 与 `quote-snapshot-acceptance` 三个模式均退出 0，验证旧分配重放、交付及报价的前版升级、重复迁移与旧回执。
- `node scripts/test-crm.mjs finance-corrections` 退出 0，本次测试库剩余 0。双连接真实观察两个方向的锁等待，验证往返归属链、当前归属唯一和新单重分。覆盖同人多账号自审、单侧撤权与重新授权、到账证明不匹配、旧交易号复用、冲正上限、下游消耗阻断。注入目标审计及回执写失败，确认整笔回滚。缺侧审计时两单拒绝重算。含既有分配的前版升级、重复迁移、非空拒降级和 PG15 恢复通过。
- `npm run check` 退出 0，ESLint 0 错误、439 条警告，格式、1,699 个源码文件行宽、类型及单测 1,583/1,583 通过，无跳过。
- `node scripts/test-crm.mjs finance` 退出 0。取消清理与 storage、identity、grants、terms、confirm、payments、allocate、corrections 八个专项均通过，每个专项结束后本次测试库剩余 0。

## 独立复核后的修正

- 首版 `9e547f6` 仅对原单预检权限。实测同团队无权目标返回 403，跨团队或不存在目标返回 404。现先求两张单对实际收款方的有效授权交集，再按编号锁单复核。三类无权目标均返回 404。已具备所需范围但同人自审仍返回 403。
- 复现经办人有两段首尾相接的授权，复核开始后第一段到期，旧申请仍能借第二段授权通过。现申请落账及批准前再次对比申请时授权编号，变化时返回 409，不改变当前归属。独立复核人可驳回原申请后重新办理。
- 修正后 `node scripts/test-crm.mjs finance-corrections` 退出 0。测试在双单校验期间等待数据库时钟越过授权边界，确认原申请未获批准。
- 完整复跑 `npm run check` 和 `node scripts/test-crm.mjs finance` 均退出 0，单测 1,583/1,583，ESLint 0 错误、439 条警告，八个资金专项本次测试库均剩余 0。

## 合并前同步

合入 #280 手机端规划所在的 `feb0394`，仅文档变化。总计划保留 F10 进度和第 17 章入口。重新运行 `npm run check`，0 错误、439 条警告、1,583 项单测全部通过。`node scripts/test-crm.mjs finance` 八个专项通过，测试库清理完成。

#280 的 [main #1440](https://github.com/yaemart/huacompanion-ai/actions/runs/50628815899) 最终 8/8。随后同步 #281 的 `0440be7`，只增加独立的 M01 原型及文档。合并树无冲突，复跑相同两条命令，1,583 项单测和八个资金专项均通过，0 错误、439 条警告。
