# 每日配套备份与独立告警实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. 推荐本会话内联实施，末尾一次独立复核；用户审核计划后启动。

**Goal:** 不依赖开发电脑开机，在trial Web所属实例制作数据库/图片一致副本，上传私有R2并监控漏跑。

**Architecture:** 现有Web启动器保持默认行为；新备份监督模式默认关闭。启用后由HTTP入口监督Next子进程，
维护时停止业务进程并排空事务、生成一致本地副本，优先恢复网站，再完成R2发布；独立Cron只读检查成功批次。
所有敏感能力以平台秘密管理配置，不提供公开管理HTTP命令或长期SSH。

**Tech Stack:** Node24.22.1、现有Next/Payload、PG15客户端、node:test、S3兼容SDK、Render、Cloudflare R2。

**Spec:** [已批准设计](../specs/2026-12-02-trial-automatic-backup-design.md)。2026-12-02用户确认设计与维护时段，PR179合并cd95f4f。

## Global Constraints

- APP_ENV=trial；业务worker全部关闭，无其他CLI写入，真实表单/客户中心/邮件/AI保持关闭。
- 每日北京时间04:00 / 东京05:00 / UTC20:00，维护窗口目标最多10分钟；调度默认关闭。
- 不修改运行中云端资源；源码经PR/检查/合并/部署前审核后才进入托管验收，不自动合并。
- 单个R2私有桶huacompanion-trial-backups；无公开URL；预算新增5USD/月目标、总100，不是硬限额。
- 不复制源库到现有本机业务库；PG15测试使用新随机隔离库，只监听回环；记录副本不提交Git。
- 14天为最低保留目标；默认不自动删除，不能删除最后两份已验证完整批次。
- 代码一行一语句，目标100字符、最长200；遵守Next本地版本文档，权限变化必须有测试。
- 需要的新依赖仅用于S3兼容传输，更新锁文件；PG15客户端只加运行镜像，不通过npm安装Node。
- 自动清理是后续独立批准的阶段，本计划只提供不删除的保留状态，不配置破坏性生命周期。

## Review Focus

1. 拒绝伪造/未来/陈旧/缺对象完整标记，成功时间只在读回校验后推进（任务2/4）。
2. 半上传、超时、退出信号和部署重启不能留下永久维护或误报成功（任务2/3）。
3. 入口代理不得泄露Basic/Cookie，不能绕过门禁或破坏登录/退出/流式表单（任务3）。
4. 未知数据库写入者、待提交事务、媒体符号链接、超大文件/坏路径必须使本轮失败（任务1/3）。
5. 定时器未运行也能由独立任务报错；同一运行内失败不覆盖最后成功副本（任务2/4）。

## 文件职责与接口

- `scripts/lib/trial-backup-config.mjs`：无副作用环境验证、UTC预约及批次名；只返回缺失键名。
- `scripts/lib/trial-backup-bundle.mjs`：冻结后的文件/数据库清单、稳定摘要、归档安全；不操作调度。
- `scripts/lib/trial-backup-store.mjs`：限桶S3上传/读回，禁止覆盖完整前缀；不处理网站进程。
- `scripts/lib/trial-backup-cycle.mjs`：阶段状态机、deadline、锁、发布完整标记和故障收尾。
- `scripts/lib/trial-backup-gateway.mjs`：入口HTTP代理/维护响应、Next启动退出及就绪检查。
- `scripts/trial-backup-runtime.mjs`：组装入口、每日调度、持久状态恢复，仅供平台命令启动。
- `scripts/trial-backup-check.mjs`：独立只读Cron命令，缺备份/过期/认证失败退出非零。
- `tests/trial-backup-*.test.ts`：纯逻辑、临时目录、假S3与假子进程故障；不使用真实账户。
- `tests/integration/trial-backup.mjs`：新PG15库+真实Next入口+本地S3兼容夹具的配套恢复演练。
- `Dockerfile`、`package.json`、锁文件：PG15工具、SDK、命令和专项测试入口。
- `scripts/render-runtime.mjs`：只增加显式启用分支，默认启动路径不变；原校验不减弱。

## 配置契约

