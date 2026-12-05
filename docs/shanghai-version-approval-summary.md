# 任务4批准门禁一页小结

2026-12-05｜上海新机｜分支 `codex/catalog-version-approval`｜基于 `482cad4f4d30db528e06f9c39b21bbce855fac53`

## 已实施

- 经理与管理员均需使用当前原生员工会话；必须由不同于草稿创建人的人批准，管理员自批也拒绝。
- 批准理由须包含非敏感依据编号或链接；锁内重查角色、团队、能力资质、主体状态、暂停和复核期限。
- 阻止同团队同范围已生效价格区间重叠；严格相邻边界可批准。成本冲突按场景区分；绑定能力的成本要求主体和资格匹配。
- 版本、审核人/时间/理由、审计事件和签名回执同事务提交；原请求键可恢复。新增批准事件迁移，已有批准回执时禁止down。

## 验证

- `npm run check`：通过；lint 0错误、440条既有警告；类型/格式/行长通过；单元测试 `1426/1426`。
- `node scripts/test-crm.mjs catalog-version-commands`、`catalog-version-retire`、`modules`：全部退出0。
- `node scripts/test-crm.mjs`：完整CRM日志到达 `CRM test completed`。
- 使用上海本机Node 24.22.1及隔离PostgreSQL 15随机虚构测试库；runner已经smart停止。完整结果见[独立交接](handoffs/shanghai-version-approval.md)。

## 边界与后续

HTTP维护API、UI、公开价格、运营选价、P2b和产品开关仍关闭；没有部署、调用真实服务、操作用户库或个人5432。实现及独立复核head `465a99af7a08fd51be47cec233fdb0024fc559ff` 的push run `47532741306` 与pull_request run `47532781316` 均成功、四项作业全通过。PR #209 仍为草稿未合并；用户审阅并决定是否合并。本次小结文档提交会产生新SHA并触发新的CI。
