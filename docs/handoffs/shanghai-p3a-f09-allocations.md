# P3a F09 分配守恒与分期缺口交接

2026-12-20 · `codex/shanghai-p3a-f09-allocations` · [一页小结](../shanghai-p3a-f09-allocations-summary.md) · [Task 9](../superpowers/plans/2026-12-18-shanghai-p3a-funds.md) · [阶段位置](../planning/shanghai-first-orders/13-implementation-position.md)

## 基线与顺序

[#278](https://github.com/yaemart/huacompanion-ai/pull/278) 合入 `6808a9e`，文件树与 F08 最终提交 `465fa20` 相同。[main push #1424](https://github.com/yaemart/huacompanion-ai/actions/runs/50611759857) 8/8 成功后才从该主线开 F09。本分支串行更新交接、进度、阶段位置与计划。用户决定合并并核实该次 main CI 后再单开 F10。

## 业务与实现

- [分配命令](../../src/server/finance/allocations.ts)复查原生会话、岗位、人员、团队、服务单及实际收款方授权。原键同文可在授权有效时查原回执，异文冲突。撤权后不能查回执或重试。仅限内部服务。
- [来源核对](../../src/server/finance/allocation-source.ts)在同一事务核对报价确认、签认版本、有效指纹、建项证明及原入款和核实回执。分期在不可变计划内，写入时锁计划父行，再按编号锁交易根、付款和批次。未建项保留原行，建项后仅按原行真实绑定读取。暂停变更、争议和取消的目标不接收新分配。
- [余额](../../src/server/finance/balances.ts)按有效计划、收款方和币种计算。付款从核实后的版本 2 开始，合同原行和分期从 1 开始，每批各受影响对象只增一次。用 BigInt 同时核对本金余额和每期可补额度。多付款保留在原付款，直收不增华伴现金，代收保留受益人，押金与服务费分列。缺历史显示 unknown，覆盖查询拒绝缺依据。P3b 接入前仅用纯函数验证已退与占额，后续账本版本需显式更新读源。
- [迁移](../../src/migrations/20261220_200000_finance_allocations.ts)给原付款归属增加复合唯一约束。新增私有追加表 `finance_allocation_batches`、`finance_allocations`，批次键及来源明细全局唯一，复合外键约束真实入款归属，非空拒绝降级。[签名回执](../../src/server/finance/allocation-receipts.ts)覆盖计划和付款证明签名、批次与原始明细，随事件原子提交，提交后独立复查。
- 无新环境变量、依赖、CMS 集合、真实资金、生产迁移或部署。未开放 HTTP、员工或客户页面、冲正、改约转用、退款、结算和履约放行。原始日志仅留本机，远端以最终提交的 push 与 PR 两轮 CI 为准。

## 本地验收

- Node 24.22.1，锁定依赖，随机 PG15 虚构库。[专项](../../tests/integration/finance-allocate.ts)首次在错误计划摘要上收到占位入口 503，预期 409。另复现删除末批回执后查询错误地返回可用余额，现双向核对批次和回执，缺证拒绝。保留原生登录对象进行二次校验，避免将刷新后的岗位记录误作登录会话。
- `node scripts/test-crm.mjs finance-allocate` 退出 0。两连接实际观察阻塞，100 已分 40，再争 60 仅一次成功。反向验证先失败后成功。覆盖同批拆分、过期版本、跨单、换键重复、错币、用途及受益人、建项前后、超付、撤权与损坏。注入第二条明细、回执写失败后无半批或多余事件。空库、含已核实入款的前版升级、重复迁移、非空降级拒绝和备份恢复通过，本次测试库剩余 0。
- `npm run check` 退出 0。ESLint 0 错误、439 条警告，格式、1,693 个源码文件行宽、类型和 1,583/1,583 项单测通过，无跳过。
- `node scripts/test-crm.mjs finance` 聚合退出 0。取消清理及 storage、identity、grants、terms、confirm、payments、allocate 七个专项通过，每个专项结束后本次测试库剩余 0。
