# CRM浏览器CI就绪交接

2026-12-04东京。[中文小结](../crm-browser-ci-readiness-summary.md)、[设计](../superpowers/specs/2026-12-04-crm-browser-ci-readiness-design.md)、[计划](../superpowers/plans/2026-12-04-crm-browser-ci-readiness.md)。
已读AGENTS／handoff索引／PR198交接及多电脑规范，status干净、branch -vv保存并fetch；PR198实际merged4f13b504ecc78546b9bddc734825f0929d36b5d0含c5f947e且树相同。既有linked worktree新建codex/crm-browser-ci-readiness，不覆盖旧分支或资料。main合并CI47290021672初查运行中，终态另核；基线Node24.22.1 check1357/1357退出0，锁未变按规范复用现有依赖。
本批只修PR198记录的两个测试竞态；B0/B4现场／R1及经营签认不前移，PR198另两轻微仍后置。产品开关关闭，不改src/scripts/CI/env/schema/依赖；不部署、真实业务服务、用户库或自动合并。
本地相关集成只由既有guarded CRM runner核专用crm_owner集群身份后创建随机测试库，结束只删自建库，不停共享集群、不操作旧数据。公共索引未指定整合者，只在PR提供独立交接链接；后续整合者串行补链。实现、RED→GREEN、实际测试、一次复核及精确SHA CI随后按事实追加，原日志截图仅本机忽略留存。

## 任务1实际结果

真实fetch503仅持有json后，旧unknown检查点稳定RED：actual pending / expected unknown；不是造失败status。修正复用waitUnknownRecovery，屏障中先断言pending，释放后等unknown，核正文与operationKey，再重载及按原键重试也等unknown。原生Enter、1440/390、一次POST及全表零写入断言保留。
Node24.22.1完整check1357/1357退出0（lint0错误／440基线警告，类型／格式／1270文件行长通过）；同一customer-access-http重建原生Next/Chrome专项退出0，runner确认只删该次随机库。任务2及整批复核／精确最终SHA CI尚待，不借此阶段结果外推。
