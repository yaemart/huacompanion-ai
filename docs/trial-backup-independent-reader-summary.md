# B0/B3独立读取工具中文小结

2026-12-04东京。PR196已实核合并；新分支codex/trial-backup-independent-reader基于main c20be75。
[交接及实际验证](handoffs/trial-backup-independent-reader.md)、[计划](superpowers/plans/2026-12-04-trial-backup-independent-reader.md)。

本批把已合并协议的独立读取变成代码，先有界读取与完整核验，再接批准记录和CLI。任务1核心已完成，任务2处理中；现阶段不能当作可直接执行的完整工具或真实B单通过。
新增逻辑逐个校验实际载荷SHA，拒绝同长度损坏、错源／旧batch／时间不匹配和中途指针变化；不只看HEAD长度。B0仅明确NoSuchKey+404可记旧指针不存在，授权／桶／网络异常不能当空态。
任务1实际完整check退出0：1325/1325，lint0错误／439继承警告，备份专项42/42；真实SDK采用无网络内存transport，未访问R2／数据库。最终CLI、复核和精确SHA CI待后续实际回执。
未部署、未改实际env／数据库／依赖，产品开关关闭，未调用真实服务或操作用户库。载荷仅内存核验，因此没有R1落盘输入；故障收尾和R1恢复入口尚待顺序交付，三岗／窗口仍待明确，B0不放行。
