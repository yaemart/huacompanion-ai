# 能力维护授权、事务及原键回执

2026-12-04东京。接续已合并PR202；[总设计](2026-12-04-shanghai-p2a-design.md)第4–7节、[总计划任务3](../plans/2026-12-04-shanghai-p2a.md)、[上一批交接](../../handoffs/shanghai-p2a2-capabilities.md)。用户已明确授权核对范围后按计划内联，本文件细化该服务端边界，不新增经营批准或询问执行方式。

## 范围与选择

交付内部`providerCapabilityCommand`、严格纯解析、独立隐藏回执、增量迁移及隔离验收；没有普通HTTP写入口、UI、价格／成本版本、客户资料或资源确认。不改变现有产品开关、家政／provider状态、报价协议或实际经营值；普通REST／GraphQL继续关闭。不部署、不调用真实业务服务、不操作用户库，测试只用既有runner证明归属的新随机PG15库。

选择复用现有staff／team授权、provider范围、`currentActor`原生身份复查、`normalizeCapability`及现有审计。新增小型`capability-operations`保存能力专属回执，不挤入CRM或客户回执，也不提前建设价格成本的通用事件引擎。仅复用audit-events会缺少专属唯一键／强绑定／不可变保护；提前建通用版本系统超出本批。角色和字段权限沿总设计，不旁建权限体系。

## 命令接口与状态

`parseCapabilityCommand(input: unknown): CapabilityCommand`；`providerCapabilityCommand(p: Payload, user: CrmActor, input: unknown): Promise<CapabilityReceipt>`。回执只有`{operationKey,id,revision,replayed}`，不含依据、人员、联系方式或审核详情。

输入必含`action/operationKey/expectedActorID/teamID/expectedRevision/reason`；action是`create/revise/verify/reject/pause`；create没有id且expectedRevision=0，其他带id及正安全整数expectedRevision。operationKey为规范化小写UUID；ID是PG serial正整数，reason去首尾空白后非空且≤2000字。外层只收这些字段及对应动作的`draft`；JSON正文上限32KiB。拒绝未知键／非普通对象／非法关系对象。

create、revise必须带完整可编辑draft：subjectType、staff/provider恰一、owner、productKey/actionCode、city、languages、qualificationBasis、validFrom/validUntil/reviewDueAt、backup。每个可编辑字段都必须自有且非undefined；可空项必须明确null，缺字段不能静默清空原值。关系只收数字或明确null，不收填充对象。team由teamID注入；checkedBy/checkedAt/reviewState/accepting均服务端派生，不能客户端指定。复用旧规范化日期、语言和动作规则；规范化后固定字段顺序构造原键摘要，键顺序／时区等价输入不生成新意图。

- create→draft/paused，revision1；不自动核实。
- revise可修订原记录，重置draft/paused及checkedBy/checkedAt，revision+1；team／主体／productKey／actionCode／city不可改绑，需新建记录。修改已核实记录立即退出可用状态，完整原值保留审计。
- verify仅从draft，服务端checkedBy=当前员工、checkedAt=当前UTC，再经normalize验证完整verified；owner及staff主体须明确active，provider须当前verified/contracted；validUntil和reviewDueAt必须未来。执行员工不能核实自己的能力（保守技术默认，不扩大自核权限）；不等于独立专业资质保证或预约成功。
- reject仅从draft→rejected/paused；pause仅从open→paused，保留既有核实历史。新键的重复状态动作409，原键仍回放成功回执。

## 权限、范围、锁及恢复

只允许当前管理员或主管；operations／editor／reviewer及客户／机构／伙伴／匿名均不能维护，additionalRoles沿现有规则且必须当前有效。锁序`726271→726281→726272`，使用READ COMMITTED；不得进入旧281事务后再逆序取271。前两锁与provider修改／审核同序，272保护原生会话及staff权限变化。锁内业务读取和写入传同一transactionID，原生再认证也共享该连接；成功提交后以独立连接读取本次回执作为持久化证据。写后结果均depth0，不能隐式展开完整员工／服务商。

先锁、当前身份重核及expectedActorID匹配、team范围，再查回执／目标。管理员必须显式teamID；主管只能当前team。目标、主体、负责人及所引替补必须同team且当前存在；读取staff只投影id/active/team，provider只投影id/team/status。跨team／不存在统一404。记录暂停／资源停用后仍可在当前范围读取原回执，不把今日状态变化改写成旧意图；已撤角色／换team／原生退出／主体改team则不能回放。未来HTTP只能经现有authenticateCrm取得身份，不能把客户端JSON当user。

替补仅核一层当前范围及执行主体去重，可共用负责人；实际动作／语言／时段可用性仍由既有capabilityUsable在新选择时判断，不在本命令里承诺容量或锁内联网。停用的主体／负责人仍可暂停／驳回及读当前范围历史，不能重新核实；所有新建／修订的关联都重核存在及team。

同一actor＋operationKey唯一。expectedActorID绑定原意图，换身份原正文403；不得以新身份冒充旧回执。回执包含actor/team/capability/action、输入HMAC、密钥epoch、结果及结果HMAC。先重核当前范围，后核原正文与回执；同键异正文409，坏回执503，原键重复不写库。回放不要求目标仍是原revision，必须返回原结果版本，不覆盖新记录；secret变化拒绝重用，不默认猜失败或清键。

能力写入、完整before/after审计、回执同事务提交；任何一步失败全部回滚。安装版适配器会吞掉COMMIT错误，因此提交返回后必须不带旧transactionID，按本次新回执ID独立读回并核对输入／结果签名，才报告成功；真实延迟约束失败必须503且全表不变。提交成功但读回不可用也503，属于结果未知，仍保留原正文原键恢复，不能把503一律解释成未写入。事务提交后响应丢失，重启进程仍用原正文原键恢复，不改expectedRevision、不重复核实。每个明确新意图递增revision且检测并发冲突；暂停与核实竞争须有单一串行结果。

## 存储、迁移及交付

新增隐藏capability-operations：key唯一、actor/team/capability均RESTRICT关系、operationKey/action、inputDigest/epoch、result/resultDigest与系统时间。REST、GraphQL、CRUD、历史及admin入口关闭；沿用现有capabilityWriteToken只准创建，更新删除拒绝；SQL更新／删除／TRUNCATE也拒绝，非空down拒绝。迁移`20261204_150000_capability_operations`只新增该表／索引／不可变触发器，不改旧行。默认无真实seed。

测试覆盖纯白名单／原意图、角色／跨team／字段／附件／默认LocalAPI旁路拒绝、创建修订核实拒绝暂停、同键并发／异正文／换账号、审计与回执故障回滚、真实272／281／271屏障撤权／停用／改挂、原生logout、重启后旧键恢复及旧表／报价／历史兼容。普通HTTP继续用既有真实拒绝用例，不新增真实HTTP成功豁免。前批原因码、SQL空白规则等轻微延期不顺带修改旧迁移；补充正向非零毫秒DB往返作为本批命令规范化验收。

Node24.22.1、无新增依赖／业务env、src/scripts增删≤400、源码行长≤200、Prettier100；生成类型单列。若超预算，先收缩完整可验收边界，不压缩源码或删测试。完整check、顺序CRM/modules，一次fresh整批复核及单轮重要RED→GREEN；中文独立交接、小结、尽早草稿PR、最终fetch／远端一致及最终SHA两套CI。公共索引未指定整合者，不改其历史或抢写顶部。保留旧分支、其他任务、上传／备份；不自动合并。
