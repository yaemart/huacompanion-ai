# P2a任务4C退役小结

2026-12-05东京。[设计](superpowers/specs/2026-12-05-shanghai-version-retire-design.md)、[计划](superpowers/plans/2026-12-05-shanghai-version-retire.md)、[交接](handoffs/shanghai-version-retire.md)。

PR206实际合并71c1239包含c89882a，fetch最新main一致；从该main新建codex/shanghai-version-retire，其他任务保留。合并CI47478130919首查进行中，不借旧源绿色。

本批仅现有命令的内部显式退役及原键恢复：原生当前权限、事务/审计/回执、原定义与审核历史保持，旧报价不变。新增SQL动作约束迁移，approve仍503；整体任务4、运营选价及UI/HTTP/P2b仍后续，经营值不猜填。

产品开关关闭，不部署、不调用真实服务、不操作用户库、不自动合并。实际check1426/1426、lint0/440继承警告、类型/格式/1329行长通过；完整CRM后顺序modules均退出0，含新退役/旧原键与维护读取。真实PG覆盖历史冻结、独立进程丢响应恢复、插入/延迟COMMIT回滚、原生撤权与并发、迁移降级拒绝。src/scripts总增删55行。一次fresh复核及最终SHA CI按[草稿PR207](https://github.com/yaemart/huacompanion-ai/pull/207)实际回执补，不预记通过。
