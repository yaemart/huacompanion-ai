# 临时隔离演练桶兼容小结

本批为已批准的B方案补齐独立备份桶兼容，避免临时副本覆盖原备份索引。
24小时窗口及一次性10 USD预算已批准；尚未创建临时资源，计时未开始。每日关闭，不建Cron。

## 改动

原站不设置新键，仍只接受原桶huacompanion-trial-backups。
临时副本使用16位小写十六进制TRIAL_BACKUP_DRILL_ID，桶名必须为huacompanion-trial-drill-加相同ID，且每日调度显式false。
执行器与独立只读检查器共同拒绝空ID、格式错误、原桶、其他演练桶、任意桶及未关闭调度。
保留原SHA、HTTPS endpoint、worker关闭和检查器秘密隔离保护，不新增公开触发接口。
配置校验只限定目标；仍须给演练执行器／检查器分别创建仅限新桶的凭据，不能复制原写凭据。

## 验证

配置新增测试先3项失败、再全部通过；默认行为保持，备份专项25项通过。
真实SDK回环HTTP验证PUT／GET／HEAD均使用演练桶，包含latest.json，且请求有签名；只读store不提供写接口。
当前源码重建及全新本机PG15／Next集成退出0，实际验证配套恢复、登录／媒体、损坏上传、未知连接、重启及恢复失败非零退出。
整合PR183前的check退出0，1171/1171、lint0错误／440继承警告，类型／格式／1192文件行长通过。
一次独立复核0严重／0重要／1轻微；轻微的测试初始化异常清理项延期，当前产品行为不受影响，详情见[独立交接](handoffs/trial-drill-bucket.md)。
集成只覆盖本机夹具，不能称云端恢复或邮件实收已完成。最终SHA的CI见[PR185](https://github.com/yaemart/huacompanion-ai/pull/185)实际回执。

## 发布范围与后续

分支codex/trial-drill-bucket从PR184合并后的main895a64e创建；原站44ad78d不变。
无依赖、schema或原站环境变量变更。只新增可选运维配置键TRIAL_BACKUP_DRILL_ID，不设为NEXT_PUBLIC。
代码合并后核对实际部署SHA，再创建临时Web、PG15、图片盘和私有演练桶；不把新镜像称为旧44ad版本。
使用独立秘密，恢复已验证副本；在副本做云端故障和运维邮件实收，不操作原站或原备份。
核对结果及资源ID后确认释放；必要私有R2证据保留14天。预算按实际费用计，超过10 USD或延期需重新报价。

[设计](superpowers/specs/2026-12-03-trial-drill-bucket-design.md)、[实施计划](superpowers/plans/2026-12-03-trial-drill-bucket.md)、[运行说明](../deploy/render/backup.md)。

## PR185文档冲突整合

PR183已合并main3874c50，带入独立交接和公共索引串行规范。本轮继续PR185整合最新main，冲突只在两个公共交接文件。
本任务原完整新增记录逐字保留到[独立交接](handoffs/trial-drill-bucket.md)，main的公共历史原文保留，各仅补一条简短链接。
备份实现与原任务提交相同，传入CRM代码及规范与main相同；没有额外业务改动。
当前组合check1222/1222、lint0错误／440既有警告、类型／格式／1196文件行长通过；重建及全新PG15备份HTTP集成退出0。
本机CRM重建HTTP未运行（本工作区没有自有集群且专用端口已有其他进程），未复用其他任务库；最终SHA的CRM／镜像／订阅CI结果见PR185实际回执。
