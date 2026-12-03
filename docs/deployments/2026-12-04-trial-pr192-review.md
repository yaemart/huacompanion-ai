# PR192合并后的受限站部署审核包

状态：**供审阅，尚未批准或执行部署。** 正常运行时每日调度、启动触发及worker继续关闭，不创建Cron；一次人工备份的临时启动触发方案见第5节，尚未获准执行。
日期：2026-12-04（东京时间）。[中文小结](../trial-deployment-review-summary.md)、[交接](../handoffs/trial-deployment-review.md)。

## 1. 固定候选与现有目标

| 项目               | 本轮核对结果                                                                                |
| ------------------ | ------------------------------------------------------------------------------------------- |
| 发布候选           | `57e59b265c1b77b0e3c6b299caeeef5cbc2af32c`，PR192实际合并提交；不是任意时刻的main最新提交   |
| 候选Git tree       | `8984f938849ad9494f0f361dcde34f59375c16f5`                                                  |
| 原站实际运行SHA    | `44ad78dfb7b7c14ba7a4839ff65401aab027bcb1`，本轮部署页和运行环境双核对                      |
| 现有Live deploy    | `dep-dc89muifngtc73crs2pg`；没有触发新部署                                                  |
| 工作区／Web        | HuaCompanion／hua-trial-web，`srv-dc7t9m6q1p3s73ekmnhg`                                     |
| 地址               | `https://hua-trial-web.onrender.com`；不改域名                                              |
| 数据库             | 原trial库，运行连接主机匹配`dpg-dc7suftg1s2s7381vca0-a`；PG版本号150020，public表108张      |
| 图片盘             | 现有1GB，`/app/.local/content-media`；实际读到1个WebP文件，未修改文件                       |
| 原站启动／前置命令 | `node scripts/render-runtime.mjs web`／`npm run payload -- migrate`                         |
| 自动部署／预览     | 控制台均Off；整站门禁与后台登录仍为两层控制                                                 |
| 服务跟踪分支       | 仍为历史`codex/crm-d1d-imported-group-revoke`；禁止使用Deploy latest commit                 |
| 资源与费用         | 复用原Web、PG、盘及原私有R2桶；本轮未创建资源或新增收费项目；不调整规格、不创建worker或Cron |

只读实核时间为2026-12-03T21:40:21.496Z，即东京2026-12-04 06:40。先固定Web ID、运行SHA、APP_ENV、APP_URL及DB主机，再用BEGIN READ ONLY读取迁移元数据、全局布尔开关及表数，随后ROLLBACK并断开；未读取客户正文、员工密码或秘密值。
控制台读取了部署、设置和盘信息；仅展开查看Manual Deploy菜单后关闭，没有点击部署／重启／回滚。没有编辑环境变量或后台全局。

## 2. 相对原站的累计变更

`git diff 44ad78d..57e59b2`：131个文件，新增10463行、删除299行。分布为18个src、66个tests、39个docs、5个scripts、1个deploy文档、1个CI文件及AGENTS.md。

| 范围／来源                     | 运行影响及审核结论                                                                                                                                         |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PR182／183／186 客户确认与恢复 | 更新报价时间展示、旧轨显式确认、原正文原键恢复及会话隔离；客户中心继续关闭，不能据本次更新开放客户授权或收款                                               |
| PR185 备份演练桶兼容           | 仅显式合法DRILL_ID可使用独立演练桶，原站未设置该项，继续原桶；备份子进程输入校验加固，不改变自动触发许可                                                   |
| PR187／189 恢复、旧结构升级    | 主要为隔离恢复工具及回归证据；不在Render启动时运行，不向原库执行restore、init或测试runner                                                                  |
| PR188 旧版本云端验收与测试修正 | 历史恢复／故障／实收邮件证据及浏览器就绪修正；不充当新候选已在原站验收                                                                                     |
| PR190 经营手册                 | 文档准备；签约主体、收款、价格及人员不因合并得到确认                                                                                                       |
| PR191 受控本地产品写入验收     | release gate由literal false变为多重本地归属核验；APP_ENV=trial直接拒绝，不向托管环境注入内部验收变量。旧轨既有能力并非由该gate总控，仍须客户中心和外发关闭 |
| PR192 表单反馈                 | 公开intake保存前关闭返回503＋INTAKE_DISABLED＋saved=false；其余失败保留未知和原请求。中英窄屏、键盘及重试已有回归                                          |

