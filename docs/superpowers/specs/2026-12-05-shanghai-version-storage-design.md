# 价格与预计成本版本隐藏存储设计

2026-12-05东京。用户授权在核实PR203及计划后明确下一批并内联实施；本文件细化已确认P2a总设计任务3，不新增经营决定或放行。参见[总设计](2026-12-04-shanghai-p2a-design.md)、[总计划](../plans/2026-12-04-shanghai-p2a.md)、[前批交接](../../handoffs/shanghai-capability-commands.md)。

## 范围与选择

本批只交catalog-price-versions和catalog-cost-versions两独立隐藏集合、严格存储映射、历史约束、迁移与隔离验收。复用validateVersionDraft及状态函数，不改旧纯命令、旧报价、能力维护或产品开关。价格不持有成本关系、ID或摘要；成本引用范围摘要及具体能力。没有业务维护命令、原键事件、授权读取投影、HTTP成功入口、员工UI、公开价格或正式经营值；这些按总计划任务4、5及P2b后续顺序批完成。

比较逐字段重复保存整套纯模型与规范化JSON＋索引投影：选后者，复用既有严校验，防存储字段逐渐偏离纯契约；代价是复杂JSON的SQL查询不开放，后续查询只能使用独立白名单投影。两类物理表分开，不以kind字段共表，避免关系展开暴露成本。此为实现选择，不冒充经营批准。

## 精确存储契约

新增纯函数normalizeVersionRecord(kind,row,original?)。definition必须是validateVersionDraft的规范化完整输出（包含派生kind和摘要／scenarioKey，所有可空字段明确null）；重建纯结果并深比较，拒绝缺键、多键、伪造派生字段、非规范时间、关系对象、undefined及成本混入售价。draft允许未知；review/effective/retired须完整。不修改既有宽松草稿纯输入行为，存储边界更严格。

公共元数据：owner（创建维护人）、version（业务版本正整数）、revision（乐观并发正整数）、state、reviewedBy/reviewedAt/reviewReason、retireReason。ID为PG正整数；version/revision为安全整数。新建只能draft、revision1，无审核字段；后续每次revision恰加1。owner、version、team／产品／动作／币种／单位不改绑。draft修改正文仅能仍为draft；submit/reject/approve/retire沿nextVersionState，不得顺便改正文。review后正文只读，retired终态。

effective及retired需要非owner审核人、规范UTC审核时间与非空≤2000字理由；retired另需非空退役理由。退役不改原审核字段。draft/review审核字段均明确null。这里只验证结构，不把记录字段或测试fixture当实际经营批准；当前没有业务调用者可写入。后续服务必须锁内当前认证、角色／团队核验、正式经营批准、理由／审计／回执同事务和COMMIT后证据。

服务端派生并保存索引投影：team、productKey/actionCode、currency/unit、validFrom/validUntil、scopeRevision。成本另有scenarioKey、staff/provider（按主体恰一或未知）、capability。全部由definition映射，原始输入中显式提供投影须同时给完整definition且一致，裸投影修改拒绝；只提交definition时忽略框架回填的旧投影并重建新值。数字ID及version/revision在框架类型转换前校验，数字字符串不接受；价格集合不注册任何成本字段。关系仅用于完整性，不能代表当前资质或客户资料授权。外键team/owner/reviewedBy、成本staff/provider/capability均RESTRICT；团队与实际能力匹配在后续命令锁内重核，本批不实现接单选择。

version按价格键（team＋product/action＋币种＋单位）唯一；成本加scenarioKey，PG15 NULLS NOT DISTINCT避免未知scenario重复同版本。草稿scenario补全可能与既有版本冲突，拒绝并由后续命令显式创建合适版本，不自动重排。effective时间重叠／业务版本分配由后续锁内服务负责，本批不声称审批并发契约已完成。

## 集合及SQL保护

两个集合admin hidden、REST/endpoints false、GraphQL false、CRUD/readVersions全拒绝。普通LocalAPI即使默认overrideAccess也不能写；仅本模块Symbol允许内部持久化，业务代码不调用，仅runner fixture使用。beforeValidate重建规范存储，beforeDelete拒绝；无导出、附件、历史或公开选项。

新迁移20261205_090000_catalog_versions：只新增两表、索引、FK及保护函数／触发器。SQL验证版本元数据整数、时间／区间、派生投影一致、JSON基础结构及kind、状态与审核元数据；UPDATE校验主键ID及业务身份、revision、状态边、只读正文与审核历史。审核／退役理由的SQL非空白规则与JS trim空白集合一致，拒绝制表符、换行、NBSP及BOM等纯空白。SQL删除／TRUNCATE拒绝。复杂JSON的语义仍由纯校验边界执行，未来读取服务须再次验证后逐字段投影，不能把任意SQL写入当可信对象。owner及审核人当前权限／团队、成本资格、区间重叠不是本批数据库声明。

上述手写触发器／函数和NULLS NOT DISTINCT只由已注册迁移安装；schema-push-only库不会具备全部保证，不得用于验收／放行。非空表down拒绝，不能清记录猜失败；空表可逆仅在虚构库测试。注册后旧能力空表down测试先卸本次空版本表，再沿原顺序回退能力及回执，再恢复依赖，旧迁移文件不改。保留旧行、原键、contentKey／URL、报价lineFormat1/2解释及已确认历史。

## 验收与停止

纯TDD覆盖规范化存储、未知与0、价格／成本隔离、派生值篡改、遗漏字段、毫秒／时区、版本与状态／审核只读。真实PG覆盖普通LocalAPI与HTTP关闭、错误字段／关系、唯一性／FK、SQL非法投影、状态／历史保护、并发相同版本只一条、完整失败指纹。空库迁移、有PR203能力／原回执行的模拟升级、重复迁移、非空down与旧报价1/2均在runner随机虚构库验。

Node24.22.1，无依赖／业务env变更；业务src/scripts增删≤400、Prettier100、行长≤200，生成类型单列，不搬源码／压缩格式／改检查规避。完整check、顺序CRM/modules，一次fresh整批复核及单轮重要RED→GREEN；独立中文交接／小结，尽早草稿PR，最终fetch与精确SHA两套CI。不抢写无指定整合者的公共索引。

产品开关继续关闭，不部署、不调用真实业务服务、不操作用户库、不自动合并。超预算或出现历史变化、成本泄露、未知连接、隐式放行则先修正／收缩安全边界，不扩展为完整维护服务。经营主体、责任／退款／材料及自审例外仍按经营待确认表，不填假批准。
