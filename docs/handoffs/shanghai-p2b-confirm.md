# P2b B11a 客户确认守卫基础交接

2026-12-12（北京时间）。分支 `codex/shanghai-p2b-confirm`，BASE `0381a406b75a27c67753895ca1fc6dbc9ab3caa9`，草稿[PR231](https://github.com/yaemart/huacompanion-ai/pull/231)。本分支为代码、测试及公共索引唯一串行整合者；用户决定合并。

## main 合并门禁与本批范围

PR230源`5560dce55522b425cb43426f2a5715be71064f4e`已合并main0381a40，祖先与同树核对成功。[main1184](https://github.com/yaemart/huacompanion-ai/actions/runs/48956115944) completed/success、6/6，CRM主回归及独立新库modules两步均success后，才建本分支、写测试／代码、启动专属容器。fresh fetch main仍0381。沿已接受的根目录任务分支、内联实施及同一计划工作区，保留至B15。

完整B11原型经唯一整批复核补三项必修后，业务增删446行，超过400硬限。本PR收窄为B11a守卫基础，最终业务增删294行（含runner、共享别名提取的全部增删、已有消费修改）。未压行／搬移规避，不作行长豁免。B11整体未完成，原子确认／持久化回放须B11b顺序接续。

本批提供：

- `readQuoteV3ConfirmationState`：在B05完整受控事务、原Cookie证明及当前view／confirm和轨核验之后读取既有回执；首次读取先核客户可见状态，正常未发草稿与不存在目标均404，已发但缺失／损坏发送证据仍503；核实际签名发送回执。
- `verifyConfirmationReferences`：核冻结目录link物理绑定、原价格定义与公开快照、当前主／备用能力、六方责任及收款／代收条件。正常价格退役仍使用冻结A，不替换B；当前成本退役不影响此校验，无应用层私有成本／审核证明查询。
- `quoteCompanyAliasCheck`：从原有统一逻辑提取当前、旧格式2及格式3历史公司别名与相同归一化规则，供既有员工装配／审核／发送及本批引用检查共享；manual/provider责任主体和代收受益人发生别名冲突时409。
- `requireConfirmationTime`：在调用方提供的最终规范时刻同时核报价有效期和全部行的服务开始时间，开始时间相等仍允许、越过即409；B11b必须在首次写入前、计算最终at之后调用。
- 既有确认回执核验补actual status／confirmedBy／confirmedAt与原事件绑定；HMAC域和旧1/2协议字节不改。

本批没有 `confirmQuoteV3` 成功命令、确认／工作流消费、客户确认事件投影接线或新回放子进程入口。验证辅助函数仅在测试中组合读取守卫，不构成业务命令，也不核销latest／stage／ETag／公开指纹等B11b命令义务。既有旧5字段入口仍409拒绝格式3。本批无HTTP／UI、依赖、迁移、CMS字段、生成类型或产品环境变量变化，普通／托管／生产仍默认关闭。

## 实际验证与一次复核

基线check1492/1492，B05核心46组、B10投影53组及启动门禁通过。先补closed503原型边界后观察合法native7／legacy8等12组真实RED，初版13组GREEN；资格／来源／签名／确认元数据12项实际RED后26组GREEN。完整原型48组、报价355组、CRM419组、独立modules49组、构建49/49均通过后，才进行唯一整批只读复核。

复核为gpt-6.2-astra/high，范围0381a40..96297b6，0 Critical、3 Important全部保留，1 Minor延期，未再复核。实际RED：草稿503而非404；最终时刻越过服务开始仍接受；新增历史manual/provider/代收受益人别名后仍接受。代收最初假阳性来自后续夹具关闭开关，恢复true并加正控制后真实RED；不计产品修复。三项在同一TDD修正轮完成，完整原型54组及启动门禁真实GREEN，原接受键仍可历史回放。原型446行不作为交付。

当前实际B11a：专项`quote-snapshot-confirm-foundation`退出0，33个B11a PASS组及启动门禁；包含原Cookie／当前授权、正常退价与成本退役、仍合格但能力语义变化、物理来源／发送签名损坏、六类客户PG281与价格／能力PG271两种真实阻塞顺序、三项必修守卫及独立阳性对照。所有校验全表或业务表零写，报价保持sent。随后核心回归退出0；`foundation-check`退出0，1492/1492、0失败／跳过、0 error／440既有warning。1512个实际运行源码／锁文件与本机逐一哈希一致；精确任务容器旧原型七个文件已移除，确认／回放文件实际不存在。

当前B11a最终本地全部退出0：完整报价340组／12个完成回执、CRM419组／24个完成回执（含旧确认／acceptance与真实Native HTTP／Chromium）、随后独立新库modules49组／9个完成回执，最后生产构建49/49。1512个运行源码／锁文件与最终工作区哈希一致，后续仅交接文档变化。fresh fetch main仍0381。精确最终提交的push／PR双CI与远端一致性由PR231最终回执给出，用户决定合并。此前355／48／54组属于原型证据，不可用作本批功能已发布或B11整体完成的证明。

首次收口提交39e0c8d的push1187／PR1188在本交接Markdown格式检查退出1，源码lint为0 error／440既有warning。根因是最后文字更新后漏跑Prettier；该失败单列，不当作绿色结果。本次修正仅涉及文档格式及这条失败记录，1512个运行源哈希未变；修正后的完整check和最终新提交双CI须重新实核，不复用39e0c8d的失败结果。

## Rulings 与代价（按发生顺序）

1. 发布计划使用Bxx标题，task-start11退出3；保留计划和解析器，使用精确手工brief。代价：接手者须读brief，不能以空解析结果判断完成。
2. 旧B05合成确认缺accepted／确认人／事件时间；只补受保护测试准备，不生产回填、不改HMAC或旧1/2。代价：合成草稿证明不能冒充真实业务确认。
3. B12新HTTP的Origin／限额／响应与S01/S02独立负控后置。代价：CLI与旧HTTP回归不能证明新HTTP链路或核销S01/S02。
4. B13/B14浏览器存储、双标签、重载、身份代次后置。代价：当前服务基础不能保证客户端协调或恢复界面。
5. B15全链／升级及旧send/stage/AI完整双顺序组合矩阵后置，保留既有封口及回归。代价：不能宣称全部Q01–Q12组合验收。
6. 真人、实体设备、经营和生产放行保持外部验收。代价：虚构库不代表实际营业可用。
7. 最终SHA双CI、远端对齐及容器清理由实施者在修正后独立实核。代价：静态复核不提供这些证据，须以最终回执为准。
8. 必修后完整原型446超过400，按安全边界拆B11a／B11b，B11a保持成功命令及消费未接入。代价：增加一轮用户合并／main CI，B11整体仍未完成，原型结果不可当本批可用能力。

Deferred minors：B11-M01确认状态读取和既有回执读取重复完整授权，在四把排他锁下多一轮查询，后续优化仍须保留原请求与回执case授权。B10b-M01门禁／坏wire错误优先级、B10b-M02坏实体404／503分类、B10-M01员工dedupe键、B10-M02未用ids及此前Minors保持开放，本轮不修。

## B11b 明确接续步骤

本PR用户合并后先核精确main终态六作业及CRM两步，再从最新origin/main建立`codex/shanghai-p2b-confirm-command`。新增独立交接，不叠加PR，不提前开始B12。

1. 接本批原Cookie／可见状态／发送证明／原引用／别名／最终时间基础，恢复严格七／八字段的`confirmQuoteV3`。当前授权先于历史；首次另核latest/sent/awaiting、ETag、公开指纹及批准状态。最终at按quote／case时间单调计算，再调用`requireConfirmationTime`，才可首次写入。
2. 同事务更新quote accepted、当前确认人／时间、case revision／acceptedQuote／resourceConfirmed=false、最小确认事件、既有工作流和签名回执；恢复安全事件投影的白名单及隐藏客户ID。原回放只返回原case／quote／duplicate，保持当前权限优先、不重新核当前资格。
3. 保留COMMIT unknown类与原请求／原键，恢复新进程同Cookie／原body／原key回放；完成九阶段实际回滚、同／异键并发、撤权／注销／停用／换号双顺序、未来状态原键回放及三项复核回归的历史阳性对照。
4. 保留foundation aggregate子模式，新增已实现的confirm子模式。重新跑专项、check、全quote、旧确认／acceptance、完整CRM、新库modules、最终构建、一次新批次整批复核、资源清理及最终精确双CI。B11b合并和main CI成功前不开始B12。

本机忽略档案`.superpowers/sdd/2026-12-08-shanghai-p2b-quotes/b11-fixed-full-prototype/`及patch含修正后的完整原型与清单，未上传。Git中的56a1b92保留初版命令和测试，可作另机重建材料，但须接入本批最终时间守卫与全部补强，不得直接当最终实现。保持整个计划工作区至B15；不声称另一台电脑已同步。

## 环境与剩余

仅本任务无宿主端口的虚构PG15／Node24：PG `893232ec052650857a1b2d2ee004324fdbf6d3cd071626cc6002382edefb2d8b`，Node `65974d6218034002889fb484f7cd6f20155287fe48d25dc3229f4a3cc6e64881`。最终完整ID核对成功，非默认数据库0，Node非僵尸进程仅sleep／ps；报告归档后正常stop10／rm-v，独立inspect确认两者均不存在，依赖缓存`37572954a239e8f04f8f2edeca700b35603352fb92c830ff4d6450e55722b90a`保留。未复制真实.env／宿主.git／用户库，不挂socket、不触碰其他worktree。原始报告只留本机忽略目录`.local/b11-runs/20261212/`，未上传。

各机仍须应用既有B09私有原因列迁移，保持`HUA_DEMO_SCHEMA_PUSH=false`，结构变更后重启CMS。本批无新环境变量／数据库结构。B11b、B12–B15、S01/S02、真人／设备／经营／生产和此前Minors均未核销；不自动合并、部署或真实外发。
