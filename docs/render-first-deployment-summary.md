> 2026-12-02后续验收更新：管理员、门禁、退出、客户中心关闭、图片重启/同版本部署已验；
> 人工配套副本在本机隔离恢复并经用户登录验证，R2三文件上传下载SHA256一致。
> 自动备份尚未实施；[A方案设计](superpowers/specs/2026-12-02-trial-automatic-backup-design.md)待审核。
> 下文为首次部署时点记录，其中“待完成”状态以本段及新设计为准，不冒称托管恢复已验。

# Render 首次受限部署小结

日期：2026-12-02。资源已创建，Web已启动，但保持维护状态，尚未交付受邀使用验收。

## 已完成

用户批准Pro工作区25 USD／月及新增Web、数据库、图片盘45.75 USD／月。
工作区HuaCompanion，公司持有；David Gao为首位管理员，账单与后台登录邮箱均为davidgao@yaemart.org。
资源名及ID不是秘密，连接字符串、密码、应用秘密均不记录。

| 资源          | 实际配置                                 | 月费USD |
| ------------- | ---------------------------------------- | ------: |
| Pro工作区     | tea-dc7sj4u7bikc73esn420                 |   25.00 |
| hua-trial-db  | Singapore，PG15，0.5 CPU／1 GB，5 GB存储 |   20.50 |
| hua-trial-web | Singapore，Docker，1 CPU／2 GB           |   25.00 |
| Web图片盘     | 1 GB，/app/.local/content-media          |    0.25 |
| 固定费用合计  | 不含税费、超额、异地备份及临时恢复资源   |   70.75 |

数据库ID dpg-dc7suftg1s2s7381vca0-a，状态Available，存储自动扩容关闭；
数据库实例规则允许公网IP范围数为0，外部连接关闭。平台自动建My project及Production标签，
该标签不代表本应用正式运营环境，应用仍APP_ENV=trial。
两项业务worker未创建。总预算100 USD／月的剩余29.25 USD仅为预留，不是自动封顶。

Web ID srv-dc7t9m6q1p3s73ekmnhg，首次部署ID dep-dc7t9muq1p3s73ekmpf0。
实际部署SHA ae8acc5244af3b10fae124a3e1a31d818ff05e37，来源codex/crm-d1d-imported-group-revoke；
已fetch实核分支仍指向该SHA，提交包含在main，且与批准合并基线2e1eb22702d155df2ceee44fa640cbaf699a3dfc树无差异。
另建codex/trial-release-20261202指向2e1eb22，创建表单未刷新分支列表，故未用于本次部署。
未来改用该发布分支或新SHA须先核对版本，不依赖历史任务分支名称推断内容。
部署前已核对Auto-Deploy为Off；Docker启动为node scripts/render-runtime.mjs web，
pre-deploy运行npm run payload -- migrate，健康探针/api/health。

平台于17:20:43（Asia/Tokyo）开始首次部署；构建、镜像上传、空库迁移Done及运行时Ready已实核，
最终显示Deploy succeeded与Live。构建曾记录访问127.0.0.1:1的build占位数据库失败，
构建最终退出成功；不能把该占位日志误称真实数据库连接失败，也不隐去该日志。
数据库未导入本机账号、业务资料或媒体；实际空库迁移已执行，无新增迁移文件。

## 访问与秘密状态

测试地址：https://hua-trial-web.onrender.com。
真实运行配置为trial、production运行模式、en,zh；收录、intake、邮件、AI、通话AI、visa工具、worker关闭。
TRIAL_ACCESS_REQUIRED=true、TRIAL_MAINTENANCE=true，应用秘密与门禁口令由平台随机生成，保存在平台。
APP_URL匹配实际平台地址；数据库使用同区内网连接。
早期旧数据库凭据曾在工具回显出现，用户已手动轮换并撤销旧凭据；
实核凭据表仅一个Default、旧hua_trial不在活动列表，Web连接用户名／内网主机／库名均只用布尔核对。
新数据库连接与最终应用秘密未写入本交接、Git或截图。复制缓存导致的旧连接已替换，部署前验证新默认身份一致。

真实无凭据HTTP检查：/api/health为200；/、/admin、/api/users/me均503，
四者X-Robots-Tag均noindex, nofollow。这证明维护入口关闭，不证明退出维护后的门禁401、登录或权限验收已通过。

## 待完成

1. 通过平台临时秘密初始化David Gao管理员，改初始密码并移除bootstrap凭据；密码操作由用户完成。
2. trial:configure先预览、明确apply，核对客户中心及后台高级功能关闭。
3. 完成管理员与门禁准备后，受控退出维护；验无口令401、有口令但后台未登录仍无业务访问，员工撤权与跨团队拒绝。
4. 虚构图片及记录的重启、同SHA更新持久性验证；本次只核实图片盘存在与启动可写检查通过。
5. 备份负责人、位置、保留期、告警、RPO／RTO、配套无写入窗口及新隔离目标恢复演练；未称已具备恢复能力。
6. 预算含税及用量监测、维护人员最小权限邀请、经营主体和规则具体值，继续按审核包落实。

没有真实订单、敏感材料、邮件、支付或服务商调用；客户授权产品写入保持既有关闭限制。
本次交接分支仅文档，无应用源码、依赖、环境键或schema定义改动；真实平台环境及空库已创建。
