# 首批订单总计划实施位置

## 2026-12-27 · 方案 C 当前进展

[总计划与企业验收](../../superpowers/plans/2026-12-01-shanghai-first-orders.md) · [P3a 逐批计划](../../superpowers/plans/2026-12-18-shanghai-p3a-funds.md) · [统一剩余路线图](18-release-roadmap.md) · [G1 交接](../../handoffs/shanghai-p3a-acceptance.md) · [路线图交接](../../handoffs/shanghai-release-roadmap.md) · [P3b 分批计划](../../superpowers/plans/2026-12-23-shanghai-p3b-refunds-settlements.md) · [P3b 规划交接](../../handoffs/shanghai-p3b-settlement-plan.md) · [收尾交接](../../handoffs/shanghai-p3b-closeout-p3c-plan.md) · [P3c 分批评审稿](../../superpowers/plans/2026-12-27-shanghai-p3c-operating-metrics.md)

**开发位置。** F01、F02 已合入。#270 已整合平台与外包规划。[F03 隔离存储](../../handoffs/shanghai-p3a-f03-storage.md) 已合并。[F04 原生财务身份](../../handoffs/shanghai-p3a-f04-identity.md) 与 [AI 战略](../../handoffs/ai-agent-strategy.md) 已顺序合并。[F05 授权与回执](../../handoffs/shanghai-p3a-f05-grants.md) 已合并。F06 付款计划、双审和发送已合并。F07 联合签认与存量补签已合并。F08 待核入款与独立核实已合并。F09 分配守恒与分期缺口已合并。F10 入款更正与错单归属已合并。F11 改约重审和待核余款已合并。F12 逐笔转用授权和成对调账已合并。F13 逐项履约资金核验已合并。F14 分角色资金查询与每日对账已合并。F15 原生资金接口和回执查询已合并。F16 员工条款编辑、独立审批与授权管理已合并。F17 财务核款、调账与对账工作台已合并。F18 两客户入口付款条款签认与回执恢复随 PR294 已合并，main CI #1511 已成功。F19 存量盘点、重复升级和只读恢复随 PR296 合入 `1dfbdd3`，F20 随 #297 合入 `a0b5c5f`，main #1526 通过。P3b 计划随 #298 合并，[P3b-01 金额计算](../../handoffs/shanghai-p3b-01-settlement-math.md)随 #299 合并，[P3b-02 退付协议](../../handoffs/shanghai-p3b-02-outflow-protocol.md)随 #300 合并，[P3b-03 退付存储](../../handoffs/shanghai-p3b-03-outflow-storage.md)随 #301 合并，[P3b-04 退付回放](../../handoffs/shanghai-p3b-04-outflow-read.md)随 #303 合并，#302 已复核排期并合并，[P3b-05 逐动作授权](../../handoffs/shanghai-p3b-05-outflow-access.md)随 #304 合并，[P3b-06 售后申请与同意](../../handoffs/shanghai-p3b-06-refund-plan.md)随 #305 合并，[P3b-07 独立审批和逐笔占额](../../handoffs/shanghai-p3b-07-refund-holds.md)随 #306 合并，[P3b-08 原路退付尝试与核实](../../handoffs/shanghai-p3b-08-refund-attempts.md)随 [#307](https://github.com/yaemart/huacompanion-ai/pull/307) 合入 `80322a7`，[main CI #1574](https://github.com/yaemart/huacompanion-ai/actions/runs/51776181784) 8/8 通过。[P3b-09 核退后补款与冲正](../../handoffs/shanghai-p3b-09-refund-corrections.md)随 [#308](https://github.com/yaemart/huacompanion-ai/pull/308) 合入 `1b62049`，[main CI #1579](https://github.com/yaemart/huacompanion-ai/actions/runs/51791747456) 财务项重跑后 8/8 通过。[P3b-10 分段供应应付](../../handoffs/shanghai-p3b-10-supplier-payable.md)随 [#309](https://github.com/yaemart/huacompanion-ai/pull/309) 合入 `49b0a06`，[main CI #1584](https://github.com/yaemart/huacompanion-ai/actions/runs/51842019681) 8/8 通过。[P3b-11 代收划付与退款共用上限](../../handoffs/shanghai-p3b-11-remittance.md)随 [#310](https://github.com/yaemart/huacompanion-ai/pull/310) 合入 `d9b10f9`，[main CI #1589](https://github.com/yaemart/huacompanion-ai/actions/runs/51859474574) 8/8 通过。[P3b-12 伙伴佣金调整](../../handoffs/shanghai-p3b-12-commission.md)随 [#311](https://github.com/yaemart/huacompanion-ai/pull/311) 合入 `a24e0af`，[main CI #1594](https://github.com/yaemart/huacompanion-ai/actions/runs/51878185966) 8/8 通过。[P3b-13 到期、部分结算、争议与追偿](../../handoffs/shanghai-p3b-13-settlement.md)随 [#312](https://github.com/yaemart/huacompanion-ai/pull/312) 合入 `17ab3a0`，[main CI #1599](https://github.com/yaemart/huacompanion-ai/actions/runs/51899942805) 8/8 通过。[P3b-14 每日核对和授权查询](../../handoffs/shanghai-p3b-14-outflow-day.md)随 [#313](https://github.com/yaemart/huacompanion-ai/pull/313) 合入 `897e823`，[main CI #1604](https://github.com/yaemart/huacompanion-ai/actions/runs/51924279593) 8/8 通过。[P3b-15 原生接口及提交结果恢复](../../handoffs/shanghai-p3b-15-outflow-http.md)随 [#314](https://github.com/yaemart/huacompanion-ai/pull/314) 合入 `720b4ec`，[main CI #1609](https://github.com/yaemart/huacompanion-ai/actions/runs/51947718868) 8/8 通过。[P3b-16 员工处理与财务复核](../../handoffs/shanghai-p3b-16-outflow-desk.md)随 [#315](https://github.com/yaemart/huacompanion-ai/pull/315) 合入 `8361999`，[main CI #1614](https://github.com/yaemart/huacompanion-ai/actions/runs/52016299961) 8/8 通过。[P3b-17 两处客户入口与企业自费隔离](../../handoffs/shanghai-p3b-17-outflow-customer.md)随 [#316](https://github.com/yaemart/huacompanion-ai/pull/316) 合入 `d1f18f9`，[main CI #1619](https://github.com/yaemart/huacompanion-ai/actions/runs/52036718414) 8/8 通过。[P3b-18 组合验收与只读恢复](../../handoffs/shanghai-p3b-18-outflow-acceptance.md)随 [#317](https://github.com/yaemart/huacompanion-ai/pull/317) 合入 `725e6a0`，[main CI #1624](https://github.com/yaemart/huacompanion-ai/actions/runs/52083731749) 8/8 通过。P3b 18/18 已合并，G2 隔离验收完成。客户与 AI、经营规则可以并行准备，尚无真实资金或营业放行。