以下累计**没有Git差异**：src/migrations全部文件及index、src/cms、payload.config、payload-types、package.json/lock、Dockerfile、render-runtime、configure-trial、bootstrap-admin和历史Blueprint。
因此本候选不新增迁移、依赖或CMS字段；不等于当前数据库所有列／索引均已做完整schema比对。

迁移index有65个名称，按名称排序后以换行连接、不带末尾换行的SHA256为：
`d3beb6dd512a78406244367e493d26c860469806ba3f5be310dff8504a8600f7`。
原库payload_migrations的65条名称得到相同摘要，末项为`20261129_110000_customer_notification_targets`。保留原migrate前置命令，预期无待执行迁移；若实际出现新迁移、缺项或意外DDL，停止，不自动down或改APP_ENV=local。

### 未合并PR193的边界

PR193候选`9421f632a3c81e103b60b7e1bd71bb031cd7c9b4`尚未合并；与本候选重叠修改intake route、InquiryForm、InquiryReceipt。其route没有本候选的saved=false，客户端分支也不同，不能只按“同样叫关闭提示”互相覆盖。
本包没有合入或修改193、运行其新增runner，也不借其1301测试及云端CI作为57e59b2的证据。其配置／恢复审核可作为并行材料参考；若决定采用193，应先在193任务分支整合已合并192，保留两边有效行为、重验最终组合，再重新固定部署SHA。不能直接部署旧193分支。

## 3. 当前配置与拟发布要求

本表是审核要求，不会被应用或平台自动加载。秘密仅保留在平台秘密管理中，不复制现有凭据或重建管理员。

| 项目                                        | 本轮实际只读结果                                                                                | 获准发布时的要求                                                                                                                     |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| APP_ENV／NODE_ENV／SITE_LOCALES             | trial／production／en,zh                                                                        | 保持                                                                                                                                 |
| APP_URL／门禁                               | 原HTTPS地址；TRIAL_ACCESS_REQUIRED=true                                                         | 保持地址及独立门禁秘密，不开放公网匿名业务                                                                                           |
| SEARCH_ENGINE_INDEXING／INTAKE_ENABLED      | 均false                                                                                         | 保持false                                                                                                                            |
| VISA_CHECKER_ENABLED／TRIAL_WORKERS_ENABLED | 均false                                                                                         | 保持false，不新增worker                                                                                                              |
| 邮件／AI环境开关                            | WORKFLOW_MAIL_ENABLED、BUSINESS_AI_ENABLED、SUPPORT_CALL_AI_ENABLED均false；相关服务key均未配置 | 保持关闭及无真实外发凭据                                                                                                             |
| 后台全局                                    | customer.enabled=false；workflow.email_enabled=false；8个客服功能均false                        | 保持，并在发布后再次读取实际值                                                                                                       |
| 四个订阅环境开关                            | 均未设置                                                                                        | 明确设置SUBSCRIPTIONS_ENABLED、SUBSCRIPTION_REQUESTS_ENABLED、SUBSCRIPTION_MAIL_LINKS_VERIFIED、SUBSCRIPTION_FEEDBACK_ENABLED为false |
| 本地专用许可                                | HUA_CRM_ACCEPTANCE、HUA_CRM_ISOLATED、HUA_DEMO_SCHEMA_PUSH未设置                                | HUA_CRM_ACCEPTANCE=false、HUA_DEMO_SCHEMA_PUSH=false；不注入isolated、runID、源库／集群等runner许可                                  |
| 构建表单模式                                | Dockerfile默认NEXT_PUBLIC_FORM_MODE=trial；本轮未读取原镜像的构建变量                           | 新候选按trial构建，核对两语页面；不将构建期变量当运行期提交许可                                                                      |
| TRIAL_BACKUP_ENABLED                        | true                                                                                            | 保持已授权监督入口；不得为简化发布擅自停掉监督器                                                                                     |
| SCHEDULE_ENABLED／RUN_ON_START              | TRIAL_BACKUP_两项均false                                                                        | 新候选及正常回退均false；任何一次人工备份触发另列动作、不能作为每日开启                                                              |
| TRIAL_BACKUP_SOURCE_SHA                     | 原站44ad78d完整SHA                                                                              | 与新代码同次受控发布改为57e59b2完整SHA，必须等于RENDER_GIT_COMMIT                                                                    |
| 桶与执行凭据                                | 原桶huacompanion-trial-backups；执行凭据存在；DRILL_ID未设置；Web没有CHECK凭据                  | 保持原桶／原执行秘密；DRILL_ID不设置；检查器与Web秘密继续隔离，无Cron                                                                |
| TRIAL_MAINTENANCE                           | false                                                                                           | 正常监督路径保持false；不能与TRIAL_BACKUP_ENABLED=true同时直接设true                                                                 |

