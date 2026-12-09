# P2b B05a 完整锁序、门禁与原生客户证明交接

## 合并门禁与子批范围

2026-12-10（北京时间）。PR220已合并main `7886511ff6ca54529a5abf1061be58a49e348a10`，包含源`1d1cbcd`且文件树相同；[main CI run1128](https://github.com/yaemart/huacompanion-ai/actions/runs/48419168224)总流程completed/success、6/6（含CRM后fresh modules）后，才从最新origin/main创建`codex/shanghai-p2b-core`。工作区起始干净，按既有根工作区偏好顺序接续；本分支串行补公共短索引，保留其他分支／worktree。

完整B05原型的真实PG核心专项已经通过，但业务增删489行，超过计划400硬限。按“15个工程验收边界不承诺15个PR”拆为B05a（本批）与B05b（签名回执、独立COMMIT核实）；不删弱守卫或压行。原型仅在本机忽略目录`.local/b05-runs/20261210/b05b-prepared`归档，未进入Git、构建或正常运行路径。整体B05仍未完成，B06须等B05b闭合。B05b必须用户合并本批、实核新main CI后从最新main开新分支；原型须先复现测试、按新main移植，不能整体覆盖本批已修正的事务代码。

## 实现与保证

- `quoteSnapshotReleased`叠加明确报价目的flag、32位runID及restore runID匹配，继续调用原customerAccessReleased。实际pool连接串、运行目录、数据库名／账号／PG15／data_directory／归属注释继续在原连接或同一req事务连接核验，本次门禁绑定同一完整环境快照，防止归属查询在途时两个runID或其他门禁字段一起变化而分别通过。原customerAccessReleased语义未改。runner仅对报价子模式置既定`HUA_QUOTE_SNAPSHOT_ACCEPTANCE=true`；普通／托管／生产默认关闭，不能凭环境标记自称测试库。
- 新事务按726271→726281→726283→726272取排他锁；显式readOnly按同序共享锁，READ COMMITTED，无共享转排他。内部WeakMap绑定原始req、Payload、transactionID和实际session对象；复制／旧／缺少完整锁协议的req拒绝。直属原始req的transactionID用不可删除／改绑的访问器保护；Payload操作失败撤销session或生命周期结束后，访问即拒绝，不能被initTransaction重开或getTransaction回退到默认连接。真实PG锁集合、隔离级别与read_only状态都核验，不能只信JS布尔值。
- 直接等待已安装Drizzle事务的真实COMMIT结果，并把同一驱动事务登记到Payload session，所有内部读写复用同一req。只在锁定依赖的类型副本边界做类型桥接，不替换共享适配器、不调用会吞COMMIT错误的旧commit包装。提交前检查延迟约束，请求构造或回调失败不留session。旧事务的锁、认证和业务行为保留，只增加当前owner上下文及旧新非法嵌套拒绝；目录自开事务入口（含维护读取）、服务商审核与contentTransaction也拒绝从新事务内调用，防止第二连接等待自己的锁。旧coordinator通过显式owner在实际commit／rollback完成后才关闭上下文；父事务结束后的独立异步操作可正常开始。
- `authenticateQuoteV3Customer`在首个await之前复制真实请求头，再按hua-customer Cookie调用原customerSession；冻结opaque principal，模块私有WeakMap保存Payload、原始token及原customer/session来源。锁内按原token重新计算customerHash、同req查询tokenHash，再核原customer/session、有效期／撤销、账号active／verified和customer-settings。JSON身份、复制principal、不同Payload来源均拒绝；不改customerSession旧签名，原头／token不入DB、回执、客户端或日志。
- 本批没有签名回执服务／真实报价命令／HTTP/UI放行。约束预检失败回滚；真实COMMIT异常或提交成功后响应丢失，在没有签名持久回执可独立核实时返回`QuoteV3CommitUnknown`（503、outcome=unknown），要求保留原正文原键。本批不能判定“可重新创建”，也不能宣称已具备B05b的原键恢复能力。通用事务本身不替代调用者的当前员工认证、case权限或B06资格校验。

## 实际验证

Node24.22.1基线1478/1478。首个真实RED：数据库／runID都匹配、缺报价目的flag时旧存储仍放行；补强后拒绝。完整事务入口、原生证明入口缺失的断言亦实际观察。旧281父事务内再开新事务先真实等待并触发测试限定lock_timeout，再补为直接503拒绝；父事务结束后遗留上下文误拒绝独立操作的RED已修复。请求构造失败遗留session的实际RED亦已修复，未把语法、类型或容器准备错误计作行为RED。

核心专项已通过：实际数据库归属不符但env匹配、pool／目录／runID不符、全表指纹零写；两种锁模式逐个阻塞点的真实顺序；原req／只读／嵌套及提交后独立上下文；客户注销／会话改绑／停用和员工撤权双连接顺序；原生员工对象复制拒绝；约束预检回滚、在预检后故障注入造成的真实COMMIT23514、实际提交后丢响应unknown、正常提交及session清理。并发用pg_locks可观测屏障，不靠增加sleep。

新增员工竞态夹具首轮错误地持281再等待同样需要281的员工更新，造成夹具自等待；实查锁链后只终止本任务子进程，由runner清理自建库，修正为同req writer先写再放行。该轮aggregate中断，不称通过。

单轮补强后的最终`npm run check`退出0：1478/1478、0失败／跳过、lint0错误／440既有警告、1384源码行长无例外。最终串行链退出0：`node scripts/test-crm.mjs quote-snapshot`（含core全部20项复核断言）、`customer-access-core`、`customer-access-confirm`、`staff-session-race`、`npm run test:modules`（含目录原生HTTP、Chromium 1440／390及键盘）、`node scripts/test-crm.mjs build`（49页）。各runner只清除本轮随机库。完整旧content／provider-review套件由既有CI的Migrations作业执行；本机未改它们的严格数据库准入来伪称本地通过。最终精确SHA两路workflow与各6作业终态，以[PR221](https://github.com/yaemart/huacompanion-ai/pull/221)的不可变提交／CI链接回执为准，不沿用初版dfcc9e2结果。

## 一次独立复核与单轮补强

唯一全分支独立复核7886511..dfcc9e2：1 Critical、4 Important、1 Minor；按实际效果全部保留严重／重要等级。没有二次复核。19个真实行为断言RED转GREEN，新增tokenHash-only负控原实现已通过，仅称补覆盖；20项复核专项全部GREEN。首轮Cookie夹具没有透传pg.query参数导致准备错误，修正后真实A→B断言再失败；该准备错误没有计作RED。

- Critical：实际Payload LocalAPI在操作失败后可删除transactionID／session并自开新事务，或在旧req生命周期后回退默认Drizzle。写事务和只读事务中“捕获失败后继续写”、事务结束后旧原req三例均实际留下本不应有的已提交行。补强后原请求标识不可删除／改绑，失效getter和session身份核验在框架初始化／取连接前拒绝，三例均零写入。不是只测试自定义wrapper或mock返回值。
- Important：补catalogVersionRead、reviewProvider和contentTransaction。有效输入在排他／共享父事务下都直接503，实际pg Pool acquire事件为0；content父事务也不能开启报价子事务，不借连接等待自己。
- Important：实际归属查询在途时，匹配的run A切成匹配的run B，或isolated／schema push／APP_URL／source DB变化，原实现会错误返回true；现在固定同一快照、每项返回前相同，5例拒绝。
- Important：工厂首个await前快照Headers，真实门禁查询屏障期间把A Cookie改成B，原实现认证成B，现在保持原A。另实际只改原session的tokenHash、customer/session ID及账号状态均不变，锁内原token查找拒绝401、全表不变。
- Important：旧business／customer／access coordinator回调失败后，实际rollback未完成时owner仍有效，派生子操作直接503；rollback完成后再允许独立新事务。三类原实现均先实际进入第二连接等待、补强后直接拒绝。

Minor延期：quoteV3Session仍返回内部WeakMap同一份可变State，当前正式消费者只校验成功；后续可能无意改写owner字段。B05b引入回执消费者前评估只返回不可变证明或专用注册接口，本批不因轻微建议新增接口。实际数据库锁／只读／session身份仍独立核验，不能把该对象当调用者权限。

最终业务增删319行（含所有旧接缝和runner），生成0，无压行／豁免／搬移业务进测试。补强后核心专项、最终全套串行回归与check均实际退出0；最终精确提交云端结果另在PR回执核验。

## 裁量与后续门禁

1. 沿用同一整计划台账、手工提取B05任务单并保留工作目录；代价是后续须读独立交接，不重做B01–B04b，完成B15后再清理整计划目录。
2. 489行完整原型按完整锁序／原生证明与签名回执处分两批；代价是本批合并不等于整体B05完成，B05b与B06不能绕过顺序合并／main CI门禁。
3. 旧事务只补owner上下文和嵌套拒绝，原锁序、授权、旧回执不改；代价是这些旧入口依赖新上下文守卫，必须跑完整旧模块／会话回归。当前上下文不承担任意服务器代码／网络调用沙箱功能。所有内部操作须await并复用原始req；自行另建req、直接SQL／其他连接或泄露raw请求超出受支持入口保证。
4. 真实Drizzle提交可知成功；异常无签名证据时统一unknown，不猜失败／自动补写；代价是暂时不能独立恢复原键，B05b须增加三个独立HMAC域、原始结果和实际锚点校验、当前权限先于回放及提交后独立读回。

复核未评估边界的裁量：B05b签名回执、跨进程原键恢复、当前授权先于回放及独立COMMIT读回未进入本批，代价是无持久签名证据时只能unknown。B06/B09/B11实时售价、精确能力、代收资格、退役后历史及首次确认留相应消费者，冻结数据不证明当前可售。B07/B09/B15旧send／stage／AI对格式3 case封口及业务竞态留后续，旧链路没有自动成为新协议。B08/B10审核HMAC、quote.reviewReason和事件／外发白名单留后续，原生身份基础不证明外发投影安全。不完整公开输入、unknown成本界面、HTTP、跨页恢复／迟到响应和实机／人员验收留B12–B15，容器及服务层测试不能代替交互／实地验收。任意应用代码自行连接DB、直接SQL或外部服务的防护不在上下文沙箱内；DBA改DDL是管理边界，本批无迁移，不声称抵御这些行为。独立复核没有跑数据库／构建／修复后SHA／云端或生产验收，作者须核最终实测回执，不能把静态意见当运行证据。S01的独立HTTP拒绝反例、S02及实机／真实人员／生产配置／分支保护核验继续保留，本批服务层实际DB负控不替代HTTP或实地验收。

## 环境与交接

无新增依赖、集合字段、Payload生成类型或数据库迁移。runner按既定计划设置报价目的flag，生产配置不新增或开启；手工迁移库每次迁移／local:init／dev继续`HUA_DEMO_SCHEMA_PUSH=false`并重启CMS。使用自有无宿主端口PG15／Node24容器及runner随机库，复用精确锁的依赖镜像，不复制.env/.git/.local，不碰另一worktree或本机55443数据库。原始日志与未提交原型仅本机忽略归档，未上传，不提交Git。不部署、无真实外发、不自动合并。
