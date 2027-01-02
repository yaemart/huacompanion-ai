# 上海 P3b 阶段收尾与 P3c 分批规划交接

2026-12-27 · `codex/shanghai-p3b-closeout-p3c-plan` · [一页小结](../shanghai-p3b-closeout-p3c-plan-summary.md) · [P3c 评审稿](../superpowers/plans/2026-12-27-shanghai-p3c-operating-metrics.md)

## G2 关闭依据

- [#317](https://github.com/yaemart/huacompanion-ai/pull/317) 头提交 `a8d5104f53dba41a98656b675502ccdecada0450` 检查 16/16，按用户决定合入 `725e6a0b88189209612fb88a6f9a494763146ec6`。核对第一父 `d1f18f9`、第二父 `a8d5104`，合并树与已验分支树相同。
- [main push CI #1624](https://github.com/yaemart/huacompanion-ai/actions/runs/52083731749) 对应上述合并提交，8 项全部成功。随后从该点新开本分支。[第 13 章](../planning/shanghai-first-orders/13-implementation-position.md)逐次核实 #299–301、#303–317 的合并提交和主线 CI，18 批各 8/8。#302 是排期调整，独立列示。
- [P3b-18 原始交接](shanghai-p3b-18-outflow-acceptance.md)记录 34/34 组资金验证、竞争、审计回滚、只读恢复、角色与配套集成。沿用该批实测，不把它们计作本次本地重跑。G1、G2 仅限虚构库。实际渠道、人员、价目、真机、部署与营业仍按 [G3–G5](../planning/shanghai-first-orders/18-release-roadmap.md) 分项核实。

## 接续边界

本分支串行维护公共索引、经营者摘要、第 13、18 章、总计划和 P3b 出口。P3c 评审稿分 15 批，尚未执行。保留 [P3b 既有读取约定](../../src/server/finance/operating-facts.ts)和原绩效统计。资金来源由有权人员核实，经营记录不得改写付款或结算。B06 与适用经营条件由负责人补齐。

## 本次文档验证

本次仅改 Markdown，无运行时代码、数据库、迁移、依赖、环境变量、真实数据或部署变更。未上传截图与原始日志。最终提交及对应云端检查随本分支 PR 记录。

- Node 24.22.1，`npm run check` 退出 0。格式、行长、类型和单测通过，1623/1623，ESLint 0 错误、437 条既有警告。
- 文档专项核验通过。对照主线提交与 CI 逐行核实 18 条证据，检查本次新增或变更行的相对链接、15 批连续编号、75 个待执行步骤，以及拟新增的 11 组集成和 4 组单测计划。`git diff --check` 通过。
- 本次没有变更可执行行为，本地未重跑数据库及浏览器集成。PR 云端作业按原 CI 运行。合并本规划后先核实对应主线 CI，再依用户决定接续 P3c-01。
