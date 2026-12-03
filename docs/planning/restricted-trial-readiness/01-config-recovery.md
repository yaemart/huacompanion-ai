# 配置、发布与恢复审核包

状态：审核材料；本轮没有连接平台、运行配置CLI、创建资源、迁移用户库或部署。所有动作须后续单独授权。参照[证据矩阵](00-evidence.md)及[人工卡](02-manual-acceptance.md)。这不是可直接Apply的Blueprint。

## 候选登记（未填写不执行）

| 项       | 必须登记的内容                                                       | 当前状态                                                 |
| -------- | -------------------------------------------------------------------- | -------------------------------------------------------- |
| 发布候选 | 最终Git SHA、两套CI、镜像摘要、源码／镜像对应关系                    | 本批最终SHA及CI见PR193；部署候选未批准                   |
| 目标绑定 | 工作区、Web／PG／盘的实际ID、环境、域名及PG15身份                    | 现场只读核实待授权；不把历史ID当当前目标                 |
| 资源策略 | 优先复用已有受限站；如需新隔离副本，单列用途、费用、窗口和释放责任   | 不创建资源；100 USD/月总预算已确认，不是新增支出授权     |
| 数据边界 | 仅虚构业务资料；不复制电商或客户资料、本机账户及密钥                 | 测试站与生产／电商独立                                   |
| 变更清单 | 基准SHA→候选SHA的迁移、环境差异、图片盘路径及配置预览                | 本批无schema／依赖／迁移变化；跨历史站升级仍核对累计差异 |
| 人与值守 | 维护、发布、告警、账单、测试人员及替补                               | David为首管理员及备份恢复负责人；其他职责未提供          |
| 恢复输入 | 数据库＋图片同批备份、完整标记／哈希、schema、旧镜像、权限及恢复目标 | 旧成功记录可复用；新候选恢复准备待审核                   |
| 决定     | 批准人、日期、窗口、可执行动作及禁止事项                             | 尚无本批部署批准                                         |

历史deploy/render/blueprint.json固定旧codex/render-trial-preparation，并定义两个付费worker。不得直接Apply、假定branch等于SHA或将待命worker当免费；本轮不修改该模板，后续按已批准目标再制作最小变更。原站是否存在、当前费用及在线SHA本轮未重核。

## 配置审核矩阵

[关闭控制参考JSON](closed-controls.json)仅供审核和回归测试，不被应用／部署工具加载，不含目标、URL、秘密或批准，不是完整env或可执行部署包。复用目标时要明确覆盖旧值，并另核后台全局，不能只检查新增键。

【本轮静态对照】最后记录的旧站源码44ad78dfb7b7c14ba7a4839ff65401aab027bcb1→本批Task1源ed197c2之间，src/migrations、package.json／lock、Dockerfile、历史Blueprint、render-runtime、configure-trial与bootstrap-admin均无Git差异。这减少本批升级项，不证明实际站的已应用迁移、镜像、环境或数据一致；最终候选SHA及实际目标仍逐项核对。

秘密值仅由受控平台管理，不进入Git／聊天／截图；以下只有键名和要求。

订阅例外必核：SUBSCRIPTIONS_ENABLED=false、SUBSCRIPTION_REQUESTS_ENABLED=false、SUBSCRIPTION_MAIL_LINKS_VERIFIED=false、SUBSCRIPTION_FEEDBACK_ENABLED=false。代理在订阅开启时允许匿名GET／HEAD／POST /email-subscription，邮件链接验证开启还允许匿名POST /api/subscriptions/one-click；这些例外不会因customer或邮件总开关关闭而自动消失。A01必须检查具体路径，空探针不带真实令牌／邮箱，不发信、不退订任何人。

