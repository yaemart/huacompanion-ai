# P2a任务4A：版本草稿维护授权、事务与原键回执

2026-12-05东京。用户明确授权核对最新main后按计划内联；本文件细化[总计划任务4](../plans/2026-12-04-shanghai-p2a.md)在400行预算内的第一闭环，复用[PR204存储交接](../../handoffs/shanghai-version-storage.md)。

## 范围及选择

实现catalogVersionCommand的create-draft/revise-draft/submit/reject；price与cost均支持当前管理员／本team主管、不可改绑、服务器分配版本、原子审计、签名原回执及提交后持久化读回。approve/retire解析后仍503且零写入；正式批准证据、当前可售资格／有效区间冲突、安全分页读取留任务4后续批，员工UI／HTTP入口留任务5，报价冻结留P2b。不把本批称完整任务4或可营业。

比较一批全部命令／读取与按可验证状态边拆分：前者需混入经营批准模型及资格／区间／字段读取，超既有400行边界；选先完整草稿事务和恢复内核。代价是批准及可用价格仍后续交付，但无半开放审批或通用新门禁。复用currentActor、既有锁序、纯状态／校验／PR204存储；不改旧接口和能力维护。

## 意图、授权与状态

新增parseCatalogIntent(input)接受精确三字段{expectedActorID,teamID,command}，command沿parseVersionCommand，不改旧纯解析器。ID为PG正整数，target也限PG范围；draft.teamID必须等于外层teamID。原正文JSON最多256KiB；每次写reason非空≤2000。create/revise的原始draft必须具有全部可编辑键及递归嵌套键，可空项明确null，拒绝undefined／缺字段／多余字段／关系对象／服务端字段；日期、语言／费用规范化沿纯内核。cost主体类型与主体ID必须同时提供或同时null，capability非null时必须有明确主体，不推断身份。

内部可信服务只接现有staff对象；未来HTTP必须先authenticateCrm并保持原对象，不能用JSON伪造user。按726271→726281→726272锁，READ COMMITTED，同一req透传原生再认证／当前角色／team／引用、版本、审计和回执。当前管理员跨team也必须显式team；主管只能当前team；operations/editor/reviewer/customer/provider/partner及匿名不维护。客户端expectedActorID绑定当前账号，切账号原正文403，原生失效401，角色失权403，已知／未知跨team统一404。

create owner=当前actor，revision1；owner在新维护中记不可变创建人，旧记录保留原历史归属、不反推真实创建身份，不参与当前授权或服务责任分派，团队维护以当前actor与version.team为准，管理员跨team创建后该team主管仍可维护，创建人失权不能再原键操作。业务version取同kind／team／product/action/currency/unit全部场景最大+1；成本不再按可变scenarioKey独立计数，包含历史／退役版本，不重用号码；已有各场景重号不自动改写。revise只draft，版本身份和owner不改绑；成本场景补全撞已有相同version则409，不静默改号。submit只完整draft→review；reject只review→draft且不能由owner自审，理由写审计。期望revision必须精确且安全；其他状态边409。审批字段不由客户传入，本批不生成effective或retired。

## 引用与隐私

每次先重核当前actor和版本team、成本已明确类型的staff/provider及capability存在；owner是历史创建人，不作当前权限来源。遗留草稿无类型的subjectID不是主体关系，不推断供应商；旧关系只核明确类型及实际外键范围，修订后的完整意图再严格匹配语义，允许修复不完整稿。只读最小人员／供应商字段和能力的team／主体／产品／动作。成本引用的具体主体、动作与能力必须匹配；不因机构名、标签或公开展示许可获得能力或客户权限。新建／修订／提交时，非null成本scopeRevision须匹配当前team同动作／币种／单位的非退役价格规范范围，重建该价格摘要；退回及历史回放不要求旧价格仍有新单资格。

草稿与review只是内部准备，可记录待核实／暂停的真实同team候选，不授预约、接单或正式可售资格。正式批准必须在后续批核经营证据与当前人员／供应商状态、具体能力／时段及区间冲突；本批approve拒绝。回放不因候选暂停替换原意图；明确主体／能力改team或actor失权则404／403，不泄正文。历史回放除当前记录范围，还核原请求draft中的明确引用；仅target的原请求按当前目标范围核验，不从审计反推出新意图。旧cost范围不因相关价格稿修订而自动重写，之后新写须显式修正引用。