**平台化增补。** [第 14 章](14-provider-platform.md)将服务商准备放到当前经营线，与资金主线并行。[混合订单差异](06-mixed-order-check.md)已记录，F20 核对交付与结算依据，P3b、P3c 验退款、应付及贡献，P4 验人工调度，P5b 再做入驻和任务门户。T16–T20 的分期结果按[混合场景记录](06-mixed-order-check.md)和各批交接核对；已验部分不重复开发，未验的门户与经营分析部分继续保留。第 16 章 T21–T32 按人工／系统适用阶段验收，不统一加为首单前置。P5 顺序调整、扩城与开放交易均待另审。

### 合并证据

按 main 第一父提交顺序列出 #262 之后至 #317 的合并。F20 从 #296 开发，整合 #295 的路线图。每行保留其合并提交自身的 push CI。

| PR                                                          | 合并提交  | main CI                                                                            | 独立交接                                                                                                                     |
| ----------------------------------------------------------- | --------- | ---------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| [#266](https://github.com/yaemart/huacompanion-ai/pull/266) | `2552657` | [#1359 · 7/7](https://github.com/yaemart/huacompanion-ai/actions/runs/50405007282) | [虚构备份落盘与本机隔离恢复](../../handoffs/offline-backup-restore.md)                                                       |
| [#264](https://github.com/yaemart/huacompanion-ai/pull/264) | `0d1c30c` | [#1362 · 7/7](https://github.com/yaemart/huacompanion-ai/actions/runs/50412750731) | [F02 命令、摘要与回执](../../handoffs/shanghai-p3a-f02-protocol.md)                                                          |
| [#263](https://github.com/yaemart/huacompanion-ai/pull/263) | `a641ab3` | [#1365 · 7/7](https://github.com/yaemart/huacompanion-ai/actions/runs/50419926597) | [中英文售前 50 题](../../handoffs/shanghai-presales-dialogues.md)                                                            |
| [#265](https://github.com/yaemart/huacompanion-ai/pull/265) | `15e6f65` | [#1368 · 7/7](https://github.com/yaemart/huacompanion-ai/actions/runs/50477458381) | [客户分类、会员与 AI 售前方案](../../handoffs/shanghai-customer-ai-design.md)                                                |
| [#267](https://github.com/yaemart/huacompanion-ai/pull/267) | `90200bc` | [#1371 · 7/7](https://github.com/yaemart/huacompanion-ai/actions/runs/50485451164) | [双语资料与首次离线验收](../../handoffs/shanghai-presales-offline.md)                                                        |
| [#268](https://github.com/yaemart/huacompanion-ai/pull/268) | `55fe502` | [#1374 · 7/7](https://github.com/yaemart/huacompanion-ai/actions/runs/50492806961) | [私密材料拦截、真人接手与摘要](../../handoffs/shanghai-presales-private-handoff.md)                                          |
| [#269](https://github.com/yaemart/huacompanion-ai/pull/269) | `f74935e` | [#1377 · 7/7](https://github.com/yaemart/huacompanion-ai/actions/runs/50535588343) | [引用段落与意图澄清](../../handoffs/shanghai-presales-citations-clarification.md)                                            |
| [#270](https://github.com/yaemart/huacompanion-ai/pull/270) | `318a08d` | [#1382 · 7/7](https://github.com/yaemart/huacompanion-ai/actions/runs/50545059028) | [方案 C](../../handoffs/shanghai-first-orders-plan-integration.md)及[平台规划](../../handoffs/shanghai-provider-platform.md) |
| [#271](https://github.com/yaemart/huacompanion-ai/pull/271) | `7ec67c3` | [#1387 · 8/8](https://github.com/yaemart/huacompanion-ai/actions/runs/50554866803) | [PG15 隔离运行器与追加存储](../../handoffs/shanghai-p3a-f03-storage.md)                                                      |
| [#272](https://github.com/yaemart/huacompanion-ai/pull/272) | `82d4257` | [#1396 · 8/8](https://github.com/yaemart/huacompanion-ai/actions/runs/50567512127) | [财务岗位与原生会话](../../handoffs/shanghai-p3a-f04-identity.md)                                                            |
| [#273](https://github.com/yaemart/huacompanion-ai/pull/273) | `33090ba` | [#1399 · 8/8](https://github.com/yaemart/huacompanion-ai/actions/runs/50570151222) | [十年 AI 战略与智能体接入](../../handoffs/ai-agent-strategy.md)                                                              |
| [#274](https://github.com/yaemart/huacompanion-ai/pull/274) | `0aa2a3d` | [#1404 · 8/8](https://github.com/yaemart/huacompanion-ai/actions/runs/50577176693) | [资金授权与回执](../../handoffs/shanghai-p3a-f05-grants.md)                                                                  |
| [#275](https://github.com/yaemart/huacompanion-ai/pull/275) | `0812f59` | [#1411 · 8/8](https://github.com/yaemart/huacompanion-ai/actions/runs/50585369936) | [第 16 章服务商运营与交易保障](../../handoffs/shanghai-provider-governance.md)                                               |
| [#276](https://github.com/yaemart/huacompanion-ai/pull/276) | `acba379` | [#1414 · 8/8](https://github.com/yaemart/huacompanion-ai/actions/runs/50591173486) | [F06 付款计划与双审](../../handoffs/shanghai-p3a-f06-terms.md)                                                               |
| [#277](https://github.com/yaemart/huacompanion-ai/pull/277) | `76f67ea` | [#1419 · 8/8](https://github.com/yaemart/huacompanion-ai/actions/runs/50604125725) | [F07 联合签认与存量补签](../../handoffs/shanghai-p3a-f07-confirm.md)                                                         |
| [#278](https://github.com/yaemart/huacompanion-ai/pull/278) | `6808a9e` | [#1424 · 8/8](https://github.com/yaemart/huacompanion-ai/actions/runs/50611759857) | [F08 待核入款与独立核实](../../handoffs/shanghai-p3a-f08-payments.md)                                                        |
| [#279](https://github.com/yaemart/huacompanion-ai/pull/279) | `8417210` | [#1431 · 8/8](https://github.com/yaemart/huacompanion-ai/actions/runs/50619277704) | [F09 分配守恒与分期缺口](../../handoffs/shanghai-p3a-f09-allocations.md)                                                     |
| [#280](https://github.com/yaemart/huacompanion-ai/pull/280) | `feb0394` | [#1440 · 8/8](https://github.com/yaemart/huacompanion-ai/actions/runs/50628815899) | [手机端设计规划](../../handoffs/mobile-design-program.md)                                                                    |
| [#281](https://github.com/yaemart/huacompanion-ai/pull/281) | `0440be7` | [#1445 · 8/8](https://github.com/yaemart/huacompanion-ai/actions/runs/50632738045) | [M01 双语原型](../../handoffs/mobile-m01-prototype.md)                                                                       |
| [#282](https://github.com/yaemart/huacompanion-ai/pull/282) | `feb1430` | [#1450 · 8/8](https://github.com/yaemart/huacompanion-ai/actions/runs/50636695833) | [F10 入款更正与错单归属](../../handoffs/shanghai-p3a-f10-corrections.md)                                                     |
| [#284](https://github.com/yaemart/huacompanion-ai/pull/284) | `3a70327` | [#1455 · 8/8](https://github.com/yaemart/huacompanion-ai/actions/runs/50680514301) | [F11 改约重审与保留部分](../../handoffs/shanghai-p3a-f11-amendments.md)                                                      |
| [#285](https://github.com/yaemart/huacompanion-ai/pull/285) | `c631ca2` | [#1460 · 8/8](https://github.com/yaemart/huacompanion-ai/actions/runs/50692901786) | [F12 逐笔转用授权与成对调账](../../handoffs/shanghai-p3a-f12-transfers.md)                                                   |
| [#286](https://github.com/yaemart/huacompanion-ai/pull/286) | `558b967` | [#1465 · 8/8](https://github.com/yaemart/huacompanion-ai/actions/runs/50782570502) | [F13 逐项履约资金核验](../../handoffs/shanghai-p3a-f13-gate.md)                                                              |
| [#283](https://github.com/yaemart/huacompanion-ai/pull/283) | `2b6443c` | [#1472 · 8/8](https://github.com/yaemart/huacompanion-ai/actions/runs/50794245002) | [M02 手机公开页面](../../handoffs/mobile-m02-public.md)                                                                      |
| [#287](https://github.com/yaemart/huacompanion-ai/pull/287) | `d6a5a36` | [#1477 · 8/8](https://github.com/yaemart/huacompanion-ai/actions/runs/50804242608) | [F14 分角色资金查询与每日对账](../../handoffs/shanghai-p3a-f14-reconciliation.md)                                            |
| [#288](https://github.com/yaemart/huacompanion-ai/pull/288) | `19f1e40` | [#1480 · 8/8](https://github.com/yaemart/huacompanion-ai/actions/runs/50811289300) | [M03 手机客户中心](../../handoffs/mobile-m03-customer.md)                                                                    |
| [#289](https://github.com/yaemart/huacompanion-ai/pull/289) | `7b9f1b6` | [#1487 · 8/8](https://github.com/yaemart/huacompanion-ai/actions/runs/50821759110) | [M04 手机客服与员工编辑](../../handoffs/mobile-m04-support.md)                                                               |
| [#290](https://github.com/yaemart/huacompanion-ai/pull/290) | `88f447b` | [#1490 · 8/8](https://github.com/yaemart/huacompanion-ai/actions/runs/50907351450) | [F15 原生资金接口与回执](../../handoffs/shanghai-p3a-f15-http.md)                                                            |
| [#292](https://github.com/yaemart/huacompanion-ai/pull/292) | `1a3ebcc` | [#1501 · 8/8](https://github.com/yaemart/huacompanion-ai/actions/runs/51037869891) | [F16 员工付款条款与审批](../../handoffs/shanghai-p3a-f16-staff.md)                                                           |
| [#293](https://github.com/yaemart/huacompanion-ai/pull/293) | `db4dacc` | [#1506 · 8/8](https://github.com/yaemart/huacompanion-ai/actions/runs/51058135871) | [F17 财务核款、调账与对账工作台](../../handoffs/shanghai-p3a-f17-finance-desk.md)                                            |
| [#294](https://github.com/yaemart/huacompanion-ai/pull/294) | `b5e6d3d` | [#1511 · 8/8](https://github.com/yaemart/huacompanion-ai/actions/runs/51109527665) | [F18 两客户入口付款条款签认与恢复](../../handoffs/shanghai-p3a-f18-customer.md)                                              |
| [#296](https://github.com/yaemart/huacompanion-ai/pull/296) | `1dfbdd3` | [#1518 · 8/8](https://github.com/yaemart/huacompanion-ai/actions/runs/51175875188) | [F19 存量盘点、重复升级与只读恢复](../../handoffs/shanghai-p3a-f19-restore.md)                                               |
| [#295](https://github.com/yaemart/huacompanion-ai/pull/295) | `c1ec988` | [#1521 · 8/8](https://github.com/yaemart/huacompanion-ai/actions/runs/51191922174) | [完整剩余开发与上线路线图](../../handoffs/shanghai-release-roadmap.md)                                                       |
| [#297](https://github.com/yaemart/huacompanion-ai/pull/297) | `a0b5c5f` | [#1526 · 8/8](https://github.com/yaemart/huacompanion-ai/actions/runs/51305248017) | [F20 整单资金验收与 P3b 交接](../../handoffs/shanghai-p3a-acceptance.md)                                                     |
| [#298](https://github.com/yaemart/huacompanion-ai/pull/298) | `058de2b` | [#1529 · 8/8](https://github.com/yaemart/huacompanion-ai/actions/runs/51321051914) | [P3b 退款与结算分批计划](../../handoffs/shanghai-p3b-settlement-plan.md)                                                     |
| [#299](https://github.com/yaemart/huacompanion-ai/pull/299) | `636dedf` | [#1534 · 8/8](https://github.com/yaemart/huacompanion-ai/actions/runs/51334564858) | [P3b-01 退款上限与应付余额](../../handoffs/shanghai-p3b-01-settlement-math.md)                                               |
| [#300](https://github.com/yaemart/huacompanion-ai/pull/300) | `67be5a0` | [#1537 · 8/8](https://github.com/yaemart/huacompanion-ai/actions/runs/51347193428) | [P3b-02 退付协议](../../handoffs/shanghai-p3b-02-outflow-protocol.md)                                                        |
| [#301](https://github.com/yaemart/huacompanion-ai/pull/301) | `5ecdc49` | [#1544 · 8/8](https://github.com/yaemart/huacompanion-ai/actions/runs/51443722752) | [P3b-03 退付存储](../../handoffs/shanghai-p3b-03-outflow-storage.md)                                                         |
| [#303](https://github.com/yaemart/huacompanion-ai/pull/303) | `ba349e5` | [#1551 · 8/8](https://github.com/yaemart/huacompanion-ai/actions/runs/51565687216) | [P3b-04 退付回放](../../handoffs/shanghai-p3b-04-outflow-read.md)                                                            |
| [#302](https://github.com/yaemart/huacompanion-ai/pull/302) | `9adf5a1` | [#1554 · 8/8](https://github.com/yaemart/huacompanion-ai/actions/runs/51577218419) | [排期复核](../../handoffs/shanghai-release-calendar-1224.md)，报价快照重跑通过                                               |
| [#304](https://github.com/yaemart/huacompanion-ai/pull/304) | `2d7740a` | [#1559 · 8/8](https://github.com/yaemart/huacompanion-ai/actions/runs/51598745707) | [P3b-05 逐动作授权](../../handoffs/shanghai-p3b-05-outflow-access.md)                                                        |
| [#305](https://github.com/yaemart/huacompanion-ai/pull/305) | `49e2b1b` | [#1564 · 8/8](https://github.com/yaemart/huacompanion-ai/actions/runs/51652494762) | [P3b-06 售后申请与同意](../../handoffs/shanghai-p3b-06-refund-plan.md)                                                       |
| [#306](https://github.com/yaemart/huacompanion-ai/pull/306) | `76cd2ba` | [#1569 · 8/8](https://github.com/yaemart/huacompanion-ai/actions/runs/51676819222) | [P3b-07 独立审批和逐笔占额](../../handoffs/shanghai-p3b-07-refund-holds.md)                                                  |
| [#307](https://github.com/yaemart/huacompanion-ai/pull/307) | `80322a7` | [#1574 · 8/8](https://github.com/yaemart/huacompanion-ai/actions/runs/51776181784) | [P3b-08 原路退付核实](../../handoffs/shanghai-p3b-08-refund-attempts.md)                                                     |
| [#308](https://github.com/yaemart/huacompanion-ai/pull/308) | `1b62049` | [#1579 · 8/8](https://github.com/yaemart/huacompanion-ai/actions/runs/51791747456) | [P3b-09 退款冲正与补款](../../handoffs/shanghai-p3b-09-refund-corrections.md)                                                |
| [#309](https://github.com/yaemart/huacompanion-ai/pull/309) | `49b0a06` | [#1584 · 8/8](https://github.com/yaemart/huacompanion-ai/actions/runs/51842019681) | [P3b-10 分段供应应付](../../handoffs/shanghai-p3b-10-supplier-payable.md)                                                    |
| [#310](https://github.com/yaemart/huacompanion-ai/pull/310) | `d9b10f9` | [#1589 · 8/8](https://github.com/yaemart/huacompanion-ai/actions/runs/51859474574) | [P3b-11 代收划付](../../handoffs/shanghai-p3b-11-remittance.md)                                                              |
| [#311](https://github.com/yaemart/huacompanion-ai/pull/311) | `a24e0af` | [#1594 · 8/8](https://github.com/yaemart/huacompanion-ai/actions/runs/51878185966) | [P3b-12 佣金调整](../../handoffs/shanghai-p3b-12-commission.md)                                                              |
| [#312](https://github.com/yaemart/huacompanion-ai/pull/312) | `17ab3a0` | [#1599 · 8/8](https://github.com/yaemart/huacompanion-ai/actions/runs/51899942805) | [P3b-13 结算与追偿](../../handoffs/shanghai-p3b-13-settlement.md)                                                            |
| [#313](https://github.com/yaemart/huacompanion-ai/pull/313) | `897e823` | [#1604 · 8/8](https://github.com/yaemart/huacompanion-ai/actions/runs/51924279593) | [P3b-14 每日核对](../../handoffs/shanghai-p3b-14-outflow-day.md)                                                             |
| [#314](https://github.com/yaemart/huacompanion-ai/pull/314) | `720b4ec` | [#1609 · 8/8](https://github.com/yaemart/huacompanion-ai/actions/runs/51947718868) | [P3b-15 接口与恢复](../../handoffs/shanghai-p3b-15-outflow-http.md)                                                          |
| [#315](https://github.com/yaemart/huacompanion-ai/pull/315) | `8361999` | [#1614 · 8/8](https://github.com/yaemart/huacompanion-ai/actions/runs/52016299961) | [P3b-16 员工及财务复核](../../handoffs/shanghai-p3b-16-outflow-desk.md)                                                      |
| [#316](https://github.com/yaemart/huacompanion-ai/pull/316) | `d1f18f9` | [#1619 · 8/8](https://github.com/yaemart/huacompanion-ai/actions/runs/52036718414) | [P3b-17 客户与企业隔离](../../handoffs/shanghai-p3b-17-outflow-customer.md)                                                  |
| [#317](https://github.com/yaemart/huacompanion-ai/pull/317) | `725e6a0` | [#1624 · 8/8](https://github.com/yaemart/huacompanion-ai/actions/runs/52083731749) | [P3b-18 组合验收与只读恢复](../../handoffs/shanghai-p3b-18-outflow-acceptance.md)                                            |

### 阶段与剩余条件

当前候选日历、G0–G5 逐阶段验收、可继续推进和负责人确认事项以[第 18 章](18-release-roadmap.md)为统一入口。下表用于现状与证据，不以合并数量计算营业完成率。

| 阶段         | 已有证据                                                                                                                                                                                                                      | 下一步或尚未开放                                                                                                                                                                                         |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P0 经营准备  | 上海、落地协助、驾驶资格办理协助、租车协调的范围已明确                                                                                                                                                                        | [B01–B08 工作稿](12-operating-manual-working.md)逐项补证。B01–02 法定签约主体、商户、币种与开票，B03–04 交付责任与异常退款，B05–06 独立人员、替补、容量、价格和成本，B07–08 材料访问保留规则及内容审核人 |
| P1 客户权限  | [D4c](../../handoffs/crm-d4c-local-acceptance.md)有本地虚构数据的权限、确认及恢复证据                                                                                                                                         | 已核对双企业、共享联系人、个人自费与撤权，主体切换及跨渠道隔离待验。保留独立负控和目标环境验收，grant 同进程恢复不推至跨进程                                                                             |
| P2a 目录     | [受控版本维护](../../handoffs/shanghai-p2a-closeout.md)已实现。[B15](../../handoffs/shanghai-p2b-quote-acceptance.md)已补 S01 实际库标记不符时原生 HTTP 拒绝与恢复                                                            | S02 仍须独立验证退出、换号、撤权后三种迟到响应。真实资格、价格和容量未批准                                                                                                                               |
| P2b 报价     | [B15 组合验收](../../handoffs/shanghai-p2b-quote-acceptance.md)覆盖格式 3 责任、成本隔离、审批、发送和客户确认                                                                                                                | [B11b-M01](../../handoffs/shanghai-p2b-confirm-command.md)旧轨确认后门户读取时间，[B12-M01/M02](../../handoffs/shanghai-p2b-quote-http.md)提交未知的 503 响应、OPTIONS 和 405 响应头仍待补测             |
| P2c 分项交付 | [C01–C11](../../handoffs/shanghai-p2c-closeout-p3-design.md)已完成建项、资源、执行、争议、改约及结案的隔离验收                                                                                                                | 交付演练证明不能作实收依据。实体设备、独立人员和实际履约承诺仍需验收                                                                                                                                     |
| P3 经营账    | [F01](../../handoffs/shanghai-p3a-f01-amounts.md)与 [F02](../../handoffs/shanghai-p3a-f02-protocol.md)完成金额、分期、覆盖及协议。[P3 设计](../../superpowers/specs/2026-12-18-shanghai-p3-finance-design.md)与四项规则已接受 | F01–F20 与 P3b-01–18 均已合并，G1、G2 已通过隔离验收。P3c 15 批待评审，G3 和真实经营准入待验                                                                                                             |
| 客户与 AI    | [客户经营方案](../../superpowers/specs/2026-12-18-shanghai-customer-ai-design.md)纳入总计划。受控原题离线回归通过                                                                                                             | 33、42 题人工意见、陌生问法、需求草稿与企业复订待验。未验证真实模型解决率或外部渠道                                                                                                                      |
| P4 目标环境  | [#266 恢复演练](../../handoffs/offline-backup-restore.md)仅验证虚构包及隔离恢复                                                                                                                                               | P1–P3 和适用经营规则就绪后，在另批批准窗口核对实际 SHA、开关、邮件、真实模型、人员、资金和恢复。本轮不部署，线上版本未核实                                                                               |
| P5 扩展      | 保留活动、服务商门户、推广伙伴、订阅权益顺序                                                                                                                                                                                  | P5d 再评估 VIP 年卡和企业额度。客户分类不授予他单访问权，示例折扣与门槛不用于销售                                                                                                                        |

### 售前回归口径

沿用[原 50 题](../../demos/shanghai-presales-50-dialogues.md)及虚构资料。#267 首轮严格通过 25/50，#268 修复私密材料和接手后 46/50，#269 修复 02、03、07、13 后 50/50。对应分流正确数依次为 48、48、50。[首轮来源映射](../../demos/shanghai-presales-source-map.md)保留初次偏差，[最终小结](../../shanghai-presales-citations-clarification-summary.md)记录修复结果。

中文、英文各 25/25，28 个可答题匹配依据，22 个必转会话进入等待。有具体事项的 20 个接手摘要通过，20、48 题零适配器调用。人工等待不代表已分派或已回复。题库和适配器在开发时可见，线上独立解决率须用实际有效会话另算。

## 历史记录

以下按原日期保留。旧文中的“下一阶段”和当时未完成的验收，以本页上方的新证据更新，未列为通过的延期项仍按各批交接跟踪。

[P3 资金依据、退款与结算详细设计评审稿](../../superpowers/specs/2026-12-18-shanghai-p3-finance-design.md) 覆盖 P3a、P3b 和 P3c 的数据衔接。G1、G2 已在隔离库验收。工时贡献及真实渠道仍待分别实施和批准。

2026-12-18，P2c C01–C11 已合入。[#259](https://github.com/yaemart/huacompanion-ai/pull/259) 对应 `08733bc`，[main CI #1335](https://github.com/yaemart/huacompanion-ai/actions/runs/50175715594) 七项成功。分项交付完成隔离技术验收，进入 P3 人工经营账设计。真实收退款、供应商付款与对外派工仍关闭。[验收与交接](../../handoffs/shanghai-p2c-closeout-p3-design.md)

2026-12-15 更新。#247 已合并，合并提交的六项 CI 均成功。P2c [分项交付详细设计](../../superpowers/specs/2026-12-15-shanghai-p2c-delivery-design.md)已确认由负责人核对后一次建全；[分批实施计划](../../superpowers/plans/2026-12-15-shanghai-p2c-delivery.md)供评审。[验证交接](../../handoffs/shanghai-p2c-delivery-design.md)

## 2026-12-15 P2b 报价组合验收

#246 合并后的 main CI 六项通过。B01–B14 已合并，员工创建／审核／发送、客户明确确认与原键恢复均已有隔离验收。B15 在 [PR #247](https://github.com/yaemart/huacompanion-ai/pull/247) 新增退价重审、已确认历史、前版升级与 P2a S01 的原入口断言。Q01–Q12 和尚待完成的 S02、实体设备及经营验收见 [B15 交接](../../handoffs/shanghai-p2b-quote-acceptance.md)。用户将运营看板漏计纳入 B15，现已接入格式 3 有效发送／确认，原 CSV 仍保留旧口径。下一阶段为 P2c 分项交付。

## 2026-12-10 B05b接续入口（北京时间）

PR221合并main656138d，[CI run1133](https://github.com/yaemart/huacompanion-ai/actions/runs/48533944681)工作流及6作业成功已核后，接续[B05b签名回执／独立提交核实](../../handoffs/shanghai-p2b-receipts.md)。当前无报价命令或HTTP/UI放行；本批实际闭合B05且经用户合并、核新main CI后才进入B06。

## 2026-12-10 B05a接续入口（北京时间）

PR220合并main7886511，[CI run1128](https://github.com/yaemart/huacompanion-ai/actions/runs/48419168224)总流程／6作业成功已核，接续[B05a锁序／门禁／原生证明](../../handoffs/shanghai-p2b-core.md)。完整原型489行超400硬限，按计划拆B05a/B05b；签名回执与独立COMMIT核实须用户合并本批、核main后另开，整体B05未完成，不提前进入B06或放行业务。

## 2026-12-09 B04b接续入口（北京时间）

PR219合并main3f3eee0，[CI run1123](https://github.com/yaemart/huacompanion-ai/actions/runs/48308907826)总流程及6/6作业成功已核，接续[B04b证明／回执存储](../../handoffs/shanghai-p2b-evidence-storage.md)。本批补隐藏证明／回执及精确绑定，不开放报价命令；本批经用户合并并核main后才进入B05原生身份／锁序／签名回执基础。

## 2026-12-09 B04a接续入口（北京时间）

PR218合并main49b7c49，[CI run1116](https://github.com/yaemart/huacompanion-ai/actions/runs/48286638355)已实核6/6及总流程成功后接续[B04a私有成本与提交完整性](../../handoffs/shanghai-p2b-cost-storage.md)。按计划成本／证明回执边界拆B04，本批只做隐藏成本快照及quote/link/cost整行提交；B04b须用户合并本批并核main后另开，无可用报价命令或HTTP/UI放行。

## 2026-12-09 B03接续入口（北京时间）

PR217已合并main b955aba，[CI run1111](https://github.com/yaemart/huacompanion-ai/actions/runs/48187782283)已实核5/5成功后实施[B03公开合同／目录引用存储与隔离runner](../../handoffs/shanghai-p2b-storage.md)。实际源码能在400硬限内，公开合同与目录引用同批完成；当前仅隐藏存储基础，不是可用报价服务。成本／证明／回执及完整原子链留B04以后，下一批须用户合并并核main CI。

## 2026-12-09 B02b接续入口（北京时间）

PR216已合并main `5956444`，[CI run1106](https://github.com/yaemart/huacompanion-ai/actions/runs/48174826740)已实核5/5成功，接续[B02b审核／确认纯协议](../../handoffs/shanghai-p2b-protocol.md)。B02a/B02b共同覆盖纯合同／公开指纹／员工客户wire／审核集合／私有摘要；当前无存储、权限服务或UI调用者，完整P2b尚未完成。本批复核及最终SHA CI见PR回执；须用户合并并核main后进入B03。

## 2026-12-08 B02接续入口（北京时间）

PR215已合并main `c458e8a`，[CI run1101](https://github.com/yaemart/huacompanion-ai/actions/runs/48060018587)已实核5/5成功。当前实施[B02a冻结合同与公开指纹](../../handoffs/shanghai-p2b-frozen-contract.md)，B02按400行硬限分合同／公开指纹与审核／确认协议／私有摘要两个顺序子批；整体B02未完成，本批无数据库／API／UI接线，后续须用户合并本批并核main。

## 2026-12-08 B01接续入口（北京时间）

分批计划已获用户接受，PR214已合并main `0585d11`，[CI run1096](https://github.com/yaemart/huacompanion-ai/actions/runs/48049520602)五作业已实核全部成功。当前仅实施[B01创建意图纯契约](../../handoffs/shanghai-p2b-contract.md)，没有数据库／API／UI调用者；B02及以后仍顺序等待本批评审合并。

## 2026-12-08设计／计划形成记录（北京时间）

用户已接受[P2b责任报价详细设计](../../superpowers/specs/2026-12-08-shanghai-p2b-quotes-design.md)。PR214原设计提交`3d0e4e3`的[push run1092](https://github.com/yaemart/huacompanion-ai/actions/runs/47938056728)及[PR run1093](https://github.com/yaemart/huacompanion-ai/actions/runs/47938149007)已实核各5/5 success，随后补[分批实施计划](../../superpowers/plans/2026-12-08-shanghai-p2b-quotes.md)，[交接及范围](../../handoffs/shanghai-p2b-quotes-design.md)。15个工程验收边界不等于固定PR数；首批只做B01纯契约，须先由用户评审计划、合并PR214并核合并main。本轮没有业务代码、迁移或功能开放，P2a S01/S02等延期保留。

## 2026-12-07历史实施位置（北京时间）

[PR212](https://github.com/yaemart/huacompanion-ai/pull/212)已合并，最新基线为`893a980872bd205d6adbe30ebdd2f9f2179504b8`。[P2a任务3–5收口对照](../../handoffs/shanghai-p2a-closeout.md)逐项登记已实现、已验收与延期，合并提交CI和本次文档提交CI分别核实；不借源分支绿色替代main终态。

| 阶段                    | 当前事实                                                                               | 后续入口                                                                |
| ----------------------- | -------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| P0／经营规则            | 已确认总体范围；B01–B08实际值与适用批准仍未齐，演示fixture不是经营事实                 | 逐项核实主体、责任、人员、价格、退款及材料规则                          |
| P1／客户权限            | 既有本地核心成功证据保留，不重做已验内核                                               | 目标环境与适用人工验收仍受原门禁约束                                    |
| P2a／能力与价格成本版本 | PR202–207、209、211、212完成能力／版本服务、批准退役、内部可用价格查询及价格维护工作台 | 收口验收已列证据；S01独立HTTP负控与继承轻微项保留；能力维护仍为内部服务 |
| P2b／责任报价           | 尚未接入价格／范围／六方责任／条款冻结及新审核确认指纹                                 | 本收口PR合并后从最新main开展详细设计                                    |
| P2c／分项交付           | 尚未完成逐子项安排、暂停、改期、完成及取消                                             | P2b后顺序实施，复用现有服务单                                           |
| P3／经营账              | 收款分配、退款结算、工时成本和归因尚无完整闭环                                         | P3a→P3b→P3c                                                             |
| P4／试营业与P5扩展      | 历史受限站及备份证据保留，不能代表最新main已部署                                       | 指定版本目标环境验收、经营确认及营业签认；扩展继续后置                  |

下一业务主线为P2b详细设计。P2a受控技术收口不等于完整P2或真实可售；价格维护写入仍仅允许专用runner随机虚构库，不部署、不开放真实业务。对照内列出的延期没有新证据不得自动销项。

## 以下为2026-12-04历史进展映射

2026-12-04（东京时间）。这是对总计划的进展映射，不是营业批准，也不替代各批原始验收。

## 已核实基线

- 本轮重新fetch，origin/main为`05c6f619b6ce6c965f6f642ad413c16f42b550f9`。
- [PR199](https://github.com/yaemart/huacompanion-ai/pull/199)实际merged，源提交为`3a871092c7f796d6f81e3e77895034befcffc0c6`；合并树和源树相同。
- 源提交两套CI已在PR199实际核实；合并后的[main CI](https://github.com/yaemart/huacompanion-ai/actions/runs/47300267374)本轮首查运行中，随后实核attempt1 completed/success，4/4作业和订阅、CRM/modules、隔离备份／runtime步骤均成功。不能借源提交的绿色替代这次终态。
- 本地工作区起始干净；旧分支和既有linked worktree保留，新建`codex/shanghai-p2a-design`。只改本批文档，公共handoff/progress不争写，独立交接由PR提供。

## P0–P5与现有成果对应

| 阶段                | 当前事实与证据                                                                                                                                                                                         | 还缺什么／进入条件                                                                                                   |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------- |
| P0 经营规则         | 总体方案、上海、英文前台／中文运营、三类协助服务已确认；电商与华伴独立                                                                                                                                 | B01–B08具体经营值未齐，不能把方案确认当作主体、价格、退款或人员批准                                                  |
| P1 客户权限         | D3a、D3b及受控本地D4c已逐批合并；真实转换、授权、确认、原键恢复与并发有本地虚构环境证据；[D4c小结](../../crm-d4c-local-acceptance-summary.md)、[PR199交接](../../handoffs/crm-browser-ci-readiness.md) | 目标环境放行、独立人员和人工验收、尚未覆盖的明确负控仍依各门禁处理；不重做已验内核，不宣布整个P1已上线               |
| P2 服务／报价／交付 | 现有目录、服务商、条款模板、版本报价和分项成本可复用                                                                                                                                                   | P2a价格／成本版本及具体能力门禁；P2b六方责任和报价快照；P2c分项交付尚未交付                                          |
| P3 经营账           | 现有服务单、工作流与报表框架可复用                                                                                                                                                                     | P3a付款核实／分配、P3b退款／应付结算、P3c工时／成本／归因及统计，尚无完整闭环                                        |
| P4 接入／试营业     | 就绪审核包、历史受限站及首次备份恢复、独立读回和受控故障收尾已有对应记录                                                                                                                               | 最新候选SHA的目标环境验收、B0–B5现场及R1、真实接入与五种营业演练、适用经营确认和营业签字；历史站不是当前版本上线证明 |
| P5 扩展             | 仅总体顺序及部分内容展示基础                                                                                                                                                                           | 活动售票、服务商门户、伙伴查询、订阅权益后置，不作为首单前置                                                         |

P1本地成功范围见原交接：apply／confirm跨进程重启，grant同进程丢响应恢复；不要写成grant跨重启也已验证。D4c仍有独立负控补充项，PR198/199的轻微延期见原交接，不自动升级成阻挡全部设计的理由。

## 后续顺序与营业能力

| 顺序 | 工作包                                          | 完成后具备什么                             | 仍不能据此宣称什么                     |
| ---- | ----------------------------------------------- | ------------------------------------------ | -------------------------------------- |
| 1    | 本批P2a详细设计、进展映射、经营字段收口         | 工程师能按明确契约实现；经营者能逐动作决策 | 尚无新产品代码、可售价格或营业授权     |
| 2    | P2a1能力与版本内核→P2a2受控员工维护（逐批合并） | 虚构环境维护服务能力和售价／预计成本版本   | 未与新责任报价连接，不能发送真实报价   |
| 3    | P2b责任报价与价格快照                           | 内部可审核、冻结并确认完整分项方案         | 确认不代表到账；资金／交付闭环未完成   |
| 4    | P2c服务单交付子项                               | 混合套餐逐项安排、完成、暂停和改期         | 无资金账仍不具备营业闭环               |
| 5    | P3a→P3b→P3c                                     | 核实收款、退款结算、工时成本与贡献可核对   | 不替代真实渠道、恢复或上线签认         |
| 6    | P4适用确认、指定版本受限站验收与限量营业签字    | 经批准的范围可承接首批真实单               | 不自动开放活动、订阅、多城市或无限咨询 |

这是六个主要业务开发工作包P2a／P2b／P2c／P3a／P3b／P3c，加经营、环境和验收里程碑；不是“再六个PR就上线”，不承诺固定PR数或日期。P2a再拆是实施预算建议，不改总阶段编号。

## 本批调整及待确认

保留既有P1权限、原键恢复、报价审批及P2–P5顺序；替换总计划顶部“停在PR171”的进展解释。P2a原“报价引用冻结”需求仍保留，但实际接线与指纹、责任格式在P2b同批验收；P2a不向旧lineFormat2塞入未识别字段。P2a2后仍不能称完整P2通过。

具体经营值唯一登记入口为[经营手册工作稿](12-operating-manual-working.md)，[B01–B08表](../restricted-trial-readiness/03-business-decisions.md)引用它。未提供项不自动分配给David Gao；已确认的技术管理员／备份职责不等于经营职务。

建议本批之后先评审[P2a设计](../../superpowers/specs/2026-12-04-shanghai-p2a-design.md)及[实施计划草案](../../superpowers/plans/2026-12-04-shanghai-p2a.md)，再实施P2a1。主体、责任、资金和材料决定缺项不妨碍文档及虚构内核设计，但阻挡对应真实发布、报价、资料收集与业务开放。
