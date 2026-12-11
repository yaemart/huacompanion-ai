# P2b B08b 批准／退回及私有审核证明交接

2026-12-11（北京时间）。分支`codex/shanghai-p2b-review-proof`，BASE`d2b5d73f27e31d5bf28cff2c1a60170234e410df`。[PR227](https://github.com/yaemart/huacompanion-ai/pull/227)由本分支串行整合报价／权限及公共索引，用户决定合并。B08a已由PR226合并，本批补B08剩余审核基础；本地最终验证完成，精确源云CI与最终对齐以PR回执为准，不提前开始B09。

## 前置

PR226最终`621b474`已合并main`d2b5d73`，包含关系及文件树一致已实核。[main run1158](https://github.com/yaemart/huacompanion-ai/actions/runs/48789687684)终态completed/success、6/6作业成功，CRM主回归及独立新库modules两步均success；之后才从最新main开分支、修改业务、运行测试和启动专用容器。开分支前fresh fetch确认main未再前进，工作区干净。

沿用已接受设计、原计划及根工作区／手工Task8b简报。整份计划状态保留至B15，不重做已完成任务，不叠加PR。业务增删当前395行（包含纯协议导出及所有旧接缝），生成文件0，遵守350目标／400硬限，不压行或搬业务逻辑到测试。

## 已实现

- `review`仅在完整271→281→283→272原事务中执行。当前原生经理权限、显式自审所需管理员权限先于原回执读取；新决定还核case revision、quote.updatedAt、同case格式3 draft/pending和真实创建人。普通经理起草人不得自审，管理员自审必须selfReview=true且有有效原因，非创建人不能冒用该标识。
- 服务端由实际冻结材料计算四集合：全责任行、调价行、代收行、unknown行。批准必须逐项精确确认，退回允许合法子集；重复／漏项／额外ID拒绝，客户端不能自定required。按用户接受规则，未知成本可经经理明确逐行确认批准，未变0或输出利润。
- 批准复用B08a对原价／能力语义／六方责任／收款及已知成本的当前适用性复核；退回不要求来源仍可新引用。两者都保持原正文、金额、ID、revision、公开指纹和case指针；已退回合同须另存新版本。
- 仅共同写quote安全审核元数据、case revision+1、安全review事件、私有证明和原结果签名回执。不调用旧quoteApproval／quoteReviewWithNotices，不产生通知／邮件／workflow。quote.reviewReason与event.reason始终null，detail固定五个安全锚点，响应仅原结果四字段。
- 私有加载仍不导出；经理准备仅得到公开合同／时间戳及一次性opaque handle。handle与Payload、原req、当前scope、用户和原键绑定，伪造／复制／原始值不可用。普通有权内部消费者只得到void验证结果，无成本／required／摘要／原始原因DTO。
- `quote-review-v3`独立HMAC按固定数组编码实际quote/case/revision/创建人、reviewer及实际event ID／dedupe／时间／安全detail，绑定decision/selfReview、完整私有原因、publicFingerprint/privateIntentDigest/costDigest和两组四集合。保持B04九键record，不加schema／公开指针。读回先严格规范校验，JSONB对象键序变化可通过；不可把任意record直接stringify签名。
- 按实际reviewedBy／reviewedAt／decision及实际event定位证明，歧义／缺失关闭；检查全部冻结摘要、确认集合、完整HMAC及实际事件。review原回执读取也核该证明，独立COMMIT核实同样覆盖。原正文原键可在正常退价后恢复原审核结果，不重新抓B或重建证明。

send／withdraw／stage仍503，无HTTP/UI、客户确认或生产写入放行。

## 实际检查

Node24.22.1，锁定依赖未变。基线check1478/1478、0失败／跳过；旧B08a专项退出0。先写真实pending审核测试，现有review入口实际503导致合法批准、权限403和四集合409期望失败，构成行为RED；重复ID／缺原因原纯解析已正确，不计RED。首版接通后这些真实行为GREEN。

当前review-check退出0：1478/1478、0失败／跳过、lint0 error／440既有warning，1435源码文件格式和行长通过，无豁免。`decision-full-3`整套B08a+B08b退出0，实测：

- 混合已知／unknown成本、0元调整、代收、四集合精确批准；并发同键只一个event/proof/receipt、case只增一次，后续原键回放零额外业务写入。
- 普通经理作者自审拒绝、管理员实际作者显式例外正例、非作者冒用例外拒绝、无有效原因拒绝。
- quote／case／event／proof／receipt五处实际写后故障全表行回滚，错误不带私有标记。serial空号属于正常事务回滚，不宣称回收序列。
- A退役且有B、能力语义重核、代收关闭、已知成本退役、报价自身到期：批准409且零行变化；退回可用合法子集并保持冻结合同。paused待审可退回为空确认；额外ID409，阶段保持paused。
- 独立显式编码计算HMAC与实际记录相等，真实JSONB键序读回有效。正常UPDATE先23514拒绝；仅自有虚构库owner夹具临时绕过相应不可变trigger，篡改proof原因／空白／摘要／集合／签名／自审／决定／审核人／event及冻结成本／内部调整原因，普通void helper与原回执均503且不泄漏，私有行及trigger逐项finally恢复。独立伪approved元数据无实际证明仍503，不作为批准依据。
- 经理准备出口仅opaque handle，复制handle／scope及非原生对象拒绝；普通准备403。密钥变化先使旧JWT401，新密钥重新原生登录后旧HMAC503。
- 角色变更主动撤销旧JWT401；重新原生登录后失经理角色403，失管理员但仍经理的原自审回执也403。正式命令和直接回执读取在任何私有／回执行读取前拒绝，零副作用。
- 实际双连接观察pg_blocking_pids：能力暂停先行则批准409，批准先行则私有证明与批准结果持久化，随后暂停不改历史结果；两序无死锁、屏障有界。
- 真实COMMIT成功但丢响应且独立读回失败为unknown；故障前调用方原正文／原键经全新原生进程恢复同事件／ID，quote/event/proof/link/cost/receipt无额外行；正常退价并有B后仍恢复原结果。

准备修正不计产品RED：opaque handle的TS unknown边界已加实际对象／WeakMap守卫，不强转；测试误把密钥／角色撤销后的旧JWT当仍有效，改为分别验证401及新原生登录后的MAC503／失权403；测试输出211字符已缩短，无检查豁免；伪元数据夹具声明顺序已修正。没有为测试放松任何安全门禁。

补充显式Native／case/quote ETag／跨范围用例及两项必修后，最终四项串行回归全部退出0：`node scripts/test-crm.mjs quote-snapshot`为215个PASS日志组；`npm run test:crm`为419组，包含真实HTTP、Chromium1440／390／键盘及PG15成对恢复；`npm run test:modules`为独立新库49组；`node scripts/test-crm.mjs build`完成49页面。日志组数量不是独立用例数。一次整批只读复核、单次必修修复及最终全量本地回归完成。精确源push／PR各六作业终态、最终提交与远端对齐见PR227最终回执，不能用main或初版源码的绿色代替。

## 一次整批复核及补强

固定`d2b5d73..f4aaa64`由一个全新Astra high上下文完成只读整批复核：0 Critical、2 Important、1 Minor。两项均按实际影响保留Important，单次修复，未作第二轮复核。

1. 原键指定event可先过滤掉同一审核元数据元组的其他候选，绕过歧义。真实B04受信存储追加第二个相同quote／审核人／时间／决定的事件和证明（保留全部SQL约束），普通void已503而原键实际成功，产生Missing expected rejection RED。修复为先查全部候选、要求唯一，再核原回执event；两条路径均503、全表行不变GREEN。
2. 保留已退回proof／receipt，仅用受信元数据路径回退draft/pending并清By／At。原键实际409而非503，新键实际又批准一次；再回退为数据库实际NULL未送审状态，新键又可送审。三项均实际RED。修复后原回执的已审核阶段矛盾统一503；同一原团队门禁内读取既有证明历史，任何新送审／决定遇已有证明均503、零行变化。明确修复夹具元数据后原正文原键可恢复原退回结果，不新记决定。NULL枚举准备错误不计行为RED。

`review-green`整套B08a+B08b含四个必修反例全部退出0，`review-check`1478/1478、0失败／跳过、lint0 error／440既有warning、1435行长文件无豁免。当前业务增删实测395，保留清晰代码与原有安全检查。

延期Minor：批准准备与当前引用复核重复加载同一冻结材料，持有四把全局排他锁，吞吐可能受影响；未做延迟基准。本轮不顺带优化，写后与提交后的独立重读保留。

复核三项未作判定逐项裁量：B09–B15旧send/stage/AI双序竞争、发送及首次确认资格、原Cookie／跨标签／完整读取与HTTP/UI仍由后批完成，代价是本批审核基础不能替代客户／生命周期验收；实际PG、浏览器、CRM/modules/build和精确源云CI由执行者核实，代价是静态复核不能冒充实测；S01/S02、自然人、设备、经营与生产仍开放，代价是虚构数据不能替代现场证据，前批Minor继续延期。

## 裁量与边界

1. quote没有currentProof列。绑定实际reviewedBy／At／decision与event，歧义关闭，不用max ID猜“最新”。代价是B09之后必须保留审核元数据并消费void验证器，不另造公开指针。
2. case阶段限制保留于送审；审核以当前case CAS、draft/pending与当前经理权限为准，批准另核当前来源。代价是审核决定不授予发送能力，B09必须检查当时阶段。
3. 证明只核冻结材料及实际审核／签名，历史回执不做当前目录选择；批准另核适用性，退回可在来源失效后留审核记录。代价是B09/B11仍须按各自场景单独验证当前资格，不能把历史证明当当前可发送／确认。

账号ID差异和管理员例外不能宣称自然人独立已验；一人一号／独立人员任命、S01独立HTTP实际DB身份不符断言／S02、真人／设备／经营事实及生产验收保留。B08a到期边界400／409分类Minor、B07旧确认完整读取Minor、B06两项及重复主体读取Minor仍延期，不在本批顺带修复。

## 环境与后续

无迁移／schema／依赖／产品环境变量变化。两个自有无宿主端口容器：PG15 `08e16b30`、Node24 `a835d314`；实际PGDATA与Node规范路径均`/app/.local/crm/pgdata`，0600虚构pg-password、GITHUB_ACTIONS=false走既有本地客户端分支。原缓存37572954a239及PG15镜像均保留；首次tag inspect暂时NoSuchImage，实际清单确认原ID后按不可变ID初始化，PG15客户端只装临时容器。保持真实role/name/path/owner校验，不连接宿主数据库、不挂Docker socket、不复制.env/.git/.local或触其他worktree。

报告已归档至本机忽略目录`.local/b08b-runs/20261211/container-reports/`，未上传或入Git。清理前确认非默认数据库0、Node仅sleep／ps；正常stop后仅移除本批Node`a835d314`和PG`08e16b30`及匿名卷，并独立inspect确认不存在；原依赖缓存及其他环境保留。最终提交前fresh fetch确认main仍为`d2b5d73`，补丁检查通过。无部署、真实邮件或自动合并。用户合并本PR后，先核新main CI，再从最新main开始B09；本批不预先实施B09。
