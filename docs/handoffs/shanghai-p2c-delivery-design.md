# P2c 分项交付详细设计交接

2026-12-15（北京时间）。本分支负责设计文档和公共索引的串行更新，供后续分批实施评审。

## 已核实的起点

[PR #247](https://github.com/yaemart/huacompanion-ai/pull/247) 于 19:43 合入 main。合并提交 `f10654adb772229016338865f6e0e33b827553a2` 与 PR 头 `a4c5221b2dafcb68bcd6b1e3f7176f6b11e3927e` 的树均为 `9cba3b9ca2e472853b2604dcb7296d4e3a25bddb`。该合并提交的 push 工作流为 completed/success。类型单测、迁移构建集成、订阅、CRM、报价快照和备份运行镜像六项全部成功；单独核实 CRM 主回归与新数据库 modules 两个步骤均成功。[main CI #1279](https://github.com/yaemart/huacompanion-ai/actions/runs/49532131512)

从已检取的 origin/main 创建 `codex/shanghai-p2c-delivery-design`。本轮交付设计，审批后另编实施计划。无业务代码、依赖、环境变量、数据库或运行门禁变更。[B15 验收交接](shanghai-p2b-quote-acceptance.md)

## 设计依据

1. [数据与独立状态轴](../planning/shanghai-first-orders/05-data-state.md)、[服务责任](../planning/shanghai-first-orders/06-service-rules.md)、[权限矩阵](../planning/shanghai-first-orders/04-identity-permissions.md)规定资源确认、动作完成、目标结果和付款分开。
2. [迁移验收](../planning/shanghai-first-orders/10-migration-acceptance.md)要求保留旧单、测试并发撤权与部分履约。现有报价服务在确认时留签名回执，发送新版时清空当前确认指针；重建报价会重新生成行 ID。这些是执行中换版设计的起点。
3. 实体设备、目录工作台 S02、真实能力／人员、经营批准与真实资金仍按原各阶段交接跟踪。

## 独立评阅与待决定事项

评阅提出四处影响实施的边界，已在详设 §3–5 逐项补入。历史已履约部分按原证据和单价保留，替补只对剩余量重报。每服务单同时最多一份正式变更，其他草稿确认前重新核对。容量按实际人员／资源池跨动作和团队核算。客户决定采用独立原生授权，明确授予人、撤权级联与旧权兼容。

建项时点按“客户确认后显示待建项，负责人核对后一次建全”起草，客户确认时自动建项保留为备选。以上均为设计提案。P2c 功能和十组验收场景待实施。[详细设计](../superpowers/specs/2026-12-15-shanghai-p2c-delivery-design.md) · [一页小结](../shanghai-p2c-delivery-design-summary.md)

## 本批验证

Node 24.22.1 的 `npm run check` 已通过，1530/1530 单测成功、零跳过，ESLint 零错误、440 条既有警告。设计、小结和交接的 16 处仓内链接逐条解析，DLV01–DLV10 齐全。仅更新 Markdown，P2c 业务验收用例均为未来实施标准。最终提交的分支和 PR CI 以 PR 所列独立运行记录为准。
