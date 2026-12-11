# P2b B08a 送审与原引用复核交接

2026-12-11（北京时间）。分支`codex/shanghai-p2b-review`，BASE`28135ed589a3b71303839f0f5c49a1ff82127d26`。本分支为报价／权限及公共索引的串行整合者，用户决定合并。B08按动作拆为B08a送审基础、B08b批准／退回及私有证明，**B08整体未完成**。

## 前置与拆批

PR225已合并，main`28135ed`包含最终`df7ad76`且文件树一致。[main run1153](https://github.com/yaemart/huacompanion-ai/actions/runs/48767468361)已实核workflow completed/success、六作业成功，含CRM主回归及独立新库补充modules；此后才开分支、改源码和启动容器。

已接受计划允许B08按动作分批，业务增删目标350／硬限400。仅当前引用完整复核和送审的首版实测已350行；完整审批签名／验证还需独立实现，不能通过压行或搬进测试避限。因此本批完整交付送审基础，后续B08b需本PR经用户合并及新main CI通过再接。当前业务增删373行（含runner5行和全部接缝），生成文件0；审核／退回／发送／撤回／stage仍503，没有HTTP/UI或产品写入放行。

## 已实现

- `quoteV3Action`在完整271→281→283→272事务中接通submit-review。当前原生身份／case授权先于原回执；合法原正文原键回放不受新case revision、quote.updatedAt或正常退价影响。
- 新送审核对当前case revision、quote.updatedAt、本case格式3未送审草稿及允许阶段。原ID／版本／金额／行ID／条款／公开指纹都保持不变；只原子写pending元数据、case revision+1、安全事件和签名回执，时间戳单调递增，不修改latest/accepted指针。
- 从真实冻结公开合同、目录引用及成本快照重建仅供验证的输入，复核原priceID、完整定义／版本、原capability/subject语义、当前六方名称／资格、收款／代收门禁、服务窗口和已知成本原定义／场景／金额／当前有效期。绝不换B、重选成本、自动变unknown或复制新模板正文。
- 私有材料加载函数不导出，服务端验证四种required集合及私有／成本摘要与SQL状态一致；普通运营的内部验证出口也只返回公开quote和updatedAt，不返回成本／required／摘要。迁队先核原引用团队一致，再执行私有材料函数。
- quote.reviewReason／reviewedBy／reviewedAt保持null，event.reason为null、detail仅五个安全字段；回执和响应仅安全锚点。不发送通知，不写审核证明，不调用旧quoteApproval／quoteReviewWithNotices改合同。

## 实际检查

Node24.22.1，锁文件未变。基线及当前`npm run check`均1478/1478、0失败／跳过，退出0；lint0 error、440既有warning，1428源码文件行长通过、无豁免。`quote-snapshot-review`整套退出0，实际包括：

- 混合主管已知成本／unknown、0元调整与代收的完整合同，由普通运营送审成功；私有字段不进入helper／操作回复／原businessRead事件、错误或通知。
- q元数据／case版本／event／receipt四处实际写后故障全回滚；并发同键仅一次；stale case／quote、伪造native对象／scope、跨case／scope拒绝；再次送审及未启用动作零写拒绝。
- 售价A退役并存在B、能力仍eligible但原语义改变、代收关闭、已知成本退役、公司改名和报价自身到期均409、零写、不换原合同；冻结模板正文在当前模板改写／停用后仍可送审且不改正文。
- 私有成本普通SQL更新先被23514拒绝；仅在本轮自有虚构库临时绕过对应不可变trigger制造成本数学不一致，送审503且错误不含私有原因／成本状态，finally恢复原行和trigger。
- case迁队后，临时用会抛异常的私有材料函数检测：409发生在该函数执行前；finally恢复原函数。该夹具不关闭产品门禁，不影响用户库。
- 实际双连接观察pg_blocking_pids：能力暂停先行则送审409，送审先行则pending和原回执持久化、后续暂停不伪造一次新送审；两序无死锁，屏障超时有界。
- 真实COMMIT成功但丢响应且独立核实不可用时unknown，新原生进程用故障前调用方原正文原键恢复同事件／ID，零额外quote/event/link/cost/receipt；正常退价后仍恢复原结果。
- 新CLI入口导入Payload/config前校验目的／运行标记与真实PG身份；错误purpose或运行标记匹配但实际owner不符均零行／会话副作用。复用B07守卫与恢复子进程。

已观察的行为RED是既有入口对有效送审返回503；新复核首版误将PriceOption没有的selected unitMinor与冻结单价比较而409，已按原目录base与冻结调整单价分开校正，0元／调价合同验证通过。容器仅输出函数栈位置作诊断，未输出数据值，未提交诊断代码。fixture账号ID类型收窄单独修正，不计行为RED。

首次完整quote aggregate、CRM（含PG15配对恢复、原生HTTP与Chromium）、modules及独立49页build均退出0。最终修复后的`npm run check`已退出0、1478/1478、0失败／跳过；修复后完整quote aggregate、CRM（含原生HTTP／Chromium和PG15配对恢复）、独立新库modules及49页build再次全部退出0。最终推送、精确源SHA两套CI及远端对齐的证据见[PR226](https://github.com/yaemart/huacompanion-ai/pull/226)最终回执，不能拿main或首版绿色代替。本文件记录实际完成的本地验证，云端结果按最终源提交独立关联。

## 一次整批复核与修复

对固定`28135ed..1fa7078`进行一次全分支只读复核（Astra high，新上下文）：0 Critical、1 Important、2 Minor。保留起价缺少显式成交选择为Important；将导出helper泄漏成本专属错误按普通运营私有信息影响升为Important，不能只依赖当前唯一业务调用点的外层catch。两项各有实际数据库反例先失败，单次修复后送审全套`review-green-2`退出0，不作第二轮复核。

- 起价反例使用真实现行目录，通过B03/B04可信存储写入一致公开／私有指纹、base等于unit、条件完整但无adjustment的草稿；原入口实际错误送审，断言Missing expected rejection。创建与送审共享`requireQuoteV3FinalPrice`后409、所有表／序列零变化；正常创建也409，显式最终选择等于目录base的正例可创建并送审。
- 既有私有成本数学异常夹具中，普通原生scope直接调用导出复核helper实际收到成本专属APIError，隐私断言失败；修复后helper及正式action都仅通用503、零写，原错误／成本类别不进入调用方。私有快照及trigger在finally恢复。
- 一个Minor延期：两次当前时钟解析恰跨到期／服务开始边界时可能400而非409，两条路径均拒绝且零写。没有在必修修复中顺带改变状态分类。

正例首次验后误用未带完整owned req的通用读取钩子，按设计503；已改为自有数据库只读核状态，不打开产品读取。一次受限`check`遇本机loopback EPERM，按既定原生权限重跑；一次新测试格式提示经Prettier修正，无豁免。上述准备／环境问题不计行为RED。

## 裁量及尚未完成

1. 冻结合同与当前引用有效性分开：不重读现行模板去改已冻结文本；原source时间仅为保存时来源。代价是模板变更不会自动重写旧草稿，员工改文案必须另存。
2. 已知成本是既有服务端快照，普通运营送审时内部核验而不重建带costVersionID的客户端创建请求；否则会误触普通创建成本权限。代价是私有材料必须封装，不能直接把内部state作为DTO。
3. 只用真实quote/line/case ID及本次operationKey做验证，不预留新ID或制造生产占位身份；公开冻结单价可为0或显式调整，不等于目录原价。代价是新建／另存与验证分别维护清晰边界。
4. case迁队先检查所有原引用团队，当前完整性／源异常统一安全503，已知不再适用409；原回执回放只做当前身份／case权限与证据核验。代价是已发生的合法送审不被事后正常退价追溯改写。
5. 本批复用同一计划／根工作区和手工B08简报；保留整份计划状态到B15。整体Task8保持进行中，不因B08a通过标记全部B08完成。代价是后续须读取子批交接，不把解析器不支持B标题误认成未实施。
6. B08b设计约束继续保留：批准必须原引用当前适用及四集合精确一致，退回允许合法子集且不要求来源仍适用；已退回合同另存新版本。原生经理权限、管理员显式自审例外／原因须在原回执回放前核实。代价是失去权限后须保留原unknown意图交有权者恢复，不能换键重试；当前并未实现这些批准／退回行为。

复核列出的三项不评判范围逐条裁量：B08b按已接受动作拆批保留，代价是B08整体未完成；旧send/stage/AI组合竞争、已发首次确认、客户Cookie、跨标签、HTTP/UI及完整事件读模型仍由B09–B15实现，代价是本批不建立那些客户／设备／出口保证；完整PG／回归／构建／精确源CI由执行者实际核实，真实环境／设备／自然人仍开放，代价是静态／Node纯函数核验不能代替真实验收，S01/S02不能核销。

B08b待实现：当前经理权限与管理员显式自审例外／原因、四集合精确批准及退回子集规则、quote-review-v3 HMAC私有证明、原原因及成本摘要完整绑定、批准前原引用再核、签名验证与原子proof/receipt。当前review仍503，不宣称这些已验收。只验证账号ID，不能把账号差异或管理员例外说成自然人独立已验。

B09–B15、B07旧确认完整读取的Minor、B06两项及重复主体读取Minor、S01独立HTTP实际DB身份不符断言／S02、真人／设备／真实经营事实及生产放行仍保留。B08a CLI身份反例不能核销S01。

## 环境与交接

无产品环境变量、依赖、迁移或schema变化；测试探针标记仅临时子进程。只用两个自有无宿主端口PG15／Node24容器；实际PGDATA`/app/.local/crm/pgdata`，Node同名规范路径及0600虚构pg-password，GITHUB_ACTIONS=false走现有本地客户端分支，PG15客户端只装入临时容器。保留真实role/name/path/owner校验，不改宿主55443、不接Docker socket、不复制.env/.git/.local、不触其他worktree。

最终本地四项串行回归均退出0后，实核自有PG非默认库0、Node仅sleep／检查进程，归档container-reports；正常停止并删除精确ID的Node`24d89e8b`及PG`607af264`和匿名卷，独立inspect确认均不存在。缓存依赖镜像`37572954a239`及其他环境保留，未新建环境镜像。

原始日志／报告仅本机忽略目录`.local/b08-runs/20261211/`，未上传或入Git。无部署、真实邮件或自动合并。用户合并本PR后，先核最新main CI，再从最新main开B08b独立分支；不得叠加PR或直接开始B09。
