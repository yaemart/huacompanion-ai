# P2b B09 发出／撤回／受限阶段变更交接

2026-12-12（北京时间）。分支`codex/shanghai-p2b-lifecycle`，BASE`47d2576db9e2b7ea614c5044f425ce90c07b3df6`。本分支串行整合报价／权限、隐藏字段／迁移及公共索引；用户决定合并。沿已接受计划完成B09，B01–B08不重做，B10以后未开始。

## 前置门禁

PR227源`547c8a03004610872dfe696b04e5bcdd2145200e`已合并为上述main，包含关系和同树已核。[main1163](https://github.com/yaemart/huacompanion-ai/actions/runs/48862650628)终态completed/success、6/6，CRM主回归及独立新库modules均success后才开分支、改源码、运行测试和启动容器；之后fresh fetch确认main未再前进、工作区干净。

## 已实现

- 发送、撤回、受限stage统一使用271→281→283→272完整事务、当前原生员工／case权限与CAS；报价目标另核格式3、同case及quote ETag。发送仅允许原阶段白名单中的draft/approved，不凭reviewStatus放行，必须验证实际私有证明，再复核原价／能力语义／六方主体／收款和原已知成本，unknown确认仍精确匹配。
- 发送只将原sent/accepted的1/2/3版本标superseded，保留冻结正文／金额／ID／公开指纹及原确认。新版本成为sent/latest，accepted清空、等待客户确认，资源标记及安排／provider清空；逐个重置一次性受信写标记，保证3替代3也能原子完成。
- 撤回仅draft/sent，明确目标与原因；目标为latest时清latest并回quoting。stage只允许discovery/quoting/paused/cancelled，复用原状态机；涉及sent时同事务明确标withdrawn，暂停保留latest/accepted，其他三个目标清指针，合同与确认历史保留。纯旧case继续旧入口；arrange／履约阶段及新客户确认未开放。
- 均写安全五锚点事件、case revision+1及签名回执；仅公开状态变化排通用workflow消息／待处理邮件，未发出且非latest的内部草稿撤回不通知客户。最终记入sentAt／事件的同一时刻须早于报价expiresAt，再开始首次状态写入。响应仍四字段，stage的quote与revision同时null；不同动作或原因不能换用同一键。
- 发送为每个冻结版本的一次性动作，实际不可变send回执历史阻止元数据回退后新键再发；原回执验证实际发送状态与sentAt/event时间，HMAC单独绑定send事件时间。批准证明及冻结成本篡改、缺证明、伪approved或发送锚点异常均关闭。
- 撤回／stage原因存入隐藏回执的独立`intentReason`列，以可选独立HMAC分量绑定；原record仍八键、review proof仍九键。普通event.reason仍null，响应／workflow不带原因原文。旧NULL回执及未使用新字段的旧服务调用保持原签名字节，原始原因不会从旧hash反推或补造。

## 当前实际验证与待办

Node24.22.1，依赖锁未变。基线check1478/1478及完整B08a/B08b退出0。合法send／withdraw／stage真实503构成三项RED，随后GREEN；另实测3替代3、原键元数据回退、新键重复发送、sentAt异常及配对event时间篡改五项RED→GREEN；已接受原因丢失两项RED→隐藏落库／签名GREEN。SQL保护先实际23514拒绝，仅自有虚构库夹具临时绕过相应trigger，finally恢复，不放松产品约束。

修复后的最终`npm run check`退出0：1478/1478，0失败／跳过，lint0 error／440既有warning，1455源码文件格式及行长通过、无豁免。完整`node scripts/test-crm.mjs quote-snapshot`退出0、252个PASS日志组，覆盖B01–B09及旧签名字节；B09专项36个PASS日志组（日志组不是独立测试数）。已实测权限／CAS／跨范围／严格wire、当前owner撤权先于私有读取，A退役有B、能力语义变化、代收关闭、成本退役、报价到期和原价自然到期均拒绝且零行变化；合法撤回仍可执行。真实旧格式2批准、发送、客户确认及暂停／恢复后被新3替代，旧确认／发送原键只回放、历史不改。

十处真实写后故障覆盖旧／新quote、case、event、workflow事件／任务／员工与客户消息／邮件队列及回执，全表行回滚；成功路径所有写入同一事务，通用消息、队列未派发及原键零新增已验。伪approved无证明、发送前／原键路径的proof与成本篡改503、独立发送HMAC编码、私有原因修改／清空503及恢复、空迁移down/up、非空回退保护均已验。

实际双连接以pg_locks／pg_blocking_pids观察12个执行顺序：281下发送对旧stage/send/AI的六序、271下原生命令退价／暂停能力四序、272下原生logout两序，均无死锁。变更先完成则发送409或401、业务零写；发送先完成则历史结果持久，注销抢在独立核实前完成可返回未知，重新原生登录后原键恢复。send／withdraw／stage分别实测真实COMMIT成功但响应和独立读取丢失，再以新PID原生进程用原调用方正文／原键恢复；所有service/workflow表指纹无新增，合法认证session变化另计。正常退价且存在B后，原发送结果仍可恢复，不重选B。

最终串行`npm run test:crm`退出0、419个PASS组，含真实原生HTTP、Chromium 1440／390／键盘及PG15配对备份恢复；随后独立新库`npm run test:modules`退出0、49组；`node scripts/test-crm.mjs build`退出0、49/49页，编译保留warning。一次复核必修、本地完整验证和本批环境清理均完成。精确最终推送SHA、push/PR各六作业终态及最终远端对齐由[PR228最终回执](https://github.com/yaemart/huacompanion-ai/pull/228)记录，不用初版绿色结果替代最终提交；合并由用户决定。

## 一次整批复核

固定`47d2576..a494011`由一个全新Astra high上下文只读复核，0 Critical、3 Important、2 Minor。三项按实际影响保留Important，已单次修复并逐项实际RED→GREEN，未作第二轮复核：

- 实际首条原因INSERT尚未COMMIT时，down被观察到等待AccessExclusive锁，旧实现错误允许回退；测试外层ROLLBACK保全夹具。修复后先取表锁再检查，等待写事务COMMIT后返回23514，列、原因及签名回放保留。
- 未发出且非latest草稿撤回曾真实新增客户通知／邮件；修复后所有workflow表指纹不变，内部事件／原因／回执保留。另实测已发latest撤回仍通知，两个原键均零新增。
- 最后资格核对及旧报价查询后将可控时钟推进到expiresAt，旧实现仍成功发出；修复后以实际将写入的时刻拒绝409，旧／新quote、case、队列和回执全部不变。

修复后check退出0：1478/1478、0失败／跳过、lint0 error／440既有warning，1455源码文件行长通过、无豁免；完整B09专项36个PASS日志组及启动门禁通过。业务增删343行（含19行迁移、6行索引注册及5行runner），生成类型另计2行。最终报价aggregate／完整CRM／新库modules／49页build均在修复后重新串行完成、全部退出0。

修复前完整CRM曾419个PASS组退出0；紧接modules因旧provider-capabilities迁移往返只重建基础evidence表、未重应用新增原因扩展而报42703，不能算产品RED。已在provider-capabilities和catalog-version-storage两条往返链补扩展，保留全部原指纹断言，本次最终modules实测49组退出0，失败日志仍保留于本机忽略归档。

延期Minor：混合case仅更新旧latest后的一次性写许可可留到事务结束，尚无后续误写；发送历史否定查询缺专用索引，四把全局锁下的大表吞吐未测。本轮不顺带优化，前批B06/B07/B08a/B08b Minor继续延期。

准备修正不计产品RED：部分action联合类型须显式stage缩窄；Payload高层select的id隐含存在；历史对比使用depth0避免把合法变化的关联case误算为改合同；catalog状态为effective；PG numeric的attempts原始值为字符串0；旧B07/B08“动作仍503”断言已更新为当前相应门禁，原有原子性／隐私断言保留。

## 裁量及代价

1. stage按原状态机在同事务明确撤回sent，暂停保留指针、其他目标清指针。混合case可能仍有旧1/2 latest，不能要求先经已封口的旧入口撤回。代价是未来UI须清楚呈现暂停／回退对当前报价的影响，并以整笔stage回执核实。
2. 原因需可审计，新增隐藏回执列，普通事件保持null，兼容旧NULL。代价是各机需迁移并重启CMS；旧未保存的原文无法恢复，B10如读取私有审计须独立授权。
3. 原键验证历史批准与发送锚点，不重选当前目录；新发送另核当前适用性且每个冻结版本仅一次。代价是原结果不能当当前许可，替代须新版本，调用方仍须读取当前状态。
4. 复核未判定的格式3首次客户确认保留B11，仍须原Cookie及当时主体／价格资格。代价是发送证明不等于客户同意，也不能替代首次确认验收。
5. 完整员工／客户投影及经理私有审计读取保留B10；本批只核新增写入的可见性。代价是不能宣称完整客户读取已交付，隐藏原因不得沿普通接口暴露。
6. HTTP、同页／双标签恢复、履约、部署和真实派发保留后批。本批只验证内部受控runner和虚构队列，代价是不提供浏览器全局未决锁或生产交付保证。
7. 撤回不自动完成既有员工quote-sent跟进待办；现有规则只在新版替代／确认时自动结案，撤回不证明员工跟进已完成。代价是旧待办仍可能按原截止提醒，员工须明确完成／延期，后续可另定带审计的自动结案政策。
8. 不为B05通用存证器人工构造、缺实际发送历史的send回执补造兼容记录；B09前正式发送关闭、无业务调用方生成此历史。代价是此类本机人工夹具可能503，需重建，不能冒充已发生发送；旧stage空原因签名字节仍兼容。

## 环境／数据库与后续

新增`20261212_040000_quote_v3_lifecycle_reasons`：隐藏回执nullable原因列及约束；已有记录保持NULL，down先取表排他锁再检查，非空原因存在时拒绝，须前向修复。Payload类型由隔离types模式实际生成，仅两行差异；import map无变化，无新依赖或产品环境变量。各机保持既有`HUA_DEMO_SCHEMA_PUSH=false`、应用迁移后重启CMS，不以自动push重建手工约束。

只使用本批无宿主端口的虚构PG15 `4fed6e8b`／Node24 `b94b9fab`，实际PGDATA及Node规范目录均`/app/.local/crm/pgdata`；使用已核锁的原依赖缓存37572954，PG客户端仅装临时容器。未复制.env／宿主.git／数据库，不连接用户库、不挂Docker socket或触其他worktree。全部最终本地验收后已核对完整容器身份、非默认数据库0及活动Node进程仅sleep／ps，归档container-reports后正常stop再rm-v，仅删除这两个完整ID及其卷，并独立inspect确认不存在；原依赖镜像37572954完整ID仍在，其他环境未动。

原始报告仅本机忽略目录`.local/b09-runs/20261212/`，未上传、未入Git。无HTTP/UI放行、真实邮件、部署或自动合并。S01独立HTTP实际数据库身份不符断言／S02、自然人／实体设备／经营与生产验收、前批B06/B07/B08a/B08b Minor仍开放。用户合并后先核新main CI，再从最新main接B10；保留整份计划工作区至B15。
