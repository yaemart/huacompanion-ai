# P2a任务4B维护读取小结

2026-12-05东京。[设计](superpowers/specs/2026-12-05-shanghai-version-read-design.md)、[计划](superpowers/plans/2026-12-05-shanghai-version-read.md)、[交接](handoffs/shanghai-version-read.md)。

PR205已实核merged9e2576f，包含30e1a2d；fetch后从最新main新建codex/shanghai-version-read，原工作区干净，其他分支/worktree保留。main合并CI47465066644现已实际completed/success，4/4作业及12个关键步骤通过，不借源SHA绿色。

本批只交管理员/本team主管的价格、成本维护读取；kind独立分页、数据库先范围过滤、字段白名单、强制原生身份/只读事务。不是运营可用选项，不增加HTTP/UI或可售批准。批准/退役、经营证据、资格/区间和P2b仍后续。产品开关保持关闭，不部署、不调用真实服务、不操作用户库、不自动合并。

实际check1425/1425，lint0错误/440既有警告，类型/格式/1321文件行长通过；完整CRM后顺序modules均退出0，含新读取专项、旧原键命令和隐藏HTTP240次501。真实PG覆盖101/51分页、当前权限/引用迁队、共享锁两序、原生logout、坏投影与SQLSTATE25006。一次fresh整批复核2重要逐一RED→GREEN修正：强制原生绑定拒绝员工副本、真实稠密数组拒绝空槽；修正后完整check1425/1425、CRM后顺序modules均退出0，src/scripts增删162行。1新轻微及2旧轻微延期，8项裁决与代价见独立交接。最终推送/SHA两套CI按[草稿PR206](https://github.com/yaemart/huacompanion-ai/pull/206)实际回执核销，不预记通过。本地订阅及Docker集成未运行。无schema/迁移/依赖/业务环境变量变化。

最终CI追加发现旧备份故障夹具的就绪/信号竞态：受控反例RED→GREEN后仅修测试顺序，专用原生PG15故障验收12情形及SIGINT清理退出0；最新完整check1426/1426、lint0/440既有警告、类型/格式/1322行长通过。经营源码与c1e2157完全相同，最终新SHA两套CI仍按PR206实际回执核销。
