# 华伴平台化与服务商外包规划交接

2026-12-20 · [一页小结](../shanghai-provider-platform-summary.md) · [总计划](../superpowers/plans/2026-12-01-shanghai-first-orders.md) · [服务商路线](../planning/shanghai-first-orders/14-provider-platform.md)

沿用草稿 [#270](https://github.com/yaemart/huacompanion-ai/pull/270) 的总计划整合分支 `codex/shanghai-first-orders-plan-integration`，接续 `f0aed56`。基线及原验证见[上次交接](shanghai-first-orders-plan-integration.md)。本分支串行维护两处公共短索引。仅增补经营规划，不改代码、依赖、数据库、环境变量、开关或线上配置。无部署、外发、真实客户、付款或派工。

## 交付与接续

- 总计划与 00、13 指向 14。08 增加交付质量与内部工时，10 增加 T16–T20 组合验收，12 复用 B01–B08 登记运营证据。首期三类服务、原 P3a 分批及历史勾选不变。
- #270 由用户决定合并。核实最新 main 包含该次整合并且其自身 push CI 成功后再独立开 F03。运营并行准备虚构试做和主备证据，F05 后、F06 前记录混合订单差异。F20 先核对资金与资源条件，P3b、P3c 再验供应商应付和贡献。
- P5b 保留原 E 入驻、F 任务的先后关系。默认 P5 顺序未变，调序、自动化、扩城与平台开放需另审。B 表具体值、试营业和新验收场景均未批准执行。

## 本次验证

- Node 24.22.1。服务商、履约、财务与报价契约专项 `node --experimental-strip-types --test tests/provider-*.test.ts tests/delivery-contract.test.ts tests/finance-*.test.ts tests/quote-v3-contract.test.ts` 通过 61/61。
- `npm run check` 首次在沙箱内 6 项本地端口监听被拒（EPERM）。授权后复跑退出 0，单元 1,583/1,583，零跳过。ESLint 零错误、439 条既有警告，格式、类型、1,649 个源码文件行宽检查通过。
- `node scripts/test-crm.mjs provider-capabilities` 初次连接被沙箱禁止。重试时专用端口 55443 返回 28P01，未通过本机测试库认证，后继 `node scripts/test-crm.mjs delivery-acceptance` 未启动。未变更口令、停止其他实例或放宽校验。本次集成结果须按新提交核对 CI 的 CRM modules 与 delivery 作业。新增 T16–T20 仅为后续验收要求。
- 核对 140 处本地相对链接（公共索引限新增段）、T01–T20 编号、P3a 全文、既有完成标记、公共历史与 T18–T19 算例。原始日志仅保留本机忽略目录 `.local/platform-plan/`，未上传。PR 说明另记新提交 CI 状态。