订阅代理例外独立于客户／邮件总开关；当前未设置按源码不等于true，因此本轮不将其误报为已开放，但发布清单要求显式false。原站后台已有账户，不执行bootstrap:admin。trial:configure即便默认预览也会初始化Payload连接目标；本轮没有运行，--apply更不在准备授权内。
用虚构配置调用现有validateRenderTrial及backupConfig已验证拟配置通过；备份SHA留旧值、或监督器同时设TRIAL_MAINTENANCE=true均被拒绝。此检查没有连接数据库或R2，不替代平台发布验证。

## 4. 发布前必须补齐的现场条件

| 条件               | 状态／要求                                                                                                                                                                               |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 候选CI             | PR192最终源98c7149的两套8/8此前实核成功；合并SHA57e59b2的main CI必须另核，见交接最新回执                                                                                                 |
| 镜像对应关系       | 旧deploy ID已记录；新Render发布镜像／build标识尚未生成，不能拿CI临时镜像名冒充平台镜像摘要                                                                                               |
| 新鲜配套备份       | 现场状态lastSuccess为2026-12-02T22:13:01.069Z，phase=serving、inProgress=false；这只是本地状态，不是本轮新R2读回或恢复证明。发布前须人工取得新的数据库＋图片同批完整副本并核对哈希       |
| 备份权限／恢复输入 | 原桶仍为原目标；本轮没有重新校验R2远端权限、凭据有效期、latest或complete。须确认新备份可读取、旧镜像仍可回退、恢复目标与执行人可用                                                       |
| 写入窗口           | 登记开始／结束、操作者、停止哪些写入者及在途事务结束的证据；维护页面不阻止CLI。监督器捕获后会先恢复Next再上传，须控制员工／CLI在整个更新窗口不再写入，不能把抓取瞬间一致当整个窗口零写入 |
| 回退与恢复         | 先明确旧代码与当前数据兼容的判断；如需恢复数据，只恢复到新隔离目标，不覆盖原库。新临时资源需另审费用与窗口                                                                               |
| 批准记录           | 待用户审阅：精确候选、既有目标、配置差异、一次人工备份／更新及回退范围、窗口与执行人；本次没有部署批准                                                                                   |

既有David Gao为管理员及备份恢复负责人，备份保留14天；发布执行人及窗口待登记。编辑／独立审核人员、经营主体等仍待定，不以此更新批准真实业务。
100 USD/月为既有总预算，不构成新资源授权。方案不新增常驻资源；构建、对象请求及存储用量仍计入既有账户，未重报价。已经释放的临时演练资源及旧24小时／10 USD窗口不能自动延用；原私有演练证据至少保留至2026-12-17，不删除或改生命周期。

