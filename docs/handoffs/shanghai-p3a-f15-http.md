# P3a F15 原生资金接口与回执查询

2026-12-21 · `codex/shanghai-p3a-f15-http` · [中文小结](../shanghai-p3a-f15-http-summary.md) · [Task 15](../superpowers/plans/2026-12-18-shanghai-p3a-funds.md) · [阶段位置](../planning/shanghai-first-orders/13-implementation-position.md)

## 基线与分工

[#287](https://github.com/yaemart/huacompanion-ai/pull/287) 合入 `d6a5a36cc15987b13f26955ff0c532403cdc244f`，合并树与 `5f22340` 一致。[main #1477](https://github.com/yaemart/huacompanion-ai/actions/runs/50804242608) 8/8 后从该提交开本分支。验证期间 [M03 手机客户中心](mobile-m03-customer.md) 随 [#288](https://github.com/yaemart/huacompanion-ai/pull/288) 合入 `19f1e40`，[main #1480](https://github.com/yaemart/huacompanion-ai/actions/runs/50811289300) 8/8。本分支已快进至该提交，串行补录公共索引。双方无同路径修改，客户报价页面和原生接口组合验收。

## 接口约定

- 员工用原生员工会话访问 `/api/business/finance`，客户用原生 Cookie 访问 `/api/business/customer/finance`。两个入口都按隔离运行标记及实际数据库归属核对，事务内再次核权。沿用报价与履约入口的公共 `quoteHTTP` 在资金模式下先查库归属，非资金模式维持原流程。
- GET 指定 `caseID`。员工可选 `offset`、`limit`、`lineId`。日对账按 `channel`、`merchantAccountID`、`payee`、`currency`、`businessDate` 查询，服务商另带 `providerID`。凭证读取只用同源请求头 `X-Finance-Evidence-Payment` 指定付款编号，另核权限并留审计。客户只读获准的分期投影。
- POST 同源 JSON，不带查询串。正文最多 1,000,000 字节，分配明细与条款行各不超过 30 行。复用 F02 解析和已有命令，不改变历史摘要或审批依据。联合确认仍走原报价确认入口。
- 各自追加 `/receipt?operationKey=<UUID>`，只接受 GET。按原主体和即时权限返回最小结果。提交返回 503 且有 `outcome=commit-unknown` 时仅以原键核对，不另开新键。普通 503 无该标记。返回禁缓存，错误不回显请求或内部异常。

## 验收

Node 24.22.1、PG15，使用独占虚构数据库和真实 Next 构建。首次运行 `node scripts/test-crm.mjs finance-http` 时未注册接口，匿名请求实际 404，预期 401。扩展用例修正了测试夹具撤销后的授权版本，以及已分配服务项应显示该笔付款的预期。

- 整合 #288 后 `npm run check` 退出 0。ESLint 零错误、439 个既有警告，格式、1,730 个文件行宽、类型和 1,586 个单测通过，零跳过。
- `node scripts/test-crm.mjs` 依次运行 `finance` 13 组、`delivery` 10 组和 `quote-snapshot` 13 组均退出 0。报价另含 2 次嵌套升级验收。主线变化时已启动的 `finance-storage`、`finance-identity`、`finance-grants` 在新基线上重跑通过。资金套件各组均报告自有库剩余 0。
- `finance-http` 通过真实员工登录、客户 Cookie、同源校验、受控字段注入、旧版提交、超限正文、30 行成功和 31 行拒绝、分项查询、凭证授权与审计、重启回查及撤权拒绝。仅在隔离库中用延迟触发器模拟实际提交后失去核验条件，确认 503 标记和恢复后原键唯一回执。普通错库场景同时验证原报价、履约入口拒绝且业务快照不变。

## 独立复核后的修正

- 先用实际接口复现两个 200 空结果。员工按编号查不可见订单或按行查不可见明细时改为 404。原 F14 内部列表继续返回空集，授权范围内翻过末页也仍然是空集。
- 复现员工把补签提案的键用于授权时返回 503，以及客户把线索键用于另一补签请求时返回 404。在事务内按已核实的主体域和主体编号检查原动作，跨动作改用同键均返回 409，不追加事件或回执。
- 对仍处于待签状态的同一份报价，旧版请求返回 409，业务快照不变，联合签认成功。已签历史请求用原键重查仍返回原结果。修正后 `finance-http` 和 `finance-confirm` 单独复跑均退出 0。再跑 `npm run check` 和完整 `finance` 均退出 0，1,586 个单测及 13 组资金验收全过。

## 交接边界

不新增迁移、环境变量或真实数据，不改变营业开关。测试只在本次隔离库临时撤下归属标记，恢复后核对回执，由执行器清理测试库。原始日志留在本机忽略目录，无截图上传。待用户决定合并且对应 main CI 全过后再开 F16 员工条款编辑、审批与授权管理。

## 与手机客服主线组合验证

`2eb033f` 在 [push #1485](https://github.com/yaemart/huacompanion-ai/actions/runs/50819158636) 与 [PR #1486](https://github.com/yaemart/huacompanion-ai/actions/runs/50819170818) 均为 8/8。期间 [M04 手机客服](mobile-m04-support.md) 随 [#289](https://github.com/yaemart/huacompanion-ai/pull/289) 合入 `7b9f1b6`，[main #1487](https://github.com/yaemart/huacompanion-ai/actions/runs/50821759110) 8/8。其 18 个文件与 F15 无同路径修改，已原样整合并补公共索引。

组合后重新执行 `npm run check`，格式、1,734 个文件行宽、类型与 1,589 个单测通过，无跳过，ESLint 零错误、437 条警告。`finance-http`、员工手机编辑、公开导航、咨询反馈及回执渲染全部通过。最终组合的两轮 CI 见 [#290](https://github.com/yaemart/huacompanion-ai/pull/290)。
