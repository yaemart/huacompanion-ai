# P2b B09 发出／撤回／受限阶段变更交接

2026-12-12（北京时间）。分支`codex/shanghai-p2b-lifecycle`，BASE`47d2576db9e2b7ea614c5044f425ce90c07b3df6`。本分支串行整合报价／权限、隐藏字段／迁移及公共索引；用户决定合并。沿已接受计划完成B09，B01–B08不重做，B10以后未开始。

## 前置门禁

PR227源`547c8a03004610872dfe696b04e5bcdd2145200e`已合并为上述main，包含关系和同树已核。[main1163](https://github.com/yaemart/huacompanion-ai/actions/runs/48862650628)终态completed/success、6/6，CRM主回归及独立新库modules均success后才开分支、改源码、运行测试和启动容器；之后fresh fetch确认main未再前进、工作区干净。

## 已实现

- 发送、撤回、受限stage统一使用271→281→283→272完整事务、当前原生员工／case权限与CAS；报价目标另核格式3、同case及quote ETag。发送仅允许原阶段白名单中的draft/approved，不凭reviewStatus放行，必须验证实际私有证明，再复核原价／能力语义／六方主体／收款和原已知成本，unknown确认仍精确匹配。
- 发送只将原sent/accepted的1/2/3版本标superseded，保留冻结正文／金额／ID／公开指纹及原确认。新版本成为sent/latest，accepted清空、等待客户确认，资源标记及安排／provider清空；逐个重置一次性受信写标记，保证3替代3也能原子完成。
- 撤回仅draft/sent，明确目标与原因；目标为latest时清latest并回quoting。stage只允许discovery/quoting/paused/cancelled，复用原状态机；涉及sent时同事务明确标withdrawn，暂停保留latest/accepted，其他三个目标清指针，合同与确认历史保留。纯旧case继续旧入口；arrange／履约阶段及新客户确认未开放。
- 共同写安全五锚点事件、case revision+1、通用workflow消息／待处理邮件队列及签名回执，不调用邮件派发或外部服务。响应仍四字段，stage的quote与revision同时null；不同动作或原因不能换用同一键。
- 发送为每个冻结版本的一次性动作，实际不可变send回执历史阻止元数据回退后新键再发；原回执验证实际发送状态与sentAt/event时间，HMAC单独绑定send事件时间。批准证明及冻结成本篡改、缺证明、伪approved或发送锚点异常均关闭。
- 撤回／stage原因存入隐藏回执的独立`intentReason`列，以可选独立HMAC分量绑定；原record仍八键、review proof仍九键。普通event.reason仍null，响应／workflow不带原因原文。旧NULL回执及未使用新字段的旧服务调用保持原签名字节，原始原因不会从旧hash反推或补造。

## 当前实际验证与待办

Node24.22.1，依赖锁未变。基线check1478/1478及完整B08a/B08b退出0。合法send／withdraw／stage真实503构成三项RED，随后GREEN；另实测3替代3、原键元数据回退、新键重复发送、sentAt异常及配对event时间篡改五项RED→GREEN；已接受原因丢失两项RED→隐藏落库／签名GREEN。SQL保护先实际23514拒绝，仅自有虚构库夹具临时绕过相应trigger，finally恢复，不放松产品约束。

当前check-4退出0：1478/1478，0失败／跳过，lint0 error／440既有warning，1454源码文件格式及行长通过、无豁免。完整quote aggregate-3退出0、249个PASS日志组，覆盖B01–B09及旧签名字节；B09专项33个PASS日志组（日志组不是独立测试数）。已实测权限／CAS／跨范围／严格wire、当前owner撤权先于私有读取，A退役有B、能力语义变化、代收关闭、成本退役、报价到期和原价自然到期均拒绝且零行变化；合法撤回仍可执行。真实旧格式2批准、发送、客户确认及暂停／恢复后被新3替代，旧确认／发送原键只回放、历史不改。

十处真实写后故障覆盖旧／新quote、case、event、workflow事件／任务／员工与客户消息／邮件队列及回执，全表行回滚；成功路径所有写入同一事务，通用消息、队列未派发及原键零新增已验。伪approved无证明、发送前／原键路径的proof与成本篡改503、独立发送HMAC编码、私有原因修改／清空503及恢复、空迁移down/up、非空回退保护均已验。

实际双连接以pg_locks／pg_blocking_pids观察12个执行顺序：281下发送对旧stage/send/AI的六序、271下原生命令退价／暂停能力四序、272下原生logout两序，均无死锁。变更先完成则发送409或401、业务零写；发送先完成则历史结果持久，注销抢在独立核实前完成可返回未知，重新原生登录后原键恢复。send／withdraw／stage分别实测真实COMMIT成功但响应和独立读取丢失，再以新PID原生进程用原调用方正文／原键恢复；所有service/workflow表指纹无新增，合法认证session变化另计。正常退价且存在B后，原发送结果仍可恢复，不重选B。

尚待：一次全新整批复核及必修、最终完整CRM／独立新库modules／build、精确最终源push/PR各六作业终态、远端对齐与环境清理。草稿PR228不等于已完成交付，最终证据以本PR最终回执为准。

准备修正不计产品RED：部分action联合类型须显式stage缩窄；Payload高层select的id隐含存在；历史对比使用depth0避免把合法变化的关联case误算为改合同；catalog状态为effective；PG numeric的attempts原始值为字符串0；旧B07/B08“动作仍503”断言已更新为当前相应门禁，原有原子性／隐私断言保留。

## 裁量及代价

1. stage按原状态机在同事务明确撤回sent，暂停保留指针、其他目标清指针。混合case可能仍有旧1/2 latest，不能要求先经已封口的旧入口撤回。代价是未来UI须清楚呈现暂停／回退对当前报价的影响，并以整笔stage回执核实。
2. 原因需可审计，新增隐藏回执列，普通事件保持null，兼容旧NULL。代价是各机需迁移并重启CMS；旧未保存的原文无法恢复，B10如读取私有审计须独立授权。
3. 原键验证历史批准与发送锚点，不重选当前目录；新发送另核当前适用性且每个冻结版本仅一次。代价是原结果不能当当前许可，替代须新版本，调用方仍须读取当前状态。

## 环境／数据库与后续

新增`20261212_040000_quote_v3_lifecycle_reasons`：隐藏回执nullable原因列及约束；已有记录保持NULL，非空原因存在时down拒绝，须前向修复。Payload类型由隔离types模式实际生成，仅两行差异；import map无变化，无新依赖或产品环境变量。各机保持既有`HUA_DEMO_SCHEMA_PUSH=false`、应用迁移后重启CMS，不以自动push重建手工约束。

只使用本批无宿主端口的虚构PG15 `4fed6e8b`／Node24 `b94b9fab`，实际PGDATA及Node规范目录均`/app/.local/crm/pgdata`；使用已核锁的原依赖缓存37572954，PG客户端仅装临时容器。未复制.env／宿主.git／数据库，不连接用户库、不挂Docker socket或触其他worktree。当前容器保留供后续验收，完成后核身份／库／进程、归档并仅清理本批资源。

原始报告仅本机忽略目录`.local/b09-runs/20261212/`，未上传、未入Git。无HTTP/UI放行、真实邮件、部署或自动合并。S01独立HTTP实际数据库身份不符断言／S02、自然人／实体设备／经营与生产验收、前批B06/B07/B08a/B08b Minor仍开放。用户合并后先核新main CI，再从最新main接B10；保留整份计划工作区至B15。
