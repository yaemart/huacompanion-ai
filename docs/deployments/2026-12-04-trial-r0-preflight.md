# R0受限站只读预检与待批操作单

日期：2026-12-04（东京）。状态：R0限定只读核对完成；B0–B5、R1、人工A卡及营业未放行。
[中文小结](../trial-r0-preflight-summary.md)、[独立交接](../handoffs/trial-r0-preflight.md)、[既有发布审核包](2026-12-04-trial-pr192-review.md)、[经营手册0.3](../planning/shanghai-first-orders/12-operating-manual-working.md)。

## 1. 本次授权与版本

用户在本会话接受“下一批仅R0及待批操作单补齐”的建议。仅对已指定的HuaCompanion受限站Web／PG／盘核对版本、保存及实例配置、部署列表、备份状态和测试库迁移／全局开关元数据。
不读取客户正文、账号记录、密码、令牌或密钥值；不调用邮件、支付、供应商、R2载荷读回或业务写入；不保存配置、不重启／部署、不生成备份或恢复、不创建账号／资源、不自动合并。

代码基线为PR194合并后的origin/main385a5fbb343ae6fcaaac53d885c49918a07f4e6c，源bf07e8d86d7ad8436339002dfa51769b36301c01与合并提交文件树相同。拟业务候选仍按既有审核包固定89efd76683057d9c8f06f8f75bd8419c640c4e4b，不能把385或本记录分支HEAD直接部署。
新任务从最新main建立codex/trial-r0-preflight；原PR194已关闭，不在旧分支叠加后续任务。相对main只有本批四文档白名单，无业务源码、依赖、schema、迁移或实际env变化。
合并提交[CI47227869597](https://github.com/yaemart/huacompanion-ai/actions/runs/47227869597)本轮初查运行中，最终按实际回执核实；旧源两套绿色不能替代本次合并CI。本记录最终SHA及其CI另在新草稿PR实际回执登记。

## 2. 取证时间、方式与边界

本次现场观察为2026-12-03T23:35:49.787Z至23:41:02.972Z，即东京2026-12-04 08:35:49至08:41:02。
使用专属Edge标签，只读查看Render服务、Settings、Disk、Environment及部署菜单；仅展开白名单中非秘密的布尔值、地址、来源SHA和备份参数，离开前重新遮蔽。未展开／导出秘密值，未进入环境编辑表单或执行部署菜单动作。
Web Shell实例mr45k的提示符包含指定服务ID；先限定APP_ENV=trial、服务ID、实际容器RENDER_GIT_COMMIT、APP_URL及PG主机，任何不符都在创建DB连接前停止。
PG客户端以default_transaction_read_only=on连接，BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY；SHOW transaction_read_only=on后只SELECT迁移／表数／全局开关。语句超时5秒、锁等待1秒，最终ROLLBACK并end；未初始化Payload、执行迁移、读取业务表正文或更改数据。
备份仅用只读／NOFOLLOW打开既有state.json，未调用会创建目录或写状态的backupState；图片仅数顶层文件／目录，不读图片字节或inventory正文。该信息不是新备份、R2完整性或恢复证据。

## 3. 本轮已核实事实矩阵

| 编号  | 范围及来源         | 本轮结果                                                                                                            | 可证明及限制                                                                                                                  |
| ----- | ------------------ | ------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| R0-01 | Render工作区／Web  | HuaCompanion／hua-trial-web，srv-dc7t9m6q1p3s73ekmnhg                                                               | 指定受限站身份，不是生产站                                                                                                    |
| R0-02 | 平台Live与实例身份 | 44ad78dfb7b7c14ba7a4839ff65401aab027bcb1，dep-dc89muifngtc73crs2pg；实例mr45k，cwd=/app                             | 平台与当前实例身份一致，不代表已更新至89                                                                                      |
| R0-03 | Deploys列表        | 开始及收尾均8次部署，1项Live、7项历史成功，观察时无排队／进行中条目                                                 | 仅该观察窗口，无并发排他锁；B单开始前必须再核队列                                                                             |
| R0-04 | 自动化／来源       | auto-deploy Off、previews Off；跟踪codex/crm-d1d-imported-group-revoke                                              | 不据历史分支选择latest；不证明未来不会由其他操作者触发                                                                        |
| R0-05 | 启动与前置         | node scripts/render-runtime.mjs web；npm run payload -- migrate；./Dockerfile                                       | 只读核对；未删前置命令，未执行migrate                                                                                         |
| R0-06 | 持久盘             | 1GB，/app/.local/content-media；1个顶层普通文件且为WebP，无其他媒体子目录                                           | 目录计数，不是字节摘要或库／图一致性验收                                                                                      |
| R0-07 | 测试PG身份及只读性 | 主机dpg-dc7suftg1s2s7381vca0-a；server_version_num=150020；public108表；readonly=on                                 | 仅元数据，未读用户正文；事务已回滚并断开                                                                                      |
| R0-08 | 迁移名称           | 65项，与main／拟89一致；排序后以换行拼接的SHA-256为d3beb6dd512a78406244367e493d26c860469806ba3f5be310dff8504a8600f7 | 名称一致，不是完整列／索引schema验证或迁移执行                                                                                |
| R0-09 | PG全局设置         | customer.enabled=false、workflow.email_enabled=false；support八项均false，各设置表恰1行                             | 八项为text_chat、ai_reception、voice_messages、transcription、translation、speech_playback、ai_calls、human_calls；未修改设置 |
| R0-10 | 备份本地状态       | phase=serving、inProgress=false、lastAttemptSlot=2026-12-02、attempts=1、lastSuccess=2026-12-02T22:13:01.069Z       | 本地状态指向历史批次，不保证远端内容或新鲜度有效                                                                              |

实例环境读取回执为23:39:08.097Z；PG事务完成回执为23:39:48.725Z。源／合并／文档CI、平台Live、容器环境和DB元数据分别登记，不能互相替代。

## 4. 保存配置与当前实例配置

下表备份组的RUN_ON_START、SCHEDULE_ENABLED、SOURCE_SHA、BUCKET、UTC_HOUR、MAINTENANCE_MS均为TRIAL_BACKUP_前缀的既有变量，非新增名称。
以下保存值来自本次平台白名单查看；实例值来自同服务当前容器Web Shell。两者相符，但没有逐个读取业务进程/proc环境；不能把本次快照当作未来保存／运行配置或排队部署已永久同步。

| 配置组             | 保存配置                                                                                                                    | 当前实例观察                           | 后续处理                                                           |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- | ------------------------------------------------------------------ |
| 环境／语言／地址   | APP_ENV=trial、NODE_ENV=production、SITE_LOCALES=en,zh、APP_URL=https://hua-trial-web.onrender.com                          | 环境／语言相同，地址先通过精确目标门禁 | 保持；NEXT_PUBLIC_FORM_MODE的构建结果未在本次验收                  |
| 门禁／索引／入口   | TRIAL_ACCESS_REQUIRED=true、SEARCH_ENGINE_INDEXING=false、INTAKE_ENABLED=false                                              | 相同                                   | 当前未执行实际A01/A04 HTTP关闭探针，不据配置勾成功                 |
| 外发／AI           | WORKFLOW_MAIL_ENABLED、BUSINESS_AI_ENABLED、SUPPORT_CALL_AI_ENABLED均false                                                  | 相同                                   | 不加入实际凭据或试发；密钥有效性未核                               |
| 其他功能           | VISA_CHECKER_ENABLED、TRIAL_WORKERS_ENABLED、TRIAL_MAINTENANCE均false                                                       | 相同                                   | 未开worker／Cron／维护模式                                         |
| 监督器／触发／来源 | TRIAL_BACKUP_ENABLED=true；RUN_ON_START=false、SCHEDULE_ENABLED=false；SOURCE_SHA=旧44ad完整SHA                             | 相同，与容器RENDER_GIT_COMMIT匹配      | 保留监督器；未临时启用触发                                         |
| 备份参数           | BUCKET=huacompanion-trial-backups、UTC_HOUR=20、MAINTENANCE_MS=600000                                                       | 本次未重复输出后三个实例参数           | 保存值已核，不把10分钟内部上限当恢复SLA                            |
| 四项订阅           | SUBSCRIPTIONS_ENABLED、SUBSCRIPTION_REQUESTS_ENABLED、SUBSCRIPTION_MAIL_LINKS_VERIFIED、SUBSCRIPTION_FEEDBACK_ENABLED均无键 | 均null（未设置）                       | 不是显式false；拟候选配置仍要求另批显式关闭，不在R0补设            |
| 本地许可／schema   | HUA_CRM_ACCEPTANCE、HUA_DEMO_SCHEMA_PUSH均无键                                                                              | 均未设置                               | 拟候选另批显式设置两项为false；R0不补设，不把D4c内部许可移至托管站 |
| 演练标识           | TRIAL_BACKUP_DRILL_ID无键                                                                                                   | 未设置                                 | 继续维持未设置，不填false或复用已释放的旧演练ID                    |
| 检查器隔离         | 未列TRIAL_BACKUP_CHECK_R2_ACCESS_KEY_ID及TRIAL_BACKUP_CHECK_R2_SECRET_ACCESS_KEY                                            | 未读取相关秘密值或测试权限             | 不能据键名缺失证明全部凭据权限／期限已验                           |

环境页面本次完整清单29个键、无关联环境组；只列必要键和差异，不记录秘密。运行实际门禁、密码强度、secret有效期、R2对象和客户授权写入仍各自未验。

## 5. 操作路径核对与未执行分支

### 5.1 平台规则参考

本轮重新阅读Render官方[环境保存规则](https://render.com/docs/configure-environment-variables)、[部署规则](https://render.com/docs/deploys)、[回退规则](https://render.com/docs/rollbacks)，补回前轮轻微延期的三项规则入口。
规则说明Save and deploy会以既有构建应用新环境；Save only只保存，直到后续部署才使用；重新构建的选项会产生新构建。此为平台文档规则，不是本服务保存按钮、旧构建绑定及失败复位已实际验证。
当前菜单只读见Deploy latest commit、Deploy a specific commit、Clear build cache & deploy和Restart service，未选择任何动作。菜单有入口不证明B2可安全复用指定44ad构建。当前环境Edit会涉及敏感表单，本轮未进入、改值或保存；具体获批路径仍须操作前举证，不能凭按钮名称猜测。

平台回退会使用目标部署的构建及其环境设置，同时不会覆盖服务当前保存配置；盘不会随代码回退。相同44ad SHA存在多次部署，不能据SHA相同就认为环境相同；后续必须固定具体deploy ID及当时环境，重核保存配置、当前运行与队列，不选择任意历史44ad或用代码回退冒充数据恢复。

### 5.2 槽位与故障路径

按现有backupSlot规则，R0时UTC减20小时得到slot=2026-12-03，早先lastAttemptSlot=2026-12-02。因此当时没有同slot已尝试的阻塞；该观察不预留槽位，B1必须用实际时钟及状态重新判断。没有force、改时钟、改state或补跑。
故障接手人、适用操作入口、权限、终止／恢复方式与验证记录均待定。源码有监督器信号停止／恢复逻辑，不代表已批准人工Shell命令或平台操作。没有向Web进程发信号、强杀、抹状态、取消队列或尝试故障。
三载荷独立GET与计算摘要仍需明确只读入口、权限、安全临时保管与清理办法；现有checkLatestBackup仅验证complete摘要与载荷HEAD长度。R0没有R2读取，不能勾B3或R1。

## 6. 待批单与人员／经营缺口

| 项目        | 本次结果与状态                                            | 下一门槛／停止条件                                                                                                          |
| ----------- | --------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| R0          | 用户已批准，以上限定只读取证已执行                        | 仅本观察窗口；后续操作须重核身份和漂移，发现真实／非目标资料即停                                                            |
| B0–B4       | 未批准、未执行                                            | 执行／独立复核／故障接手人，目标及具体部署、窗口、写入暂停／解除、旧构建路径、故障操作引用、三载荷只读GET路径均须明确并获批 |
| R1          | 未批准、未执行                                            | 新隔离恢复目标、费用、窗口、同批输入及权限，是否要求本轮新批次实际恢复、RPO/RTO须签认；旧释放窗口不延用                     |
| B5          | 未批准、未执行                                            | 先B3完整性→B4保存／运行／队列复位→所需R1，再独立批准精确89候选；所有业务开关及正常触发仍关闭                                |
| 人工A卡     | 未执行                                                    | B5停写窗口仅适用只读／无业务新增拒绝探针；账号、稿件、发布、撤权等写入卡在窗口结束后另批，A08含通知测试亦另批               |
| 技术人员    | David Gao既有首位管理员、备份恢复负责人已确认；其他仍待定 | R0由本会话Agent只读执行，不自动任命B单执行或独立复核人；文档review不等于现场独立复核                                        |
| 经营B01–B08 | 本轮无新增具体值                                          | 沿经营手册第7、10节补主体、资金、六方责任、退款、容量、价格成本、材料及内容人选，不重复造第二套决定                         |

RPO是可接受的数据丢失时间范围，RTO是可接受的恢复时间；具体值由经营者和执行条件确定，不能从历史一次演练耗时推定。100 USD/月总预算和David既有技术职责继续有效，不构成新增资源或本次具体动作批准。

## 7. 结论、下一步与恢复边界

已取得R0范围内的新鲜配置、身份、部署列表及只读元数据证据；未观察到版本／迁移名称／关闭项漂移。六个拟候选显式关闭项仍未设置：SUBSCRIPTIONS_ENABLED、SUBSCRIPTION_REQUESTS_ENABLED、SUBSCRIPTION_MAIL_LINKS_VERIFIED、SUBSCRIPTION_FEEDBACK_ENABLED、HUA_CRM_ACCEPTANCE、HUA_DEMO_SCHEMA_PUSH，须在另获批准的候选配置操作中设置为false，本轮未改；TRIAL_BACKUP_DRILL_ID维持未设置，不能与六个false项混填。
B单尚不具备开工条件：人员／窗口、指定构建应用及失败收尾、故障接手、三载荷独立读回及既有恢复基线／路径未签认。申请前先补这些输入；新备份在B单获批后的B2/B3产生并核验，不能要求申请前先取得新备份。随后分别请求R1（如要求）与B5授权；不能把R0完成作为可立即部署或接单的结论。
PR195合并后的具体待填页与最新答复见[后续B单准备包](2026-12-04-trial-b0-b4-operation-pack.md)，本页R0时点事实不随文档更新刷新。
任何配置、实际Live、队列、迁移或目标变化都重新预检；不替换固定SHA、不动真实用户库、不修改既有记录或保留策略。本轮没有数据或配置写入需要回退；后续代码回退仍先核schema／语义兼容，数据只到另批新隔离目标恢复。
本地检查、一次独立文档复核、最终分支SHA／推送和新CI的实际回执见独立交接及草稿PR；初轮或其他SHA结果不替代最终结果。
