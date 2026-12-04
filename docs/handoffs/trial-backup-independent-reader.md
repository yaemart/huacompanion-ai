# B0/B3独立读取工具交接

2026-12-04东京。[中文小结](../trial-backup-independent-reader-summary.md)、[实施计划](../superpowers/plans/2026-12-04-trial-backup-independent-reader.md)、[既有操作协议](../deployments/2026-12-04-trial-b0-b4-operation-pack.md)。

## 基线与边界

用户在PR196合并后要求下一步。已读AGENTS／公共索引／PR196独立交接／多电脑规范；status干净，branch -vv和fetch实核。PR196 merged c20be75120147e1ac48fdbc8f456740ed636f6e0，与源8bcef5bd2bb5f1b7b1a36282b61f377205035408文件树一致；从最新origin/main在既有linked worktree创建codex/trial-backup-independent-reader，其他分支和资料保留。main合并CI47262591386初查in_progress，后续实际结果另核。
本批先独立交付B0/B3读取工具；故障收尾入口及R1恢复继续顺序交付，B0不开工。仅源码／测试／本任务文档，无实际env／schema／依赖／CI／部署变化；不进入Render或访问真实R2／用户库，不保存载荷、不备份／恢复／重启或开功能。公共索引整合者未指定，本批在PR提供独立交接，不争写索引。

## 当前进度与实际验证

任务1已实现每次GET上限和完整性核心，CLI及批准记录门禁仍在任务2处理中，不能称完整工具已交付。旧轻量入口和默认64MiB契约保留；新增16KiB元数据有界读取、响应流取消／销毁，固定源／B0／lastSuccess／旧batch，三载荷HEAD及实际GET摘要，首尾固定元数据读回。
Node24.22.1复用锁定依赖。初始备份专项25/25；限额旧实现4项按预期RED，修正后通过；新增核心缺失及B0分支分别看到RED→GREEN。首次完整检查因测试侧联合返回值与SDK工厂类型失败，已以结果分支收窄及真实S3Client＋内存HTTP transport修正，未断言假成功响应；最终任务1完整check已退出0：1325/1325、lint0错误／439继承警告、类型／格式与1258源码行长通过；备份专项42/42。SDK序列化及响应读取真实执行，transport没有网络连接；核心使用内存对象和虚构字节，不是可恢复数据库归档。测试无真实账户、R2、PG或.env读取。
后续任务2完整检查、最终fresh整体复核、推送和精确SHA CI按实际结果追加；当前不预写通过。原始测试日志在本机忽略目录，不上传Git。
