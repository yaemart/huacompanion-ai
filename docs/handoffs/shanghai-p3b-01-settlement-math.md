# P3b-01 · 退款上限与应付余额交接

2026-12-23 · [一页小结](../shanghai-p3b-01-settlement-math-summary.md) · [分批计划](../superpowers/plans/2026-12-23-shanghai-p3b-refunds-settlements.md) · [已接受的设计 §4–6](../superpowers/specs/2026-12-18-shanghai-p3-finance-design.md)

## 基线

[分支 #1527](https://github.com/yaemart/huacompanion-ai/actions/runs/51311507729) 与 [PR #1528](https://github.com/yaemart/huacompanion-ai/actions/runs/51311567534) 均通过后按用户决定合并。[#298](https://github.com/yaemart/huacompanion-ai/pull/298) 合入 `058de2b`，[main CI #1529](https://github.com/yaemart/huacompanion-ai/actions/runs/51321051914) 8/8 通过。文件树与 `7ca6e45` 一致。确认主线成功后创建 `codex/shanghai-p3b-01-settlement-math`。本分支串行整合总计划、第 13／18 章、分批检查表与公共索引。最终 SHA、草稿 PR 和两轮 CI 在 PR 记录。

## 计算边界

- [新模块](../../src/lib/finance/settlement-math.ts)只接收服务端核实后的快照。金额使用 bigint 最小单位。单笔分配、费用、合同保留及核准额沿用 balance 上限。跨笔累计额允许超过单笔上限。实际拟退或拟付的单笔金额仍须经过 money 校验。
- refundLimit 取整项权益剩余和本次候选来源可动额的较小值。权益累计包含未入选付款。原付款按 sourceDetailID 去重，选中范围内的已退、占额和净额均不得超过全量。每笔先用 [coverage](../../src/lib/finance/coverage.ts) 校验，排除已退、占额、净划付、划付占额及本来源不可动部分。费用只传合同允许且已核实的扣项，同一凭据同额只扣一次，异额拒绝。不得拿合计替一笔超限分项背书。
- payableBalance 按一项已到期核准应付计算。净应付扣已核实结算，再扣在途与争议冻结的并集。交集由来源段算出，不得超过任一集合。负余额按设计列待核差额 recovery，不自动发起追偿。示例见小结。
- 后续读源须在锁内按同一权益、主体、币种和有效来源切分，不能接受浏览器报送的金额汇总或重叠量。P3b-07／13 还须逐笔检查拟分配额及并发竞争。未修改现有收款、转用及履约判断，无数据库、迁移、环境、依赖、界面或真实资金变化。

## 测试记录

- [定点用例](../../tests/finance-settlement-math.test.ts)首先因缺少模块失败（退出 1）。实现后 10 项通过。追加两项单源及多源汇总矛盾用例，复现 2 项未拒绝（退出 1），补足三项余额校验后 12/12 通过。
- 本批为纯函数，未在本机另跑数据库和浏览器集成。日志在本机忽略目录，无截图或原始报告上传。P3b-02 需用户决定合并本批并复核合并提交 main CI 后另开分支。
- Node 24.22.1 下 `node --experimental-strip-types --test tests/finance-settlement-math.test.ts`、`npm test` 和 `npm run check` 退出码均为 0。定点 12 项通过，完整单测两轮均为 1,606 项通过、0 跳过。ESLint 0 错误、437 条既有警告，格式、1,776 个源码文件行宽与 TypeScript 通过。校验本轮改动中的 38 处本地链接及 18 批检查表。
