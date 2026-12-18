# P3a 资金依据分批计划交接

项目负责人已接受 [P3 详细设计](../superpowers/specs/2026-12-18-shanghai-p3-finance-design.md)及四项规则。[分批实施计划](../superpowers/plans/2026-12-18-shanghai-p3a-funds.md) 待评审 · [一页小结](../shanghai-p3a-funds-plan-summary.md)。

## 基线与顺序

- [#260](https://github.com/yaemart/huacompanion-ai/pull/260) 最终提交 `abf394a564575e342ac46f7b64a1d85a0ad959e6` 已合入 `c29f547065d028276aff860fb1c2071f4e7e5148`，合并树与该提交一致。按完整合并 SHA 核实 [main CI #1340](https://github.com/yaemart/huacompanion-ai/actions/runs/50282540741)，7/7 成功，含交付、报价、CRM 和随后全新库 modules。
- 从该合并提交建立 `codex/shanghai-p3a-funds-plan`，本分支串行维护公共索引、总计划及当前实施位置。旧批次交接保留当时状态。设计确认只覆盖技术规则，未批准商户、操作人员、费率或生产准入。
- 按 F01–F20 顺序逐批验收。本批计划获接受且用户合并、核实 main CI 后，仅启动 F01。F01 只定义最小货币单位、分期和覆盖计算，F03 才引入独立运行器。新模式与 FIN 测试尚未执行。

## 实施时要保留的边界

- F04 复用员工原生会话，保留 CRM 运营门禁。F05、F08 以 personID 核实独立人员，管理员、附加角色或第二账号都不能绕过。
- F07 新单同次签认、旧单另补签。F11–F12 对每笔转用另取明示同意，改约与调账分开提交。F13 复核 publicSchedule 对 pending 的现有展示，内部占位不能成为客户承诺。
- F01、F09 区分退付占额与已退后的补款。P3b 接入真实退款、划付与结算事件后，重跑分配、改约、放行和组合验收。P3c 接实际工时成本，历史 paid 和预计成本均不推为真实事实。

## 本批验证

仅修改 Markdown。未修改业务代码、依赖、数据库或环境变量，未调用真实支付渠道。无新增运行行为需要本机数据库集成。原始检查日志保留本机忽略目录 `.local/p3a-plan/`，未上传。

本机 Node 24.22.1 执行 `npm run check`，1,542 项单测全部通过，零跳过，ESLint 零错误、440 条既有警告。结构检查核对 20 个顺序批次、100 个复选步骤、20 个独立测试目标、FIN01–10 和 31 处本地链接。使用 TypeScript 解析 20 段断言，另复算退款后补款、代收共用额度和改约差额。断言仅检查语法，金额仅验证算例，不能作为 P3a 实施通过的证据。
