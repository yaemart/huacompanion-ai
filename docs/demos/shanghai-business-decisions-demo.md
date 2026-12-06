# 上海经营决策演示数据

配套数据：[shanghai-business-decisions.demo.json](shanghai-business-decisions.demo.json)。

## 使用范围

此文件只用于内部演示 B01–B08 的字段和流程。主体、商户、供应商、人员、资质、价格、成本、时段和退款值全部为虚构示例，不代表华伴的经营事实或批准决定。演示金额和日期是为了展示字段形态而编造的值。

该 JSON 不被产品代码或种子脚本读取，也不创建数据库记录；文件标记了 `runtimeSeed: false`、`externalIntegrations: false` 和 `productEnabled: false`。不得直接复制到正式目录、报价、合同、收款、退款规则或客户材料流程。

## 团队组建后的替换步骤

1. 由业务负责人逐项确定 B01–B08 的负责人及授权范围。
2. 将演示值替换为真实确认值；每项附可追溯的资料编号、正式文件或适用来源，并记录确认日期。
3. 未确认的字段保留为“待定”，不要沿用演示值，也不要用演示来源编号满足批准门禁。
4. 由适用的独立复核人核对主体、供应商与资质、责任边界、价格成本、退款及材料规则，再按正式流程另行批准。

本文件不是 B01–B08 事实登记入口；正式决定仍登记在[经营手册工作稿](../planning/shanghai-first-orders/12-operating-manual-working.md)。
