# 能力维护授权与原键回执小结

2026-12-04东京。[设计](superpowers/specs/2026-12-04-shanghai-capability-commands-design.md)、[计划](superpowers/plans/2026-12-04-shanghai-capability-commands.md)、[独立交接](handoffs/shanghai-capability-commands.md)。

接续实核已合并PR202，从最新main72470f5建codex/shanghai-capability-commands。本批只做内部建稿、修订、核实、驳回和暂停服务，复用现有员工授权、团队范围、原生身份复查与能力定义；能力／审计／原键回执同事务提交，重启后继续读取原结果。

已实现五动作及严格原意图：当前管理员／主管按team维护，锁内复查权限和原生会话，拒绝客户端指定核实人／时间／状态；核实自身拒绝，修订退出可用状态。回执四字段且签名、SQL不可变；能力／审计／回执同事务，真实中间故障整体回滚，重启后原正文原键返回原版本，不重复写入。

修正后完整check1408/1408、lint0错误／440既有警告、1293文件行长／类型／格式通过；最终修正组合的完整CRM及其后顺序modules均退出0。真实PG覆盖撤权／跨team／原生换号退出／资源暂停竞争、丢应用响应后的跨进程回放、旧行与迁移保护、非零毫秒。真实HTTP能力和回执普通入口逐项501且全表零写入；本批没有HTTP成功豁免。一次fresh复核的四项Important均已真实RED→GREEN：完整draft、COMMIT后独立读回、写后depth0及TRUNCATE保护。延期Minor为事务初始化异常未统一503；最终提交CI按交接和PR203实际回执核销，不借旧结果。

普通产品开关及新集合入口继续关闭，无UI、普通HTTP写、价格成本持久化、实际接单或客户材料。不部署、不调用真实业务服务、不操作用户库；新增回执schema只在runner随机虚构库验证，实际结果见独立交接及最终PR精确SHA回执。经营值及人员不补造。
