# P2b B04b 审核证明／回执存储与绑定交接

## 门禁与范围

2026-12-09（北京时间），用户确认PR219合并。实核main `3f3eee0687f8715189a827a5ae0a57f506ef5785`包含源`788a709`且文件树相同；[main CI run1123](https://github.com/yaemart/huacompanion-ai/actions/runs/48308907826)总流程completed/success、6/6（含完整CRM后fresh modules）后，才从最新origin/main创建`codex/shanghai-p2b-evidence-storage`。工作区原本干净，按既有偏好在根工作区顺序分支实施，未改另一worktree或本机main。

本批消费B04a完整quote/link/cost，补隐藏审核证明和新域回执、原始事件／主体／case／quote／原结果绑定与不可变性。本分支串行更新公共短索引。B05原生身份、完整锁序、目的开关、HMAC服务和COMMIT未知读回；B08/B09审核／发送状态机及实际签名仍为后续批次，存储hex不等于有效授权或批准。本批无新业务命令、HTTP/UI放行、真实外发或部署。

## 数据与契约

- `service-quote-v3-review-proofs`：quote＋reviewEvent唯一，物理FK均RESTRICT；私有record保存decision、selfReview、原始reason、公开指纹、私有意图／成本摘要、required／confirmed及signature。SQL从真实冻结引用／成本计算摘要和必需集合，核对应review事件、审核人、服务单／团队、公开合同和决定。普通起草人自审拒绝，管理员须实际同一账号、显式selfReview及原因；附加manager/admin角色沿用现有权限含义，未创造自然人身份映射。
- `service-quote-v3-receipts`：staff或customer恰一个，与operationKey分别唯一，固定protocolDomain=quote-v3；保存principalKind/ID、action、inputDigest、epoch、resultDigest和不可变原结果，物理关联case／quote／event／主体。事件dedupe固定`quote-v3:<kind>:<id>:<UUID>`，原结果绑定同case／quote／revision／event；customer confirm另绑定公开fingerprint，外部响应仍由B11投影为case/quote，duplicate只由回放返回，不保存进原结果。stage的quote/revision同时null。
- 私有意图沿用B02b域；新增成本摘要为SHA256 `JSON.stringify(["quote-cost-snapshots-v3", orderedPairs])`，pairs按公开行序为`[lineId, normalizedCost]`。SQL固定键序紧凑编码，数值规范化、缺项按ASCII顺序，与JS纯契约核对；不把jsonb::text直接当JS原字节。HMAC input/result/epoch三独立域按计划留B05，review域quote-review-v3留B08；本批只存类型正确、绑定稳定的签名材料。
- 关联review事件只含协议、quote／revision、公开指纹和安全code，原始manager reason仅在隐藏证明。关联事件一旦被证明／回执引用即不可UPDATE或DELETE；新事件可继续追加。记录主键、主体、operationKey、目标、签名材料及原结果不可改，DELETE／TRUNCATE拒绝，非空down拒绝。普通LocalAPI、REST和历史已实测拒绝；GraphQL由graphQL:false关闭，关系／选择字段依赖既有集合守卫，未把配置核对称为真实请求测试；受信写仍必须原req、外部事务、内部Symbol及真实runner归属。
- 迁移`20261209_140000_quote_v3_evidence`在同一原子SQL消息中先建立校验函数、再扫描、最后建表：前版完整未审draft可保留升级；已有approved/rejected或sent/accepted格式3但缺证明，或缺引用／成本／完整有效责任来源，明确23514拒绝，保留原数据等待前向修复，不编证明／回执、不自动撤销审核。格式3可变状态机留B08/B09，不能只信reviewStatus。B04a跨行提交完整性保持。

## 实际测试与裁量

Node24.22.1基线1478/1478；首个真实RED是在全部旧迁移成功后缺review-proofs表。先写完整绑定／私有边界负控，后实现迁移与存储。首轮正例暴露JSON路径与@>同优先级的布尔取路径错误，修正运算分组；负控明确排除语法／操作符错误冒充业务拒绝。没有把准备或SQL语法错误算功能RED。

已实际通过：证明／回执专项、完整初版aggregate，check1478/1478（0失败／跳过、lint0错误／既有440警告）。最新专项覆盖完整成本双行同req保存、普通起草人自审拒绝、管理员例外、附加主管角色、不同review事件追加、精确私有／成本摘要和四集合；API与原生SQL回执主体／目标／结果负控；staff/customer相同UUID键域隔离、客户fingerprint、stage空quote；通用入口及不可变关联事件／删除／TRUNCATE／非空down，拒绝前后全表指纹相同。复核后完整`node scripts/test-crm.mjs quote-snapshot`、`npm run test:modules`、最终`quote-snapshot-evidence`及隔离`build`均实际退出0，生产构建49页，目录浏览器1440/390／键盘回归通过。最终`npm run check`退出0：1478/1478、0失败／跳过、lint0错误／440既有警告、1376源码文件行长无例外。最后fetch成功，origin/main仍为3f3eee0；精确最终SHA双CI另在PR220核终态，不沿用初版提交结果。

升级测试使用已提交的虚构B04a完整draft，up保持原列指纹；随后在前版schema提交无证据approved，迁移拒绝后明确核仍是approved、全表指纹不变、未创建新表。只有断言完成后，测试夹具才显式恢复自己的虚构状态继续其他用例；实际迁移没有修复／清除用户数据。前版B03/B04a专项先在空库down本批迁移，专门表征前版；当前完整schema由独立evidence模式测试。旧目录／能力迁移夹具按evidence→cost→public→父表逆序down、正序up，无CASCADE。

Ruling：沿计划同一台账手工提取B04任务单（通用TaskN解析不适配B04标题），不重复B01–B04a；代价是依赖专属台账与独立交接追踪子批。隐私投影、原生授权和完整命令原子链未实现前，不能把本批存储当可用报价服务；B05/B08须复用上述域和规范，校验真实身份／权限／原签名，不相信“有记录即可用”。B04a发现的适配器吞COMMIT错误继续保留，夹具在提交前检查延迟约束，原生COMMIT证据由B04a专项保留，完整事务服务仍须独立读回。

## 一次复核与补强

一次全分支独立复核（3f3eee0..edd553c）：0 Critical、5 Important、2 Minor。5项在同一补强轮实施；先用原实现得到11个真实拒绝断言失败（含原生SQL），再修复。另一个前版副本实际提交responsibilitySources:null，原迁移“应拒绝却放行”的RED也已观察，不靠禁用触发器构造。回归同时核真实23514，排除语法／操作符错误冒充拒绝。

1. 证明／回执均对关联事件SELECT FOR UPDATE；独立连接验证“先插证据再改事件”拿不到锁，以及“先改事件再插证据”实际等待、对方提交后按最新内容拒绝。用pg_blocking_pids观察等待，不靠固定睡眠猜顺序；拒绝前后全表指纹不变。
2. 所有关联事件reason必须NULL；证明事件dedupe也须匹配实际staff协议键，分别用两段私密标记验证拒绝，避免原业务读取把私密文本带出。
3. 旧版来源缺失／非对象／空角色／错误kind、ID类型与执行主体绑定拒绝；迁移失败保留前版全部行且不留下新表，正常升级不改行。受信writer从同req重读真实公开合同及私有行，复用B02完整bundle校验；SQL按实际行重算摘要。
4. quote动作的原保存回执须属于quote.createdBy；其他动作继续允许合法主管处理别人起草的报价。错起草人拒绝和原起草人正例均有覆盖。
5. 审核原因的原生SQL校验与Node可见字符、UTF16长度及trim规则一致：零宽、纯组合符、盲文空白、1001个emoji及边缘空白拒绝，中文和1000个emoji通过。Unicode不可见范围由固定Node24的Unicode属性生成，SQL不依赖数据库语言区域猜测；签名材料原样存储，writer不擅自trim／排序后继续保存旧签名。

业务源码相对main实际增删400行（含迁移、runner；高于350目标、恰在400上限），Payload自动生成68行单列。没有压缩函数、行宽豁免或把业务代码移进测试／文档；消除writer与SQL重复的record规范化，SQL负责存储形状和绑定，Node复用既有完整bundle校验。无第二次复核。

Minor延期：事件反查缺少以review_event_id／event_id开头的独立索引，当前正确性不受影响但大表反查可能扫描；真实普通关系／GraphQL／select端到端覆盖不足，当前仅实际LocalAPI含depth、REST501、history及配置核对，不能声称这些路径已分别验收。补准确日志和交接措辞，不把补文案冒充补覆盖。

## 本批裁量及未评估边界

按作出顺序保留：

- 沿用整个B01–B15计划及台账，手工提取B04b任务单，当前不删除计划工作目录；代价是子批状态靠独立交接追踪，后续完成整计划时再清理。
- 回执固定quote-v3域及主体键，客户内部原结果含公开指纹；三种HMAC域留B05、审核签名域留B08。成本摘要采用明确有序pairs域。代价是后续必须复用精确规范，存储hex并非真实授权／批准。
- 原生review/status状态机留B08/B09，取代初期“本批校验已审核metadata即可证明完成”的过度承诺；代价是B08不得只信reviewStatus，必须核匹配证明／真实签名。
- 在旧模块／构建完成期间对已提交整分支做唯一独立复核，作者仍须跑最终修复和双CI；代价是静态复核本身不能证明运行结果或上线就绪。
- 旧发送／阶段／AI命令及其竞态留B07/B09/B15；本批证据事件行竞态已升为Important并修复。代价是旧命令不能消费这些存储直接冒充新协议。
- 原生actor／owner／查看与确认、当前Cookie／撤权、完整锁序和HMAC／epoch／回放／正文冲突／COMMIT未知读回留B05/B06/B11。代价是团队和customer ID只证明数据关联，不能证明当前调用者授权；继续保持入口关闭。
- 原子业务命令、reviewStatus与case指针绑定、批准／发送／确认状态机留B07/B08/B09；quote.reviewReason及新命令白名单、通知／邮件／导出／AI／DTO隐私投影留B08/B10。当前公开事件reason与dedupe泄露已在本批修复。代价是存储成功不等于业务完成、响应和外发安全。
- 目录／成本／能力当前资格、退休／过期／收款资格留B06/B09/B11；不完整输入保存体验、恢复双槽、跨标签与离线留B07/B12–14。代价是当前仅支持已规范化完整或明确unknown成本包，不证明可售或交互恢复。
- 延续显式手工迁移且每次启动关闭自动schema push；通用自动DDL兼容不纳入本批，DBA主动禁触发器／改schema属于管理边界。代价是遗漏环境标记可能启动失败或破坏受控对象，管理员仍须按交接操作。
- 自然人独立性、真实手机／设备／经营值、生产部署及分支保护配置未独立验证。云端CI由作者核精确SHA；代价是不得由虚构账号、容器或静态复核推断实地／生产验收。

## 环境与接续

无新增依赖或生产环境键。Payload类型用工具生成；手工迁移库迁移前及每次local:init/dev必须`HUA_DEMO_SCHEMA_PUSH=false`并重启CMS，默认自动schema push不支持这些受控SQL对象。未改本机.env、凭据或另一worktree占用的55443数据库；自有PG15／Node24容器共享隔离网络、无宿主端口，复用已核精确锁的依赖镜像，不复制.env/.git/.local，所有写只在runner自建随机库。原始日志在本机忽略目录`.local/b04b-runs/20261209`，未上传原始报告，不提交截图／日志。

一次复核及补强完成，分支PR为[220](https://github.com/yaemart/huacompanion-ai/pull/220)，最终推送SHA／push与PR两套六作业CI的实际终态在PR回执核对后交付。由用户决定合并；合并后再核main CI，通过后才进入B05。S01/S02、真实人员／手机／经营值、目标环境及分支保护管理核验仍延期，其他既有Minor不据本批自动核销。