- `TRIAL_BACKUP_ENABLED=false`默认；只有true且完整校验通过才进入新监督模式。
- `TRIAL_BACKUP_SOURCE_SHA`：审核后的40位部署提交；运行镜像来源必须与清单一致，不只信任任意填值。
- `TRIAL_BACKUP_BUCKET=huacompanion-trial-backups`；R2 endpoint必须HTTPS、无userinfo/查询/片段。
- `TRIAL_BACKUP_R2_ENDPOINT`、`TRIAL_BACKUP_R2_ACCESS_KEY_ID`、`TRIAL_BACKUP_R2_SECRET_ACCESS_KEY`只在执行器秘密配置。
- 检查器使用独立`TRIAL_BACKUP_CHECK_*` endpoint/凭据/桶，只读；不接收DATABASE_URL或Web认证秘密。
- `TRIAL_BACKUP_UTC_HOUR=20`；`TRIAL_BACKUP_MAINTENANCE_MS=600000`目标上限，具体阶段受统一deadline约束。
- 运维状态持久化在现有盘内`/app/.local/content-media/.backup-ops`，仅监督器可访问，目录0700、文件0600。
- `.backup-ops`是独立运维命名空间，不属于媒体；新旧媒体清单及归档必须排除该精确子目录，测试锁定此规则。
- 媒体API仍只接受现有UUID.webp文件名，不增加访问运维目录的路由；备份清单禁止引用该目录。
- 运维目录只存小型状态和锁；dump/归档写入独占受限临时目录，预检剩余空间并限制最大包大小，超限失败并恢复访问。
- 不迁移已有图片或更改现有磁盘挂载点；不把秘密放入状态文件或归档。
- 内部Next端口动态/独占，仅127.0.0.1；外部PORT沿用Render，禁止监听第二个公开管理端口。

## 任务1：安全一致副本与配置（任务结束可独立测试）

**Interfaces:** `validateBackupConfig(env)`返回规范配置/键名错误；`canonicalInventory(pool,mediaRoot)`返回表/文件摘要；
`captureBundle(config,{run,inventory,signal})`返回本机受限目录及无秘密清单，不发布云对象。

- [ ] 先读Next本地HTTP/部署文档、现有backup-inventory及目录安全工具；落实上述运维命名空间，检查归档与恢复工具共同排除规则。
- [ ] 先写配置RED：非trial、worker启用、坏endpoint、路径、缺秘密、坏SHA均在任何外部连接前拒绝。
- [ ] 写摘要RED：同数据键序/行序差异仍一致；更改行值、丢媒体、引用缺文件必须失败。
- [ ] 写文件RED：符号链接、路径穿越、盘满、pg_dump失败、异常日志含秘密时不泄露/不生成成功包。
- [ ] 最小实现并运行专项GREEN；PG客户端用15版，不输出连接串，子进程不启用shell拼接秘密。
- [ ] 用新随机PG15库完成真实pg_dump/pg_restore及媒体解包，比较摘要；无用户库/云端连接。
- [ ] `npm run check`及任务专项通过，记录证据后提交。

## 任务2：R2传输与批次状态机

**Interfaces:** `publishBundle(bundle,store,{signal})`返回完整批次；store具备putIfAbsent/get/head；
`runBackupCycle(deps,{deadline})`管理freeze/capture/resume/publish，异常只携带批次与阶段码。

- [ ] RED：任意对象上传失败、读回损坏、清单坏SHA、重复前缀、未来时间、取消均不发布完整标记。
- [ ] RED：捕获后即恢复网站，上传超时不延长维护；finally恢复失败仍保留故障状态并报警。
- [ ] 实现稳定完整清单schemaVersion=1，清单包括来源SHA/UTC窗口/摘要/对象大小，不含账号秘密或行值。
- [ ] 使用唯一运行ID前缀防覆盖；所有对象读回SHA256通过后最后写complete.json；最新索引只允许完整批次。
- [ ] S3适配器限制HTTPS endpoint和桶，固定操作集合，无DeleteObject/桶管理调用。
- [ ] 超时覆盖请求、流与重试总时长；不把SDK默认无限/长重试突破维护deadline。
- [ ] 假S3的真实HTTP读写故障测试GREEN；对部分上传、重复运行、恢复访问失败分别验证状态。
- [ ] 完整check和专项通过，记录证据后提交。

