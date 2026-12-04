# 能力维护授权与原键回执小结

2026-12-04东京。[设计](superpowers/specs/2026-12-04-shanghai-capability-commands-design.md)、[计划](superpowers/plans/2026-12-04-shanghai-capability-commands.md)、[独立交接](handoffs/shanghai-capability-commands.md)。

接续实核已合并PR202，从最新main72470f5建codex/shanghai-capability-commands。本批只做内部建稿、修订、核实、驳回和暂停服务，复用现有员工授权、团队范围、原生身份复查与能力定义；能力／审计／原键回执同事务提交，重启后继续读取原结果。

任务1纯命令已先RED后GREEN：拒绝客户端指定核实人／时间／状态、范围及关系对象，原意图绑定expectedActorID与teamID；规范化UUID、日期及字段顺序。服务端事务与真实PG验收继续任务2，不把纯测试当成功交付。

普通产品开关及新集合入口继续关闭，无UI、普通HTTP写、价格成本持久化、实际接单或客户材料。不部署、不调用真实业务服务、不操作用户库；新增回执schema只在runner随机虚构库验证，实际结果见独立交接及最终PR精确SHA回执。经营值及人员不补造。
