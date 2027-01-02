# P3c-05 实际费用及包含关系交接

2027-01-02 · `codex/shanghai-p3c-05-operating-cost` · [一页小结](../shanghai-p3c-05-operating-cost-summary.md) · [实施计划第 5 批](../superpowers/plans/2026-12-27-shanghai-p3c-operating-metrics.md)

负责人批准 [#324](https://github.com/yaemart/huacompanion-ai/pull/324) 并继续开发。合并提交 `5985796be6c604e4921d26a903d40e31d23e5694` 与获批版本 `62cddbe` 文件树一致。[主线 #1653](https://github.com/yaemart/huacompanion-ai/actions/runs/53297085495) 8/8 通过后建立本分支，由本分支串行更新公共短索引。本批仅限隔离虚构演练。

## 实施与核对

- [费用命令](../../src/server/operating/cost.ts)以主体和原始票项绑定唯一事件号。来源固定为 expense-line、cost 和版本 1。预置行绑定审核人、锚点、原时区、费用类型、币种、承担方、金额及已含子项。命令不得改价、重分类或代替审批。按主体串行核对来源、覆盖金额及预计版本。记录与冲正交替追加，保留操作人、授权版本、证据引用、上海经营日、录入时刻和原结果。同键同文返回原回执，未知提交结果只按原键核对。
- [授权](../../src/server/operating/cost-access.ts)按服务单复用第 03 批的费用登记权、明细权及付款范围。渠道期间由主管另持指定渠道、月份和动作的授权，写入锁定授权后复查撤权，返回前重验。人工接管引用已关联到同一付款范围的工时，不产生第二笔人工。
- [包含计算](../../src/lib/operating/cost-coverage.ts)先按权限和截止事件取每行最后一个有效版本，再汇总同范围、同币种、同承担方覆盖额。供应价仅覆盖交通及第三方项目，渠道费仅覆盖佣金。按最小单位整数分币种计算，只计公司承担部分。手填供应价和佣金留待第 08 批核对。模型仅保留计费事件引用、版本、用量及核对状态，不存原文。缺账单单列缺口。固定费用不进入订单直接成本。

## 隔离与回退

[隔离升级](../../src/server/operating/cost-schema.ts)复用工时、权限及经营存储保护。临时 NOLOGIN 角色创建 operating_cost，预置期间授权、撤权及独立审核的票项。未开放人员录入或审核页面。既有资金账、正式迁移、依赖及持久环境变量不变。启用 operating.release 只读或关闭本次测试用途可停写，历史保留。无实际付款、模型调用、真实票据或正式分摊。未演练本批整库恢复。第 06 批须等本批获批合并且主线检查通过。

## 本机验证

Node 24.22.1，npm ci，独立回环 PG15。原始输出仅保存在本机忽略目录，未上传报告或截图。

- `node scripts/test-crm.mjs finance-operating-cost` 首次运行因 cost 模块尚未实现退出 1。实现后[专测](../../tests/integration/finance-operating-cost.ts)退出 0，验证全额及部分覆盖、超额拒绝、冲正与历史查询、模型调用重试、免费与缺账单、人工接管、固定费及撤权重放。
- `npm run check` 退出 0，类型通过，单元测试 1633/1633 通过。ESLint 0 错误，437 条既有警告。
- `node scripts/test-crm.mjs` 的 finance-operating-time、finance-operating-access 和 finance-operating-storage 均退出 0。与费用专测共四组，各组临时角色已移除，本次库剩余均为 0。资金聚合保留 37 组后追加第 38 组，耗时及云端结果见 PR。
