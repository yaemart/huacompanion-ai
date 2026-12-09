# P2b B03：公开合同／目录引用存储基础交接

2026-12-09（北京时间）。分支`codex/shanghai-p2b-storage`串行整合本批及公共索引。

## 基线与范围

[PR217](https://github.com/yaemart/huacompanion-ai/pull/217)实核已合并至`b955aba077b2290dc3ac0d4d9a37271a9d080967`，包含源提交afe8cb3且树相同。[main CI run1111](https://github.com/yaemart/huacompanion-ai/actions/runs/48187782283)completed/success，五作业（含CRM主回归及fresh modules）全部成功后，才从最新origin/main新建本任务分支。原工作区干净，既有分支／worktree保留。

初步按计划允许的公开合同／目录引用拆点推进；公开合同专项退出0后，实测完整实现含迁移、runner及CI为376行，能在400硬限内完成，故同批补齐目录引用，不另留B03b依赖PR。超过350目标26行，未压行／搬移或豁免检查；生成类型另列。B01/B02已完成，不重复实现。

## 交付与存储裁量

- `service-quotes`增加可空contractSchema／contractFingerprint／termsRevision／termsSource，lineFormat上限扩展到3；totalMinor仍必填。旧1/2不反填、不重算、不改费用解释。
- 受信存储必须持当前事务、内部Symbol和专用报价runID；runID与restore归属绑定，复用未改动的customerAccessReleased真实数据库身份检查。只有runner自建随机PG15库、正确实际角色／目录／注释／连接池身份才可用。不是凭管理员或env布尔值开放；普通环境关闭。此为存储测试缝隙，不能替代B05原生身份／完整锁序和B07原子业务命令。
- 同一事务先以service_quotes实际serial序列nextval预留quoteID，再按B02公开域计算指纹，通过锁定适配器`p.db.create({customID,...})`写入。未开启全局allowIDOnCreate，不依赖LocalAPI data.id。写后规范读回必须一致；回滚可以留序列空号，不表示业务重复成功。
- 新隐藏`service-quote-catalog-links`逐quote＋lineId唯一，保存团队、原价／能力／执行主体的物理引用及严格规范内部reference。六个外键均RESTRICT；SQL核quote确为3、行存在、咨询团队、原价版本／revision／产品动作／币种单位及精确能力主体绑定。定义摘要为绑定材料，真实规范定义内容、资格／有效期及收款门禁仍在B06逐项复核，不能把FK当资格证明。
- 普通LocalAPI／列表／计数／选择字段／关系读取不能暴露格式3；新私有集合REST／GraphQL／历史及普通LocalAPI关闭。公开存储同样拒绝普通创建／修改；受信内部服务才可规范读取。SQL阻止旧格式升级成3、3降级或合同原位修改、引用改绑／删除／TRUNCATE；状态审核等元数据仅留受信存储边界，实际状态机由B08/B09实施。
- 迁移`20261209_080026_quote_v3_public_storage`由本批实际时间命名，新增公开列、隐藏引用、唯一性／FK及历史触发器；已有3时down拒绝破坏。引用还不是整笔完整报价，成本／审核证明／回执及跨行完整性由B04闭合。

## 实际验证与环境记录

Node24.22.1。本机基线1478/1478；完整`npm run check`退出0、1478/1478，0失败／跳过，lint0错误／既有440警告，类型及源码行宽通过。锁定Payload工具在隔离随机库生成类型，import map无变化。

本机55443由另一个worktree的PostgreSQL占用且凭据不同；两次启动均未成功（初次默认5432，后显式55443），只读确认后未停止对方服务／改密码／放宽目标守卫。改用本任务专属PG15与Node24容器，共享独立网络、无主机端口映射；仅复制Git源码和测试，不复制本机.env/.git/.local。镜像依赖锁不同，容器重新npm ci；以CI同构身份分支验证实际PG身份，不能称作云端CI。既有modules浏览器测试需要google-chrome命令，容器使用Chromium兼容命令，真实云端浏览器终态另核。

先写存储专项，实测缺contract_schema断言RED后实现；再写目录引用专项，实测缺隐藏表RED后实现。`node scripts/test-crm.mjs quote-snapshot-storage`及aggregate `quote-snapshot`已退出0：空库／前版旧行／重复迁移与旧列指纹、真实ID／hash读回、坏JSON／金额／保留ID、回滚、缺事务／伪Symbol／错目的／实际DB注释不符、通用选择／计数闭门、引用范围／重复／六FK及删除／TRUNCATE／非空down全部通过。实际DB身份负控只是存储层，不核销P2a S01独立HTTP负控。

前置失败另记：首次类型检查发现适配器TypeWithID、select字面量和可选destroy类型问题；初次断言全过后测试进程未退出，按既有测试改完整Payload清理及exit，重跑退出0。目录fixture先缺管理员、再缺同团队运营负责人，旧guard正确拒绝；能力revision／版本投影类型及误向创建解析器重传派生kind／scopeRevision已修正。均未放宽生产守卫，也未当作功能RED。

完整`node scripts/test-crm.mjs modules`和`build`已在本任务独立容器退出0，所有run随机库均由runner清理；包含既有目录／退役／真实HTTP和Chromium 1440/390／键盘回归。modules首轮在旧provider-capabilities迁移fixture回退父目录表时被新RESTRICT引用拒绝（2BP01），修正provider-capabilities及catalog-version-storage两个fixture的逆序回退／正序恢复后重跑全套成功，没有CASCADE或放宽FK。

独立整批复核和最终精确SHA云端六作业仍待本批实际回执，不能借main或本机绿色。新增专用quote-snapshot作业及aggregate，保留原五作业完整回归。原始日志仅本机忽略归档，未上传PR附件；最终CI产物／终态链接按PR实际回执核实。

## 一次整批复核与修正

独立reviewer对d49b682整批只读复核，0 Critical、4 Important、3 Minor。四项Important均在一次修正轮处理，无二次评审：

1. 报价查询过滤补readDistinct，真实混合旧版／格式3去重结果及totalDocs不含3；关系populate不能返回格式3合同正文。
2. 内部上下文必须显式绑定调用者进入LocalAPI前取得的`quoteV3StorageTransactionID`，并与当前事务ID严格相等。只有Symbol而由Payload自动开启事务的状态更新拒503且零写；错误绑定也拒绝，有权内部外层事务中的元数据变化随整体回滚。此绑定仍不是原生身份凭据，B05另核。
3. CMS只收既有空值及格式2/3；SQL对新写／改变格式号仅收空值或1/2/3整数。2.5创建／更新拒绝，旧版虚构副本里既有2.5行原值及旧列指纹在升级中保留，不静默修历史。
4. 引用团队／原价版本、revision、币种、单位、产品动作、现存但不匹配的执行主体／能力负例移到首次有效插入前，明确23514目标范围错误；随后独立验证唯一性（适配器转400、原生SQL23505），不靠重复键或不存在的FK对象掩盖。合同正文不匹配使用重新计算合法公开指纹的反例。

先在旧实现观察到去重含新标题、Symbol自动提交、分数格式接受三个RED。另仅在任务容器副本临时移除币种目标谓词，新目标负例实测Missing expected rejection RED；恢复完整SQL后，与三个运行时修正一起aggregate退出0。主工作区没有保留变异代码。完整check1478/1478退出0、0失败／跳过；修正后的完整modules及生产build也已重新执行并退出0，所有随机库由runner清理；精确SHA CI终态仍另核，不能借初版绿色。

新增Minor延期：CI实际标识quote-snapshot／名称Quote snapshot isolated PostgreSQL regression／20分钟，与计划复数／30分钟不同，扩展aggregate和配置必需检查前须对齐，当前按实际名称核CI；独立HUA_QUOTE_SNAPSHOT_ACCEPTANCE布尔开关未加入，仅随机runID＋真实restore归属，B05完整产品门禁须补计划开关及负例；旧报价列表不选lineFormat时逐行补查，后续利用findMany优化，当前正确但有额外查询成本。

复核保留项逐条裁量：B04闭合quote/line/cost/proof/receipt提交完整性；B05/B11核原生员工、客户Cookie及完整锁序；B06/B09/B11核真实定义摘要／来源资格／正常退价；B07/B09/B15核旧send/stage/AI竞争；B04/B08/B10核审核状态机、原始原因、事件和DTO私有范围；B11–B15核HTTP、确认、跨页及UI。代价是纯存储不能证明这些业务／权限／隐私／恢复保证。DB所有者主动禁用触发器或改结构属管理权限边界，应用守卫不约束DB超级用户；reviewer未核远端CI，由执行者核精确最终提交，用户决定合并，不能把本地复核当云端／合并回执。

## 未完成与接续

B03没有新的HTTP／UI／有权报价业务命令，没有原子quote＋cost＋event＋receipt链路；普通／托管／生产继续关闭，未部署、未触碰用户库。新增环境键仅runner生成的`HUA_QUOTE_SNAPSHOT_RUN_ID`，不新增生产配置；数据库变化仅本批增量迁移，类型由工具生成。

保留既有Minor：成本单变量私有摘要不变量用例留B04、B01支付意图编译期联合收窄、进程内-0；S01/S02、实体手机／真实人员／经营值、目标环境及分支保护管理权限仍延期。B05/B07及以后核原生身份、锁序、原键回放和COMMIT未知；B06核真实来源资格；B08/B10核审核证明与私有事件／读取；B11–B14核客户确认和浏览器恢复。纯存储测试不替代这些验收。

本批合并仍由用户决定；合并并实核main CI后，下一批为B04私有成本／审核证明／回执存储及完整性。