## 任务3：Web监督入口与调度

**Interfaces:** `createGateway({next,gate,health})`；`superviseNext({spawn,port,signal})`；
`startBackupScheduler({clock,state,run})`。任务2消费的freeze/resume必须等待任务3证明进程/事务状态。

- [ ] RED：默认开关未启用时与现有启动行为相同，显式启用但配置不全必须退出而非降级。
- [ ] RED：无门禁401、维护503、health200/noindex，Cookie/请求体/退出/流式响应不被代理改写。
- [ ] RED：维护拒新请求、SIGTERM排空、未知PG客户端/事务、子进程拒退出、内部端口冲突均不开始归档。
- [ ] 实现外部入口存活，Next内部监听回环；未知写入者存在则失败，不能宣称仅停止Next就已冻结所有写入。
- [ ] 调度先占独占文件锁及advisory lock；UTC20预约，重启后按完整批次补跑一次，禁止重入/无限补跑。
- [ ] RED：SIGKILL后持久维护状态、部署重启、时钟回拨、锁文件残留、上一轮尚未恢复均无假成功。
- [ ] 集成真实Next/PG登录退出及虚构图片经代理访问，验证全部原生表单和后台流式响应。
- [ ] 容器增加PG15工具，默认入口保持原状；构建实际镜像并核对工具版本和非root可执行性。
- [ ] 完整check、原trial HTTP回归和本批PG/HTTP集成测试通过，提交。

## 任务4：独立漏跑检查

**Interfaces:** `checkLatestBackup(store,{now,maxAgeMs:93600000})`返回脱敏状态；CLI成功退出0、失败退出非零。
只读检查器只取完整清单、HEAD元数据；不能认为健康探针200意味着备份成功。

- [ ] RED：无清单、26小时过期、未来超5分钟、缺对象/大小不符、R2认证错误、非完整schema均失败。
- [ ] RED：只读store不具写接口；错误输出不得包含URL查询、SDK请求头、凭据或备份正文。
- [ ] 实现CLI默认一次完成，不启动常驻进程；独立凭据与Web隔离。
- [ ] 验证Cron每小时运行、超过26小时报警的时区口径；文档明确告警不代表硬性24小时RPO。
- [ ] 本地HTTP夹具模拟成功/失败/超时，检查退出码和脱敏日志，完整check后提交。

## 任务5：交付、复核与托管启用（需要前一PR合并及平台确认）

- [ ] 更新一页中文小结、handoff、progress，列所有新配置/依赖/磁盘布局与迁移影响。
- [ ] 一次末尾独立复核全部分支；按实际影响校准级别，重要问题单轮RED→GREEN；最后完整检查。
- [ ] 推送分支并fetch比对精确SHA；检查草稿PR每项CI，不把不同提交或本机结果当云端成功。
- [ ] 用户决定合并；不自动合并、部署或从未合并分支发布。
- [ ] 云端创建R2执行/只读凭据前，列明桶范围/实际删除能力和撤销方式；在平台秘密管理配置。
- [ ] 新Render Cron展示实际报价与资源规格后才创建；核实实际告警接收范围。
- [ ] 手动触发同一执行路径，验证维护恢复、R2完整批次下载与隔离恢复，注入漏跑/失败并收到邮件。
- [ ] 验收后才启用UTC20每日调度；保留14天目标，清理默认关闭，至少两完整可恢复批次后再单独确认。

## 完成边界

任务1–4交付的是默认关闭、通过本地故障验收的代码；任务5完成前不能称每日自动备份已上线。
本机原始副本、密钥及截图不入Git。依赖、代理和容器源码需独立审核，不能以本PR文档的测试代替实现测试。

## 自检及待决项

接口顺序：任务1 bundle→任务2发布；任务2 freeze/resume→任务3；任务2完整清单→任务4。
磁盘布局自检：维护标记放现有盘内独立命名空间，图片清单/归档共同排除；无挂载迁移。
这是设计“运维状态与图片分离”的具体落点调整，待用户随本计划审核；必须验证旧恢复脚本兼容。
实施方法建议Native，由当前会话逐任务执行，末尾一次独立复核；不为每项重复派发代理。