已有normalizeVersionRecord增加显式read模式，只校验已存结构、不套创建／变更状态边；仍验证完整definition和元数据。服务在授权范围后使用并逐字段比对存储投影，坏JSON／派生值503。此模式不授权也不改集合写钩子的原状态校验。成本只进管理员可读的既有audit-events，不增加普通角色审计读取；回执只有{operationKey,kind,id,revision,state,replayed}，无金额、成本、来源正文或文件。

## 原子事件及恢复

新增隐藏catalog-version-events，actor+operationKey唯一（price/cost共用，跨kind同键异意图409）。字段key、actor/team、kind/action、operationKey、price/cost恰一个RESTRICT关系、inputDigest/epoch/resultDigest及六字段result；无成本正文。能力回执不混用，完整before/after复用audit-events，reason留审计。所有维护＋审计＋事件同事务；提交前写入/审计/事件失败整体回滚，提交后独立证据不可读属于结果未知，不能声称已回滚。

原键先当前认证／范围／引用，再验输入HMAC和epoch；异正文／密钥epoch409，坏结果／错关系／错状态／不符expectedRevision+1的回执503；原结果严格白名单、HMAC数组固定顺序。后续修订也返回原revision/state，原键不重新执行。新建未知提交保原正文原键，不猜未写入。安装版适配器会吞COMMIT错误，故事务外独立读本次新回执ID，并逐字段核完整预期事件（六字段结果正文、全部身份／team／目标关系、动作／原键／摘要／epoch），不只相信摘要列；写入参数深复制，避免框架改变本地比对基准；核对后才成功。读回不可用是503结果未知，后续仍原键恢复。事务初始化异常统一503，旧能力服务的延期项不顺带修改。

## 存储、迁移与验收

catalog-version-events所有普通CRUD／历史／REST／GraphQL及admin关闭；只有已有versionStorageToken内部追加，更新删除拒绝。新迁移20261205_110000_catalog_version_events追加表／唯一／四FK／结果基础约束／UPDATE DELETE TRUNCATE不可变触发器；非空down拒绝。空依赖回退测试先卸空事件表，再旧版本／能力原顺序，再恢复事件表，旧迁移文件不改。实际schema保证仅限注册迁移、schema push关闭的PG15，不把自动建表库当验收。

TDD覆盖严格意图／角色／跨team／切账号／撤权；四动作及当前成本引用／scope，版本分配并发、未知scenario及场景冲突；审计／事件／真实COMMIT延迟故障零残留；原键同并发／异正文／跨kind、后续修订／跨进程丢响应恢复；当前引用改team、原生logout／角色锁竞争；事件SQL／LocalAPI／HTTP关闭、旧quote1/2／PR203及PR204旧行、空表up/down及非空拒绝／重复migrate。新业务写成功只在runner随机虚构库内部命令验，无HTTP放行或模拟成功豁免。

Node24.22.1，无依赖／业务env变化，src/scripts增删≤400，类型单列，Prettier100、行长≤200，不压缩／搬源码／删检查。完整check、顺序CRM/modules，一次fresh整批复核及单轮重要修正；中文小结／独立交接、尽早草稿PR、精确最终SHA两套CI，不抢写无指定整合者的公共索引。产品开关关闭，不部署、不调用真实业务服务、不操作用户库、不自动合并；未定经营值不补造。

## 独立复核修正

一次fresh复核0严重/5重要/0轻微，五项反例均实际RED→GREEN：跨团队管理员与创建人失权；PR204有/无同号供应商的未完整稿修复；NULL场景补全后的业务号不重用；原主体调队后旧正文拒绝；真实SQL损坏结果/目标/epoch首次503及独立读回丢失的原键恢复。成本场景唯一约束仍保留，旧版本1场景补全冲突用PR204原生夹具验，不强迫新单调分配再生成旧式重号。正式批准、资格/区间和UI/分页读取仍后续，不借复核扩展放行。
