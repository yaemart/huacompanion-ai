# B0/B3独立读取工具中文小结

2026-12-04东京。PR196已实核合并；新分支codex/trial-backup-independent-reader基于main c20be75。
[交接及实际验证](handoffs/trial-backup-independent-reader.md)、[使用说明](deployments/2026-12-04-trial-backup-reader.md)、[计划](superpowers/plans/2026-12-04-trial-backup-independent-reader.md)。

本批把已合并协议的独立读取变成代码：有界读取与完整核验、批准记录和CLI均已接通，实际B单执行仍待批准；整体复核和最终提交CI另实核。
新增逻辑逐个校验实际载荷SHA，拒绝同长度损坏、错源／旧batch／时间不匹配和中途指针变化；不只看HEAD长度。B0仅明确NoSuchKey+404可记旧指针不存在，授权／桶／网络异常不能当空态。
任务1完整check退出0：1325/1325，lint0错误／439继承警告；任务2备份专项51/51及类型检查退出0，含9组CLI行为。SDK采用无网络内存transport，部分旧网关用随机回环端口，无真实服务／R2／用户库。一次沙箱EPERM已在获准隔离环境重跑通过，失败与类型修正均记交接；最终完整check、复核与精确SHA CI按实际回执收口。
自检补齐数组batch伪装路径的RED→GREEN后，完整check已退出0：1335/1335、lint0错误／439继承警告、1261源码行长通过，备份专项52/52；11文件／相对链接核对通过，脚本新增307／删除15行。最终提交复核、推送一致性及两套CI在[草稿PR197](https://github.com/yaemart/huacompanion-ai/pull/197)按精确SHA实际核实，不自动合并。
未部署、未改实际env／数据库／依赖，产品开关关闭，未调用真实服务或操作用户库。载荷仅内存核验，因此没有R1落盘输入；故障收尾和R1恢复入口尚待顺序交付，三岗／窗口仍待明确，B0不放行。
