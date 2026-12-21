# P3a F11 改约重审与保留部分交接

2026-12-20 · `codex/shanghai-p3a-f11-amendments` · [一页小结](../shanghai-p3a-f11-amendments-summary.md) · [Task 11](../superpowers/plans/2026-12-18-shanghai-p3a-funds.md) · [阶段位置](../planning/shanghai-first-orders/13-implementation-position.md)

## 主线与范围

[#282](https://github.com/yaemart/huacompanion-ai/pull/282) 整合 #280 手机规划与 #281 独立原型后，`9157714` 的 [push #1446](https://github.com/yaemart/huacompanion-ai/actions/runs/50633562309) 及 [PR #1447](https://github.com/yaemart/huacompanion-ai/actions/runs/50633566226) 各 8/8。合入 `feb1430` 后文件树一致。[main #1450](https://github.com/yaemart/huacompanion-ai/actions/runs/50636695833) 8/8 后从该提交开 F11。本分支串行更新阶段证据、两份计划和公共索引。F12 另等用户决定合并、核实对应 main CI 后开分支。

## 实现与边界

- [改约起草](../../src/server/finance/amendment-plan.ts)从有效前序复制未改行，不接受客户端替换原金额、收款方、分期或到期条件。新增行按目录冻结信息核对，使用独立分期编号。保留金额按原计划分期顺序列入新计划。不能整分的小时余量交人工核对。
- [改约复核](../../src/server/finance/amendment-review.ts)复用业务变更链和付款条款批准命令。草拟、业务复核和独立财务批准均有记录。财务与经办人、业务审核人按人员身份隔离，原、新收款主体均须授权。客户查看公开付款条款，确认需当前原生身份、报价确认权、相应处置授权及显式付款条款同意。
- [联合签认](../../src/server/finance/amendment.ts)沿用原报价签认根，按合同指纹、付款计划摘要和版本追加后继。变更动作、新建替补项、逐分期旧款来源与待核余额同事务提交。多个付款来源按付款 ID 升序记录各自的保留和待核金额，不改变原分配或交易归属。F12 接续前须再核逐笔来源、剩余额度和转用同意。
- [历史与余额](../../src/server/finance/amendment-history.ts)按签认顺序重建，原分配按原版本核算。原单 100,000 分中 30,000 分保留、70,000 分待核，新行 84,000 分初始覆盖为零。已关闭来源禁止再分或通过错单更正挪走。拒绝或撤回不生成有效后继。
- [迁移](../../src/migrations/20261220_230000_finance_amendments.ts)新增两张私有追加表 `finance_amendment_approvals`、`finance_amendments`，复合外键绑定交付动作和财务审批。分配项外键指向交付项，触发器核对原建项绑定或签认替补绑定。非空拒降级。未增加环境变量、依赖、CMS 集合或页面，未执行生产迁移、部署或真实资金操作。
- [专项](../../tests/integration/finance-amendment.ts)在独占虚构 PG15 中用交付模块底层追加接口构造已签名历史工时。未给真实执行入口放行。退款占额及未知使用 F10 的隔离阻断事实，接入 P3b 真实账本时须重测。无转用、退款、结算或收款指令。无截图或原始报告上传，日志保留在本机忽略目录。

## 本地验收

- 首次运行 `node scripts/test-crm.mjs finance-amendment`，原逻辑接受改约后读余额返回 409，无法核对新计划。补测篡改签名后发现旧确认回放仍成功，已让回放和有效合同读取同时核验资金签认。
- 补测待签项仍返回 100,000 分可用与可转，客户计划缺用途和退款条款版本。修正后待签时两项均为零，拒绝或撤回恢复原分配，公开条款展示用途、方向和退款版本，不含原付款信息。
- Node 24.22.1 下 `npm run check` 退出 0。ESLint 0 错误、439 条警告，格式、1,706 个文件行宽、类型与单测 1,583/1,583 通过，无跳过。
- `node scripts/test-crm.mjs finance-amendment` 退出 0。验证 3＋7 小时、原键重放、财务同人多账号、旧指纹、旧分期复用、563 分钟不取整、退款占额与未知、签认落库失败整笔回滚。两个 PG 连接实测兄弟项分配与签认的两种锁等待顺序。前版带分配升级、重复迁移、非空拒降级和 PG15 恢复均通过。
- 同一运行器的 `delivery-storage`、`delivery-amendments`、`delivery-amendment-confirm`、`delivery-acceptance`、`quote-snapshot-acceptance` 均退出 0。`finance` 聚合退出 0，九个资金专项均通过，各自本次测试库剩余 0。

## 独立复核与修正

- 首版 `7b99cfb` 将已做但未付足的保留部分一起封住，并沿用改约前的目标单归属依据。新增回归实测保留应收 30,000 分、已收 10,000 分时可补为零，且改约前的更正申请仍获批准。
- 现只封存取消余量，允许对已做部分补足 20,000 分。多分配 1 分被拒，余款仍未分配。足额保留行不再单独接收新款。跨单更正与核实入款共用目标行检查，目标有签认后继时摘要增加当前版本、有效指纹和计划摘要。过期申请须独立驳回再按新版本申请。
- `node scripts/test-crm.mjs finance-amendment` 修正后退出 0。重新运行 `npm run check`，1,583/1,583 单测通过，0 错误、439 条警告。复跑上述九项资金聚合、四个交付模式和报价验收均退出 0。F12、F13 和 F18 留在各自计划内，未开放转用、执行放行或页面。
