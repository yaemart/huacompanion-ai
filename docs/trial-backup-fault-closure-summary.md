# 受控故障收尾中文小结

2026-12-04东京。基线为已合并PR197的main cf43c27；分支codex/trial-backup-fault-closure。
[交接与验证](handoffs/trial-backup-fault-closure.md)、[计划](superpowers/plans/2026-12-04-trial-backup-fault-closure.md)、[故障操作卡](deployments/2026-12-04-trial-backup-fault-closure.md)。
已接回备份监督器：重复stop／信号等待同一结果，先停止新派发及转发，再取消并等当前运行，随后关闭子进程、网关和store。10秒只记pending；任何关闭失败记固定阶段名并退出非零，不假报closed。恢复途中收到停止不会重新ready。没有新增HTTP管理入口、产品开关或平台动作。
本机原生验收使用全新随机虚构PG15及HTTP／dump子进程，原6场景扩展为12场景，补启动写入、延迟子进程、文件清理、父IPC丢失；另验两项归属拒绝及外层SIGINT后自建资源结束。挂起仍保留锁及inProgress，测试最后仅清理自己子进程，没有正常关闭结论。仅持有最小虚构schema，不当真实Next、客户交易、65迁移或R1恢复证明。
一次fresh整体复核发现1严重／4重要，单轮TDD修正后实际Node24.22.1完整check1357/1357、备份专项74/74、原生全部检查均退出0，1270源码文件行长通过；lint0错误／440警告（439基线及1项新增安全错误包装警告，底层断言只留私有日志）。子进程等真实close，启动写入纳入收尾，文件残留不能closed；PG持有自建句柄并绑定PID／启动时间，runner中断及IPC丢失均收尾。2轻微延期：永久pending重复观察的回调保留；新检出须已有私有.local，操作卡列前提。
main合并CI首次CRM旧浏览器草稿同步断言失败，已仅重跑失败作业；最终精确SHA两套CI以[草稿PR198](https://github.com/yaemart/huacompanion-ai/pull/198)实际回执为准，不能借旧绿色结果。
开关关闭，无部署、真实服务、用户库或实际env/schema/依赖变化。closed不代B3备份成功／B4配置复位；取消不撤销已提交远端PUT，仍须独立读回。现场时限、R1恢复、三岗和窗口待定，实际B0继续阻塞。原始日志与fixture仅本机忽略保存，未上传；不自动合并。
