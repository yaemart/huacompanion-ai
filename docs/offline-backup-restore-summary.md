# 离线备份工具一页小结

本批回应“仅用虚构备份补齐工具并提交PR”，从最新main fae0667建立独立任务工作区，保留F02分支。

交付两个入口：本机对象快照受控落盘，以及完整包到新建PG15的隔离恢复。落盘复用固定批次及三载荷完整读回校验，私有目录无覆盖发布；恢复重新验真，严格解析媒体，SCRAM/Unix socket、不监听TCP，不接受外部数据库地址。逐表内容和媒体必须匹配，成功停止自有PG后才发布成功报告。

虚构原生演练覆盖真实dump/restore、系统tar普通GNU格式、媒体和序列值、同数量内容摘要不符、owner/PID启动信息替换拒绝，以及在真实pg_restore等待点发送SIGTERM后非零退出、无成功标记、自有PG停止。另验owner被替换后CLI有界退出且不误发信号，测试随后核实身份清理自身孤儿。文件竞态和标记fsync/close失败均有定点回归。工具与用例均不加载dotenv，不接Render/R2/线上库。

代码没有增加依赖、业务环境键或业务schema/迁移，没有开启发送、清除或强制重试。CI只增一项无网络虚构恢复步骤；公共交接索引不与并行任务争写。最终完整检查和精确提交CI见[独立交接](handoffs/offline-backup-restore.md)及PR回执。

边界：synthetic标记不是任意SQL沙箱；原生隔离不证明不能外连。当前不接实际备份、不演练真实65→82或线上回退；这些须另行批准和无外网环境验收。原始日志/包仅本机私有忽略目录保留，未上传为PR附件。

[工具使用和失败处置](deployments/offline-backup-restore.md) · [设计](superpowers/specs/2026-12-18-offline-backup-restore-design.md) · [实施计划](superpowers/plans/2026-12-18-offline-backup-restore.md)