| 层             | 候选要求                                                                                                                | 验证方法（待后续执行）                                                        |
| -------------- | ----------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| 运行与构建     | APP_ENV=trial，NODE_ENV=production；APP_URL为目标HTTPS；NEXT_PUBLIC_FORM_MODE=trial在构建时固定                         | 对照构建／运行配置和两语页面；修改公开构建变量必须重建                        |
| 独立数据       | 专用PG15、独立PAYLOAD_SECRET、图片持久盘；HUA_DEMO_SCHEMA_PUSH=false                                                    | 对照服务绑定、迁移记录、文件路径；不用local环境绕迁移                         |
| 门禁           | TRIAL_ACCESS_REQUIRED=true、强独立凭据；SEARCH_ENGINE_INDEXING=false、SITE_LOCALES=en,zh                                | A01：页面／API／图片／静态入口、错误凭据、noindex／no-store；后台再独立登录   |
| 提交与客户     | INTAKE_ENABLED=false；customer-settings.enabled=false；不得注入D4c runner内部放行变量                                   | A04：明确INTAKE_DISABLED503、无新增；有门禁不等于员工或客户授权               |
| 外发与高级功能 | WORKFLOW_MAIL_ENABLED=false、workflow.emailEnabled=false、BUSINESS_AI_ENABLED=false；客服／语音／通话等后台高级开关关闭 | 配置和API双核对，不以隐藏导航代替关闭                                         |
| 执行器         | 不创建新worker；既有TRIAL_WORKERS_ENABLED=false；无Cron                                                                 | 核实实际运行进程和任务来源，不能只看配置文本                                  |
| 备份触发       | TRIAL_BACKUP_SCHEDULE_ENABLED=false、TRIAL_BACKUP_RUN_ON_START=false                                                    | 监督器enabled与自动触发分开；不擅自关闭历史已授权监督器，也不启用调度／检查器 |
| 维护与部署     | 自动部署Off；维护开关TRIAL_MAINTENANCE经授权才切换；单Web负责迁移和图片                                                 | 核对实际deployed SHA和进程；本轮无任何切换                                    |

bootstrap:admin只适用于确实空staff表；已有站不重置管理员、不复制本机身份。trial:configure默认预览也会初始化Payload并连接目标，不能当不接库工具；--apply会事务写全局及审计，只有目标授权后运行，结果需复核。

## 后续获授权后的发布顺序

备份账户另核：桶须私有；执行器读写和独立检查器只读权限分开，检查器不注入Web；登记凭据有效期、目标桶／前缀和秘密管理位置，不记录值。旧演练凭据已释放，不能复用或为填审核包重建；当前实际凭据及费用需现场授权核实。

1. 再fetch，核实候选CI及目标身份；核对预算、账户和范围，缺项停止。
2. 开启经批准维护、停止所有写入者并等在途请求结束；取得数据库＋图片同批完整备份，验证清单／哈希，登记当前schema与镜像。
3. 在隔离新目标预演累计迁移和代码兼容；确认后按批准窗口发布精确SHA，关闭自动schema同步；不从旧分支“最新版本”部署。
4. 对实际已运行SHA、镜像、env／后台全局关闭状态及秘密权限实核；必要配置apply仅在批准的专用测试库执行。
5. 执行A01–A09，留下实际状态、操作者与证据；有失败保持限制，不开放真实业务。此包本身没有执行这些动作。

## 停止与恢复

触发：目标身份／SHA不符、越权、非预期外发／写入、图片损坏、迁移失败、恢复不可验证。先停受影响验收和写入者，保留日志、原正文原键、回执和未知结果；不得清表、重建新意图或覆盖已有库来“修复”。

只回退代码须先证明旧镜像兼容当前schema／文件；不兼容则在新隔离目标恢复配套数据，比较迁移版本、全表／图片指纹、引用、权限和会话，再经批准切换连接。不能仅换旧镜像或覆盖原库；产生新数据后优先前向修复，恢复方案不得丢失它们。

RPO／RTO、备份保留期／检查频率和告警值守目标待负责人填写；历史一次耗时不变成SLA。PR188只证明旧SHA受控恢复／故障与普通平台失败通知，未证明备份过期告警、Cron或所有断电恢复。演练桶至少保留至2026-12-17是既有约定，不是客户材料期限。本轮没有删除备份或轮换凭据。
