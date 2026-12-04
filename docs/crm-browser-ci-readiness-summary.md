# CRM浏览器CI就绪中文小结

2026-12-04东京。PR198已核实合并4f13b50，源c5f947e树相同；从最新main建codex/crm-browser-ci-readiness。
本批按[计划](superpowers/plans/2026-12-04-crm-browser-ci-readiness.md)收口两项已知测试竞态：撤权503后等原请求unknown落定；浏览器实际close后才删除其私有profile。不改业务代码或开关，不部署／真实业务服务／用户库／自动合并。
[独立交接](handoffs/crm-browser-ci-readiness.md)记录实际验证。两项已完成：原生503持有json时先验证pending，释放后等unknown并核原正文原键；浏览器等真实close后核自身profile身份并有限重试删除，双失败同时保留原断言和清理错误。
旧检查点及旧删除算法均实际RED后修正；8项profile回归、完整check1365/1365、两次修正各自重建的customer-access-http均退出0，lint0错误／440基线警告，1272源码文件行长通过。仅8文件，src/scripts/CI/env/schema/依赖及公共索引不改。
已建立草稿[PR199](https://github.com/yaemart/huacompanion-ai/pull/199)；一次fresh整批复核及最终精确SHA CI以PR实际回执为准，不能借PR198或阶段提交绿色。本地未运行完整CRM/modules/subscriptions/Docker，不当本地通过。原始截图日志只留本机忽略归档。
本批不放行B0/B4或R1，人员／窗口／经营待确认仍保留；PR198另两轻微仍后置。所有权不明的目录保留失败证据，不清理他人资料或全局PID，不扩展其他旧浏览器夹具。