## 5. 获准后执行的顺序与停止条件

1. 再核候选SHA、CI、Web／DB／盘身份及配置未漂移；保持自动部署Off。拒绝直接Apply旧Blueprint、Deploy latest commit或把本审核文档分支HEAD当新业务候选。
2. 在批准的人工窗口，按下述B0–B5方案取得同批数据库／媒体备份并复位旧站配置，确认完整标记、摘要及恢复输入。B单尚未批准或执行；没有可直接调用的HTTP／信号／CLI人工备份入口，不得自行拼Shell绕过状态／排他保护。若B单不能完成，停止发布候选。
3. 将拟变更环境项用**Save only**暂存，保持正在运行的旧实例配置；核对来源是服务级还是环境组，避免影响其他服务。不要误用Save and deploy对旧构建应用新SHA。使用已观察到的**Deploy a specific commit**输入57e59b2完整SHA；若平台不能按本包绑定代码和配置，停止重新审核。[环境变量保存方式](https://render.com/docs/configure-environment-variables)、[精确提交部署](https://render.com/docs/deploys)。
4. 观察前置迁移预期无待执行、启动监督器schedule disabled、实际运行RENDER_GIT_COMMIT与备份SOURCE_SHA相同。核对部署ID／构建标识、非root、数据库及持久盘可用，不因health200跳过业务验收。
5. 按下表执行限定验收；出现身份／SHA不符、迁移异常、非预期写入或外发、越权、图片不可读、监督器失败立即停止。保留日志和未知提交，不清表或重建新提交掩盖结果。
6. 验收后继续关闭所有既有限制，登记实际配置、部署ID、备份批次及结果。未确定人员的独立审核／撤权验收仍保留未完成，不强行使用同一管理员扮演两个角色。

### B单：拟议的一次人工备份触发与复位

本单是待审批的操作方案，需要明确批准**旧版本两次受控重部署及一次备份**，不是本轮执行授权，不开启每日调度。沿用源码已有RUN_ON_START路径，不新增触发器。源码的runOnce只返回给进程内调用者，不能当作现有Shell命令。
本节SOURCE、RUN_ON_START、schedule分别指TRIAL_BACKUP_SOURCE_SHA、TRIAL_BACKUP_RUN_ON_START、TRIAL_BACKUP_SCHEDULE_ENABLED；版本简称均须填第1节对应的完整40位SHA。

| 步骤            | 获准后操作与判断                                                                                                                                                                                                                                                                                           |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| B0 前置         | 固定仍Live的44ad78d及对应现有构建，SOURCE_SHA=44ad78d；确认所有员工／CLI停止写入、worker=false、每日=false。只读检查state.phase、inProgress、lastAttemptSlot及旧lastSuccess，并记录人工窗口开始时刻。若仍有备份或恢复中的状态，先处理，不启动新一轮                                                        |
| B1 槽位门禁     | 源码以“当前UTC时刻减20小时后取日期”计算slot。若lastAttemptSlot不早于当前slot，且B0确认inProgress=false，正常启动触发会跳过，本单直接停止：不修改state、attempts或时钟，也不以schedule=true／自造force Shell补跑。等待下个槽或另外审核受控强制方案；不能仅重启到ready就宣称有新备份                         |
| B2 仅旧构建触发 | 仅将RUN_ON_START临时设true，SOURCE仍44ad78d、schedule仍false，其余关闭项不变；在确认现有构建仍为44ad78d后，选择Save and deploy应用这组旧版本配置。此处有意复用旧构建，不填新候选SOURCE，不选历史分支latest。若无法确认现有构建身份，停止                                                                   |
| B3 成功判定     | 记录新deploy及运行SHA仍44ad78d。监督器ready不等于成功；须在批准窗口内取得与旧批次不同的auto批次，state从运行中到inProgress=false／phase=serving、lastSuccess晚于B0。再只读核对R2新latest／complete及其来源44ad78d、库／图／inventory三对象和摘要，不能只看状态文件或对象存在；本轮未执行该核对或新批次恢复 |
| B4 必须复位     | 无论成功或失败，都必须收尾恢复RUN_ON_START=false、SOURCE仍44ad78d、schedule=false，并用Save and deploy复用旧构建应用；核对实际旧站运行环境三项及无在途备份。仍在运行或恢复失败时，先按监督器既有终止／恢复流程处理并保留回执，不能直接启动候选或抹掉状态；无法复位则停止、由负责人恢复旧站                 |
| B5 才能进入候选 | 只有新批次完整性及恢复输入核对、B4实际复位、其他部署门禁均满足后，才在独立获准的代码切换步骤暂存SOURCE=57e59b2和RUN_ON_START=false并精确部署候选。若放弃代码更新，停留在已经复位的旧44ad78d；不能把临时true留到以后重启                                                                                    |

B3仅是新批次可读取与摘要检查，不能替代新批次实际恢复；如审核要求新批次隔离恢复，应先落实隔离目标、费用及恢复步骤再发布。监督器捕获会恢复Next后上传，B0的外部写入暂停必须持续到更新／复核结束。超出批准窗口、同槽已尝试、出现失败或未取得新complete均不继续发布，不通过删除旧状态重试。

### 更新后的限定验收

| 验收组         | 要求                                                                                                                                              |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| 门禁与例外     | 未认证页面、后台、图片、静态入口仍拒绝；health仅存活；订阅页面与one-click空探针无匿名例外；noindex/no-store不退化                                 |
| 员工与客户边界 | 原管理员登录可用，后台客户／邮件／客服开关关闭；客户授权、原生创建／转换接口仍关闭，不能据本地D4c成功开放托管站                                   |
| 表单           | 中英request/apply不再声称本地库；一次虚构资料验证明确关闭503/code/saved=false和无新增，未知结果保留原页面原提交；不提交真实需求                   |
| 记录与媒体     | 现有记录、唯一测试媒体、私有访问边界保持；核对批准备份清单／媒体哈希，不以“1个文件”代替字节一致                                                   |
| 运维           | 实际SHA、SOURCE_SHA、schedule=false、runOnStart=false、后台全局及日志正常；无新worker、Cron或外发；告警沿用旧实收证据，不冒称新版本全部故障已重演 |

### 回退说明

没有新增迁移降低了回退复杂度，但不能据此保证所有新数据语义兼容。先停止受影响操作，核对旧代码兼容当前schema／记录／媒体后，才考虑旧44ad78d代码回退；有新写入时保留它们，不能直接恢复旧备份丢数据。
Render Rollback复用旧deploy构建及服务级环境等设置，环境组和磁盘另有规则；不会覆盖服务的当前配置，后续普通部署仍用当前设置。必须核对实际运行SHA及SOURCE_SHA、环境组和关闭项；数据库与图片盘不会随代码回退自动恢复。[官方回退规则](https://render.com/docs/rollbacks)。
若选择重新精确部署44ad78d，明确同步SOURCE_SHA为44ad78d完整SHA、schedule/runOnStart继续false；不能以Restart service代替版本回退。需要数据恢复时先在全新隔离目标恢复同批库／图并核对全表、媒体、权限和登录，再经批准切换连接，不向原库执行restore/down或删除文件。

## 6. 本轮交付边界

仅新增审核文档、交接和中文小结；未修改产品、部署模板或实际env。本轮只读平台元数据／布尔开关与迁移清单，没有运行migrate、configure --apply、备份、恢复、重启或部署，没有查看密钥值、收真实资料或触发邮件。
本包完成不等于新候选已云端验收或已批准发布。合并审核文档PR不会自动替换上述业务候选；后续选用任何新SHA，包括合并193后的版本，都要更新累计差异、来源SHA和最终证据。
