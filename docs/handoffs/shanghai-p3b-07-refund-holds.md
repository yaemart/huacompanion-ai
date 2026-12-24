# P3b-07 · 独立退款审批与逐笔占额

## 基线与分工

[#305](https://github.com/yaemart/huacompanion-ai/pull/305) 的 `a3aed76` 在分支 #1562 与 PR #1563 各 8/8。合入 `49e2b1b` 后比对树相同，[main #1564](https://github.com/yaemart/huacompanion-ai/actions/runs/51652494762) 8/8。通过后从 `49e2b1b495b7d99002cb853f5ab2ec6e946783ba` 开出 `codex/shanghai-p3b-07-refund-holds`。本分支串行维护公共索引、[总计划](../superpowers/plans/2026-12-01-shanghai-first-orders.md)、[分批计划](../superpowers/plans/2026-12-23-shanghai-p3b-refunds-settlements.md)、[合并证据](../planning/shanghai-first-orders/13-implementation-position.md)和[排期](../planning/shanghai-first-orders/18-release-roadmap.md)。[一页小结](../shanghai-p3b-07-refund-holds-summary.md)

## 读写边界

- 继续由 `commands.ts` 导出的内部 `refundCommand` 接收批准和退款撤销。由 `reserveRefund` 从签名历史读取方案，不接收外部提供的金额评估。重验财务分工、同意事件、客户当前权限和授权来源、原付款、版本、合同、分项、去向、争议和评估签名。回执写入时按数据库时间核有效期。旧的无授权快照同意不可直接批准，需要重新提案并取得同意。
- 在原资金写事务内按原行权益、交易根、付款、分配及退付记录排序加锁。按整条原行核算 R 已退、H 已占和实际可用来源。沿用 P3b-04 的改约、转用、换单与冲正拦截，未重复建立可写余额。只读不取写锁。审批事件、分项与签名回执原子提交，二次验签失败只按原键核对。
- 同一原行新增实收照常记账，以原行面额扣除保留、费用、全部 R 和 H 限制本事项累计上限。既有审批的不可退费用及非零费用证据须一致，保留金额不能降低。当前保守处理可能暂停合法的后续调整，需要经营方明确证据更新规则。未决付款也暂停同一权益审批。
- 每个分项以审批事件、分配键及服务端生成的占额键绑定。撤销逐笔验对象、版本和未尝试状态，客户只见公开去向和本次分项占额，不能据此推算其他付款人的退款额度。原款溢额只在该付款 U 与专用桶之间移动。未执行任何真实退付。

## 验证

- Node 24.22.1，PG15 独占随机虚构库。定点 `node scripts/test-crm.mjs finance-refund-holds` 最初审批入口返回 403。调试中将跨付款额度断言移到内部验签记录，客户侧继续隐藏。撤权后查原回执按现有约定返回 404。另先复现同来源未决差异和补款后换键超限未拦截，再修正，数组参数按既有 PG 整数数组绑定。
- 定点最终退出 0，清理剩余 0 库。FIN05／T10 两个 PG 连接交换先后并观察锁等待，400 和 300 分别先占，剩余 150 和 250。验证同人拒绝、改去向、错同意摘要、改键、撤权、第二分项超限、回执失败和坏签名整组回滚、提交丢响应后原键恢复、部分撤销和溢款还原。已占 550、已退 150 后补收 150，换申请号再提 0.01 仍拒绝。
- 逐项运行同一入口的 `finance-refund-plan`、`finance-outflow-read`、`finance-outflow-access`、`finance-allocate`、`finance-corrections`、`finance-amendment`、`finance-transfer`、`finance-gate`、`finance-read`、`finance-acceptance`，10 组退出 0，各自剩余 0 库。FIN06 覆盖 3 小时保留、7 小时转用、余 563 分钟不取整、变更收款方或代收受益人拒绝转用。另验审批替换原路去向被拒。未模拟真实渠道执行。

- `npm run check` 退出 0。格式、源码检查、类型检查和 1619/1619 单测通过，ESLint 0 错误、437 警告。

## 接续

沿用本机独占测试 PG15 和锁定依赖。临时链接仅用于定位已核实的本机测试实例，原始日志留本机，未上传附件或截图。无迁移、生产数据、环境变量或运营开关变更。未开放 HTTP、客户按钮、渠道尝试、核实和冲正。G2 未完成，用户决定合并且该提交 main CI 通过后另开 P3b-08。
