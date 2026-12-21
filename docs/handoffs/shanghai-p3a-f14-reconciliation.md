# P3a F14 分角色资金查询和每日对账

2026-12-21 · `codex/shanghai-p3a-f14-reconciliation` · [中文小结](../shanghai-p3a-f14-reconciliation-summary.md) · [Task 14](../superpowers/plans/2026-12-18-shanghai-p3a-funds.md) · [阶段位置](../planning/shanghai-first-orders/13-implementation-position.md)

## 基线和并行边界

[#286](https://github.com/yaemart/huacompanion-ai/pull/286) 合并到 `558b967ca014dc5adff24f62f7c3ec69451ab663`，文件树与 `3405700` 一致，[main #1465](https://github.com/yaemart/huacompanion-ai/actions/runs/50782570502) 8/8 后开本分支。由本分支串行维护公共索引。手机端 [#283](https://github.com/yaemart/huacompanion-ai/pull/283) 的提交 `1c690ee` 在 [push](https://github.com/yaemart/huacompanion-ai/actions/runs/50634811678) 和 [PR](https://github.com/yaemart/huacompanion-ai/actions/runs/50634838783) 都出现展会预填和试运行表单断言失败。两个流程均在关闭咨询时期待表单，应区分关闭、开放与提交中途关闭。该分支已在 `1e4f937` 同步主线并修复，关闭时只读展示来源，受限演练仍由原接口拒绝保存。[分支 #1466](https://github.com/yaemart/huacompanion-ai/actions/runs/50789697650) 与 [PR #1467](https://github.com/yaemart/huacompanion-ai/actions/runs/50789705762) 各 8/8。两批无同路径修改。#283 已独立合并至 `2b6443c`，文件树与 `1e4f937` 一致。F14 随后同步这版主线并重验组合。

## 实现和约定

- [分角色读取](../../src/server/finance/read.ts)先核对原生身份、当前团队、服务单和收款主体，再筛选、计数、分页、分类。客户另验本人服务单关系及 view-funds。财务按笔查引用使用 read-evidence，并在独立受保护事务记审计。复用原报价确认与资金账本，未扩大原报价投影或费用可见范围。
- [核对](../../src/server/finance/daily-report.ts)采用上海经营日，输入来自隔离库预置的独立渠道快照。缺失、重复、金额或时间不符、状态不明等影响对应款项。未分配单列，后续仍允许正常分配。应付款按主体及币种列出，不重复计为渠道入款。P3c 可用付款来源键及服务、押金、代收、直收分类。无利润算法。
- [批次](../../src/server/finance/reconcile.ts)绑定截止事件、来源摘要、上一版、复核人和处理期限。暂以复核人负责、24 小时为期限。重放先重新验权，旧键只取旧结果。资金凭据和对账摘要留在受限边界。读取余额复核最新批次签名，禁止用失效证据分配、转用或放行。
- [迁移](../../src/migrations/20261221_120000_finance_reconciliation.ts)新增渠道快照、对账批次、查阅审计三张只追加表，并在资金事件中记录对账所属服务单。用现有迁移流程按序升级，非空回滚拒绝。无依赖、环境变量、CMS 集合配置或生产变化。未连接真实渠道，未部署，未开启定时作业。

## 复核与补测

独立复核提出五项问题。新增用例在原实现上全部复现。现从资金事件反查同单批次并核对版本和签名，丢失冻结批次返回 503。签认改约时拒绝涉及冻结来源的变更。待核记录的无效参考号单独报错，渠道的重复参考逐笔保留金额和未知状态。应付缺口的截止事件纳入同主体同币种的跨日、跨账户分配及已签改约。修复后复跑下列全部检查通过，12 个资金专项各自所属库余量均为零。

## 验收

- Node 24.22.1、PostgreSQL 15。首次定点测试缺少查询入口。补齐后模拟改写批次报告，原读取未拒绝，增加签名复核后返回 503。补充同额直收、分币种与账户、跨日补录、重复参考、审计失败、撤权、分项冻结、旧键回放、B15 指标不变和 F13 公布条件。定点 `node scripts/test-crm.mjs finance-read` 退出 0，本次所属库已清零。
- `npm run check` 退出 0。ESLint 零错误、439 既有警告，格式、1,720 个文件行宽、类型、1,583 个单测通过，零跳过。依次运行 `node scripts/test-crm.mjs` 的 `quote-snapshot-acceptance`、`delivery`（10 个专项）和 `finance`（12 个专项）均退出 0，覆盖带数据升级、恢复、浏览器与集成验收。
- 同步 #283 后再次运行 `npm run check`，退出 0，1,723 个文件行宽、类型和 1,583 个单测通过，ESLint 零错误、439 既有警告。复跑 `trial-readiness`（含真实关闭响应及零写入）、`finance` 12 项、`delivery` 10 项，以及 public-navigation-render、exhibition-filters-render、intake-form-browser 全部通过。[#283 合并后的主线检查](https://github.com/yaemart/huacompanion-ai/actions/runs/50794245002)及最终组合结果见 PR。
- 原始报告仅在本机忽略目录。最终提交和云端结果以本批 PR 为准。F15 待本批合并、主线 CI 全过后开始。
