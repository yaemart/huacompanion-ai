# P2a任务3–5收口交接

日期：2026-12-07（北京时间）。本批只核对证据、更新计划和交接，不新增业务行为。
[一页中文小结](../shanghai-p2a-closeout-summary.md)。

## 基线、范围与整合顺序

- 起始工作区干净，已读AGENTS、handoff入口、前批交接及多电脑规范，执行status、branch和fetch。
- 从最新`origin/main`创建`codex/shanghai-p2a-closeout`，基线为`893a980872bd205d6adbe30ebdd2f9f2179504b8`。
- GitHub实核[PR212](https://github.com/yaemart/huacompanion-ai/pull/212)已于北京时间2026-12-07 20:45:20合并，源head为`3b8de6042deac40a2c8448c957daa0846c37fd57`，合并提交为上述基线。
- 本轮由`codex/shanghai-p2a-closeout`作为文档整合分支，先写本交接／小结及任务计划，再串行补公共handoff／progress简短索引；保留原有历史，不修改其他worktree。
- 本轮只处理P2a收口；P2b详细设计、报价协议接线及业务开放不在本批。

## 合并提交CI核查

[main CI run 47823338712](https://github.com/yaemart/huacompanion-ai/actions/runs/47823338712)对应合并提交`893a980872bd205d6adbe30ebdd2f9f2179504b8`，事件为push。首次核查仍为in_progress，不能借源分支的成功替代合并提交终态；随后实核该run为completed/success，四项作业全部success：Unit tests and types、Migrations/build/integration、CRM isolated PostgreSQL regression、Trial backup isolated PG15 and runtime image。步骤同时核对CRM与新库modules、空库迁移／构建、订阅凭据、备份镜像及runtime成功；这是合并SHA的结果，不代表本收口文档新提交已经通过。

## 任务3–5：已实现／已验收／延期对照

以下“已验收”指既有隔离虚构环境的技术证据；原计划分批复选框保留历史，不再用未同步的旧框估完成率。合并CI终态与本批新提交检查分别记录。

| 原任务／子项                | 已实现                                                                           | 已验收证据                                                                                                                                                                                        | 延期或边界                                                                                          |
| --------------------------- | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| 3：能力基础                 | staff/provider动作、区域、语言、时段、复核期限及替补资格；隐藏能力集合与增量迁移 | [PR202交接](shanghai-p2a2-capabilities.md)；`provider-capabilities`随机PG15集成、普通HTTP拒绝及旧报价指纹                                                                                         | 实际机构／人员资格未核；能力维护没有员工HTTP成功入口或工作台                                        |
| 3：能力命令                 | 建稿、修订、核实、驳回、暂停；锁内当前身份／团队重核；原子审计与原键回执         | [PR203交接](shanghai-capability-commands.md)；`capability-commands`、真实并发与跨进程回放、CRM/modules                                                                                            | 真实经营依据与人员仍待确认；保留既有轻微项                                                          |
| 3：价格／成本存储           | 分离隐藏表、规范JSON与索引投影、状态约束、不可删除及非空down保护                 | [PR204交接](shanghai-version-storage.md)；`catalog-version-storage`、空库／升级／重复迁移、旧行指纹                                                                                               | 实际站点未迁移；schema-push-only库不能替代注册迁移验收                                              |
| 4A：草稿事务                | create/revise/submit/reject、版本分配、修订竞争、同键同文回放及故障回滚          | [PR205交接](shanghai-version-commands.md)；`catalog-version-commands`及CRM/modules                                                                                                                | 不允许新意图借旧键恢复；不改旧报价                                                                  |
| 4B：维护读取                | 经理本团队／管理员显式团队、price/cost独立分页、SQL范围及白名单DTO               | [PR206交接](shanghai-version-read.md)；`catalog-version-read`、身份／锁竞争、坏行整页关闭、零写指纹                                                                                               | 动态分页不是固定导出；普通运营没有维护权限                                                          |
| 4C：显式退役                | 保留原定义和审核历史，审计／回执原子提交，回放核对kind与target                   | [PR207交接](shanghai-version-retire.md)；`catalog-version-retire`、历史报价／锁竞争／故障回滚                                                                                                     | 不改变已发或已确认旧报价；原JWT跨进程专项仍待补                                                     |
| 4：批准门禁                 | 创建人不能自批；理由及非敏感依据必填；锁内资格、主体、团队、区间核验             | [PR209交接](shanghai-version-approval.md)；commands/retire及CRM/modules；半开区间与成本场景隔离                                                                                                   | 技术校验不能证明依据真实；真实价格未获批准                                                          |
| 4：当前可用价格查询         | 内部只读`catalogVersionOptions`，完整服务时段与当前能力重核；不返回成本          | [PR211交接](shanghai-catalog-version-options.md)；最终业务SHA的push/PR CI含CRM及新库modules成功                                                                                                   | 当批本机专项因缺凭据未运行；没有选价HTTP／UI，不表示已接报价                                        |
| 5：受控HTTP与价格维护工作台 | GET/POST、经理／管理员页、草稿到退役、关闭写入门禁、请求代次隔离                 | [PR212交接](shanghai-version-maintenance.md)；定点`catalog-version-http`真实HTTP／Chromium 1440/390与键盘、原键回放、表单重置、同一管理员团队A→B→A迟到响应；停职另有HTTP拒绝；本机check 1436/1436 | 普通环境POST始终503；运行时DB身份不符的HTTP反例见S01；退出／换号／撤权的独立浏览器迟到响应场景见S02 |
| 5：P2b交接契约              | 既有设计已规定冻结价／范围／六方责任／条款及锁序，本交接明确边界                 | [P2a计划Task 5](../superpowers/plans/2026-12-04-shanghai-p2a.md)与源代码范围核对                                                                                                                  | **P2b接线未实现、未验收**；此项保持未勾选，不把文档交接当报价功能完成                               |

原任务3的迁移、能力与存储，以及任务4的维护事务、批准、退役和内部可用价格查询均已有对应实现；任务5的价格／成本维护技术范围已合并。P2a受控技术范围可进入P2b设计交接，不能据此宣称完整P2、真实可售或营业验收完成。

## 补强与延期登记

### S01：运行环境匹配、实际数据库身份不符的独立HTTP拒绝断言

2026-12-15 补记。B15 在原目录版本维护 POST 入口完成了实际数据库运行注释不符的独立验收，恢复注释后同一正文、原键可成功。角色和 data_directory 的单独失配场景仍按各自证据登记。[B15 验收记录](shanghai-p2b-quote-acceptance.md)

以下为 2026-12-07 登记的原验收要求。

- 现有`tests/catalog-maintenance-release.test.ts`验证纯环境组合和目标URL；`tests/integration/catalog-pricing-http.ts`验证默认关闭时匿名／经理／管理员及异常Origin、JSON、大小均503且全表不变。二者不能替代运行时数据库身份不符的独立HTTP反例。
- `src/server/catalog/maintenance-release.ts`已核对pool连接串、实际数据库名、`crm_owner`、PG15、数据库运行注释及实际data_directory；route在Origin／正文／员工认证前执行该门禁。这里记录的是覆盖缺口，不是已证实的门禁绕过。
- 后续在专用runner自建随机虚构PG15库中，保持环境与URL校验通过，单独使实际数据库运行注释与run ID不匹配。不得连接个人库、普通业务库或托管库，不放宽守卫。
- 对真实Next POST断言503、固定关闭正文、`Cache-Control: no-store`，并核对全表指纹不变、零版本／审计／回执新增；异常Origin／正文仍应503。恢复本次run注释后验证原有受控正向路径，finally恢复并只清理run-owned资源。
- 运行`node scripts/test-crm.mjs catalog-version-http`与`npm run check`，记录精确提交和CI；pool身份、角色或data_directory的其他分支逐项记录覆盖，不能用一个注释反例声称全部已验。

### S02：员工会话变化后的工作台迟到响应浏览器验收

状态：**待补强，本批只纠正文档证据边界，未新增场景或断言通过。**

- 现有`tests/helpers/catalog-maintenance-browser.ts`覆盖同一管理员团队A→B→A的延迟响应，以及整页切换至管理员；停职后GET拒绝由`tests/integration/catalog-pricing-http.ts`单独覆盖。
- 退出、换账号、撤权后再释放旧响应的三个工作台场景尚缺独立浏览器断言，不能用上述团队切换或停职HTTP拒绝替代。已拆分总计划与Task 5详细计划的原勾选项。
- 后续在同一专用虚构runner内逐场景控制旧响应完成时点，核对旧正文撤下、不覆盖新身份／会话、原键状态正确；模拟transport只证明界面，身份变化和拒绝仍需原生HTTP证据。在相关会话行为变更或产品开放前核销。

### 继承延期，未在本批修复

| 来源       | 保留项及处理时点                                                                                                                                                    |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PR202／203 | 资格拒绝原因码细化、SQL空白依据与JS规则一致性、HTTP日志角色措辞；能力事务初始化异常未统一503。能力HTTP入口设计前重新评估；PR203已补非零毫秒数据库往返，不再列作缺失 |
| PR204      | 隐藏价格／成本HTTP拒绝正文的独立敏感标记；在其余退役条件合法时单独篡改旧审核字段的SQL负控                                                                           |
| PR206      | `parseVersionRead`对kind访问器重复取值；当前HTTP来自普通JSON／查询投影，普通对象边界另批处理                                                                        |
| PR207      | 原JWT跨进程复用专项尚未补，现有证据是同账号重新登录后原键恢复；成本退役锁内重复FK查询待优化                                                                         |
| 经营与环境 | B01–B08真实值／依据、实际人员／实体手机人工验收（390为Chromium视口模拟）、目标环境迁移／放行、真实邮件／支付／供应商接入未完成                                      |

更早交接中的“尚无批准／退役／UI”等描述是当批历史边界，现状由上表及对应后续批证据核销；轻微项没有新证据不得因后续CI绿色自动销项。

## 后续实施入口与恢复约束

1. 本收口PR由用户审阅合并后，再从最新main开始P2b详细设计；本批不叠加P2b实现PR。
2. P2b首次保存新报价时，原子冻结价格＋范围＋六方责任＋条款并纳入审核／确认指纹；私有成本单独保存，不能进入对客投影。
3. 审核／发送重新核对引用；A到期或退役须显式另存B并重审，已发报价保留冻结价及自身有效期，能力仍实时重核。旧lineFormat1/2、确认历史、原正文原键保持兼容。
4. 报价事务入口按`726271 → 726281`取锁，再按实际服务需要扩展既有锁序；不得进入旧businessTransaction后逆序取锁。具体接口、迁移与测试须在P2b设计中确定。
5. 未知写结果保留原键／正文和历史，不清审计、不破坏性down、不把演示fixture当正式经营值。

## 本批验证与交接回执

- Node使用`.nvmrc`的24.22.1；锁文件相对前一任务未变化，复用既有安装依赖，不升级依赖。
- 本批仅Markdown；不重复本机数据库／浏览器集成，既有业务验收与合并CI按上文分别归属。Node24.22.1下首轮`npm run check`的1436项中1430通过、6项因沙箱回环监听EPERM失败；获准在可监听本机端口的环境重跑后退出0，1436/1436通过。lint为0错误／440条既有警告，Prettier、1346个源码文件行宽及类型通过。补记后10份文档Prettier检查及git diff --check退出0；相对链接对照893a980基线无新增失效目标。全量链接初查发现progress历史中6个已移出Git的截图目标，基线同样缺失；按既有规范保留历史，未冒称全库链接全部有效。精确文档提交CI须另核。
- 无源码、测试、依赖、环境变量、schema／迁移、媒体或产品开关变更；未部署，未访问真实服务或用户数据库。
- 原始命令日志只保留本机忽略归档或临时目录，不提交Git；远端证据使用已核实的GitHub运行链接。
- 一次独立只读复核发现1项Important（会话变化浏览器证据被团队切换覆盖范围遮蔽）和1项Minor（实体手机实测仍缺）；重要项已按源码／测试拆分原勾选并登记S02，实体手机保持待实测。无业务代码修正，不伪造RED→GREEN或重复派评审。
- 本交接随任务分支提交；最终HEAD、远端一致性、草稿PR及本批文档提交CI以PR实际回执和最终交接消息为准，不借main绿色预写文档提交成功，不宣称另一台电脑已同步。

## 订阅CI作业拆分接续

2026-12-07用户接受“将订阅测试拆为独立CI作业，保留全部断言和数据库隔离”的建议，继续本分支及[PR213](https://github.com/yaemart/huacompanion-ai/pull/213)。以上“本批仅Markdown”描述仅指c593d06之前的文档收口；本次另改CI编排，不改应用／测试runner或产品行为。

### 具体证据与方案

- 源`c593d0686adbb7839ab100268f7f145340920f99`的[push run1087](https://github.com/yaemart/huacompanion-ai/actions/runs/47828606206)为cancelled：迁移构建job146661259910约30分钟被取消，其他三项success。订阅步骤13:28:56Z开始，最后PASS在13:45:45Z，紧接取消；日志不支持将其认定为断言失败或长时间挂起。
- 同源[pull_request run1088](https://github.com/yaemart/huacompanion-ai/actions/runs/47828726810)四项success；迁移构建job146661675827约29分32秒完成。源码确认原job上限30分钟，订阅约16–17分钟与前置迁移／构建／集成叠加，余量不足。不能把run1088成功改写为run1087成功。
- 用户批准独立并行job，而非延长原job超时或删减测试。新增`subscriptions`／`Subscription isolated PostgreSQL regression`，自己的PG15服务和30分钟上限，无needs；复制原有CI隔离环境、Node与npm ci步骤，移动原完整订阅命令。原database作业只移除这一步。
- runner现有脚本自行创建`hua_subscriptions_<随机值>`库、执行注册迁移、运行完整测试并清理，不依赖旧job的构建／管理员。各job在独立runner执行，相同loopback端口不共享数据库。仍关闭邮件、AI与真实业务调用。
- [实施计划](../superpowers/plans/2026-12-07-subscription-ci-job.md)。检查由原四项变为五项；仓库保护规则若按名称要求检查，须在合并前核对新订阅项是否纳入，未在本批擅自修改远端规则。

### 实际验证与待办

临时YAML结构校验先RED：旧配置缺少独立订阅job。修改后核对新job独立服务／环境、30分钟限制、完整原命令以及其他作业、触发、权限、并发和数据库其余步骤逐项与c593d06一致；修改后同一校验GREEN，确认所有原命令和守卫保留；Node24.22.1下npm run check退出0、1436/1436，lint为0错误／440条既有警告，格式、1346源码文件行宽及类型通过。一次独立静态复核未发现Critical／Important／Minor；未运行数据库或浏览器。最终源SHA及五作业CI结果以PR213后续精确回执为准，不提前勾为远端成功。

无新运行时环境变量、依赖、数据库迁移或媒体变更；CI使用原有一次性测试配置。本机不运行完整订阅PG集成，实际新隔离job验收以精确新SHA的GitHub结果为准；不将旧SHA的绿色或本机结构检查当新job已通过。

GitHub连接读取main分支保护返回403 Resource not accessible by integration；有效规则接口也未取得结果。未据此认定无保护，也未修改远端规则。合并前由具有仓库管理权限者核对新检查名称是否必需；五个作业均在工作流内必跑，任何失败仍使该次CI失败。
