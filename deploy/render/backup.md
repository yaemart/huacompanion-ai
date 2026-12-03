# 每日配套备份运行说明（尚未启用）

只适用于APP_ENV=trial、业务worker关闭且没有其他CLI写入的当前受限站。
本地测试通过不代表云端自动备份就绪。先合并/核对最终SHA，再准备秘密和托管验收。

## 配置与权限

原启动命令继续为 `node scripts/render-runtime.mjs web`。不设置新开关时完全沿用原启动路径。

| 配置                              | 默认或要求                                                        |
| --------------------------------- | ----------------------------------------------------------------- |
| TRIAL_BACKUP_ENABLED              | 默认false，显式true才使用新监督入口                               |
| TRIAL_BACKUP_SCHEDULE_ENABLED     | 默认false，托管演练完成后才设true                                 |
| TRIAL_BACKUP_RUN_ON_START         | 默认false，首次手动演练设true；完成后移除                         |
| TRIAL_BACKUP_SOURCE_SHA           | 经批准40位提交，须与Render内置RENDER_GIT_COMMIT一致，并核对部署页 |
| TRIAL_BACKUP_BUCKET               | huacompanion-trial-backups                                        |
| TRIAL_BACKUP_R2_ENDPOINT          | 本账户HTTPS S3 endpoint，无路径/查询/用户名密码                   |
| TRIAL_BACKUP_R2_ACCESS_KEY_ID     | 平台秘密配置，限定本桶                                            |
| TRIAL_BACKUP_R2_SECRET_ACCESS_KEY | 平台秘密配置，不入聊天/Git/截图                                   |
| TRIAL_BACKUP_UTC_HOUR             | 固定20（北京时间次日04:00 / 东京05:00）                           |
| TRIAL_BACKUP_MAINTENANCE_MS       | 固定600000，维护目标上限                                          |

首次启用监督模式前TRIAL_MAINTENANCE必须false，原门禁/关闭表单/邮件/AI等约束不减弱。
内部Next独占127.0.0.1:10001（外部PORT恰为10001时改10002）；冲突拒绝启动，不连接未知进程。
Web子进程移除TRIAL_BACKUP_*环境项，不接收R2执行凭据；外部入口仍只使用原PORT。

执行凭据需Object Read & Write，平台实际若包含删除能力必须明确审批；代码不调用删除接口。
检查器单独使用只读本桶凭据；不要共享Web环境组或注入DATABASE_URL/PAYLOAD_SECRET/门禁口令。
R2权限不能天然阻止已授予凭据被其他程序用于删除；本实现不冒称WORM/对象锁。

## 临时隔离演练桶

原站不设置`TRIAL_BACKUP_DRILL_ID`，仍只接受原桶`huacompanion-trial-backups`。
临时副本和它的独立只读检查器显式设置以下非秘密配置，ID在创建前随机生成并核对：

```ini
TRIAL_BACKUP_DRILL_ID=<16位小写十六进制ID>
TRIAL_BACKUP_BUCKET=huacompanion-trial-drill-<相同ID>
TRIAL_BACKUP_SCHEDULE_ENABLED=false
```

空ID、格式不符、原桶、错配的另一演练桶或未显式关闭每日调度，均在外部操作前拒绝。
演练Web初始`TRIAL_BACKUP_RUN_ON_START=false`，不因创建副本自动执行备份；人工演练触发另行落实。
检查器使用相同ID／桶／调度false，只配置其CHECK秘密，不携带原站或演练Web的数据库和登录秘密。
所有对象及桶根`latest.json`都在演练桶。配置匹配不是凭据隔离：执行／检查凭据必须分别只限此演练桶；禁止复制原Web环境组或原执行凭据。
本模式没有任意桶名开关、不新增公开触发接口、不修改原备份格式和成功判定，也不改原站配置。

用户已批准B临时副本、24小时窗口及一次性10 USD预算；计时从首项临时收费资源创建起。
本批先交兼容源码；用户合并并核对实际部署SHA后，再创建独立Web／PG15／图片盘及私有演练桶，使用独立秘密。
验收结束核对资源ID和证据后确认释放，不能把关闭页面或暂停Web视为全部停止计费。必要私有R2证据保留14天，不配置自动删除或Cron。
平台运维邮件在普通演练Web上用受控失败事件验实收；[一次性任务失败不支持Email](https://render.com/docs/notifications)。未创建独立检查任务时，不声称备份漏跑告警已上线。

## 存储与成功判定

原媒体盘不迁移。.backup-ops在盘内，目录0700/文件0600，只存状态与诊断锁，清单及tar排除。
媒体API仍仅接受UUID.webp，不暴露状态目录。数据库锁是运行排他的权威，旧诊断PID不代表仍拥有运行权。
临时备份目录独占0700，每文件64MiB上限、预检至少256MiB空闲；超限失败，不自动升级资源。

新自动批次使用auto/<UTC时间>-<随机ID>/：database.dump、media.tar.gz、inventory.json。
逐对象上传、读回SHA256一致后才发布complete.json，最后更新latest.json。
部分上传不推进成功时间；没有自动删除或生命周期。最新两份验证副本不做删除操作。
旧Compose v1清单继续使用原哈希算法；新自动格式独立，不使历史备份失去恢复校验能力。

一致副本生成时Next停止，未知数据库连接会使该轮失败，公共表被SHARE锁保护，完成后先恢复访问再上传。
恢复Next失败会非零退出监督器，交由平台重新启动；不会仅保留health200而无限维护。
中断运行按持久inProgress及attempts仅允许同一预约一次恢复尝试；正常失败不无限重试。
维护是目标窗口，平台异常、子进程恢复失败仍可能导致更长中断，必须托管注入故障实测。

## 独立Cron

命令：`npm run trial:backup:check`；计划建议`0 * * * *`（UTC，每小时）。
新任务最低1USD/月、按运行时长收费，创建前复核控制台规格及总预算。

只配置TRIAL_BACKUP_BUCKET与以下独立秘密：

- TRIAL_BACKUP_CHECK_ENDPOINT
- TRIAL_BACKUP_CHECK_ACCESS_KEY_ID
- TRIAL_BACKUP_CHECK_SECRET_ACCESS_KEY

检查latest/complete结构与摘要、三个对象存在/大小、未来时间和26小时新鲜度。
失败退出非零，由Render Email/Only failure notifications发送运维通知；仍需核实实际接收人和邮件实收。
本命令不逐小时下载数据库正文；上传执行器已读回字节验证，定期恢复演练另做。
普通捕获/上传失败由脱敏日志记录并最终通过过期检查报警，不承诺即时邮件通知。

## 托管启用顺序

1. PR检查/独立复核/用户合并；验证Linux镜像、PG15工具与非root运行，核对实际部署SHA。
2. 审核并创建执行/只读凭据，在各自平台秘密配置；确认公开访问仍关闭。
3. 建立无其他写入者的人工窗口，先启用监督模式但每日调度关闭，首次启动触发同一自动路径。
4. 确认maintenance503、health200、门禁与员工登录退出、原生表单/后台流式请求、图片恢复正常。
5. 下载新自动批次，恢复到全新隔离库/媒体目标，核对规范化摘要及实际登录、权限、图片。
6. 模拟R2故障、未知连接、中断和恢复失败，核对原站恢复及完整标记不误进；检查告警真实送达。
7. 经上述验收才开启每日调度；移除RUN_ON_START，记录连续成功批次。自动清理仍关闭。

如果回退至旧启动路径，先确保没有运行中的备份，保留运维状态和已验证副本；禁止恢复覆盖源库。
