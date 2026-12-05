# P2a任务4B：价格／成本维护读取

2026-12-05东京。用户已授权核实后明确下一批并内联，本文细化[总计划任务4](../plans/2026-12-04-shanghai-p2a.md)，接续[PR205交接](../../handoffs/shanghai-version-commands.md)，不重新询问已授权的执行方式。

## 范围与取舍

本批只实现catalogVersionRead内部维护读取：管理员显式指定team、本team主管分别分页读取price/cost的所有技术状态。返回维护DTO，不是公开价格或可接单选项。operations/editor/reviewer/customer/provider/partner/匿名均不获得此入口。批准／退役、经营证据、可售资格／区间、运营effective选项、UI／HTTP和P2b后续；approve/retire继续503，普通隐藏集合API继续501。

比较先做批准与先补安全读取：批准尚缺经营证据模型且不宜在400行内混入资格／区间／读取，先补维护读取可供后续员工维护使用。与一次输出price/cost联合列表相比，选强制kind独立分页和白名单，避免价格通道带出成本及总数。以上是本批默认实现选择，不冒充新增经营确认。

## 输入及DTO

parseVersionRead(input:unknown)只接精确字段expectedActorID、teamID、kind、可选page/limit。kind仅price/cost；前两项是1–2147483647原生整数；page默认1、范围1–100000；limit默认20、范围1–50。显式undefined、数字字符串、数组、非普通对象、符号或未知键全部400。没有id定位、q、where、sort、select、depth或联合查询透传；不改旧接口。

projectCatalogVersion(kind,row)复用normalizeVersionRecord(kind,row,"read")验证规范正文和逐项根投影/元数据，再明确构造id、kind、teamID、creatorID（保留旧owner历史值不倒推身份）、version、revision、state、reviewerID、reviewedAt、reviewReason、retireReason、definition。definition深复制规范结构；price不含成本、scenario、能力关系或成本摘要；cost只有其自身结构。无完整staff/provider对象、联系信息、事件、原键、输入/结果签名、审计正文、附件或可售bool。维护人有权看本team成本，不把该DTO用于公开发布或运营选项。

## 当前权限及可见范围

catalogVersionRead(p:Payload,user:CrmActor,input:unknown)通过currentNativeActor薄包装复用currentActor，只接受authenticateCrm登记的原生对象；副本、反序列化或未绑定员工对象401，不从网络JSON拼接身份。本批不改其他既有命令的currentActor契约。固定READ COMMITTED且SET TRANSACTION READ ONLY，按271→281→272取得现有锁的shared事务锁，随后原生身份及当前角色重核。管理员跨team必须显式范围；主管只能自己当前team；expectedActorID绑定当前账号，换账号403、原生失效401、跨team404，已认证但当前权限不足403；既有员工权限字段变更会清空会话，旧JWT在等锁后应401，恢复后须重新登录。

数据库where先限version.team；cost再限实际staff/provider/capability外键：空关系或该关系当前team等于请求team。数量和分页均在该where中完成，不能拿全表后删行。候选暂停/未核实不影响维护读取，不推定接单资格。遗留无类型subjectID只保留未解决数值，不按它猜人员或供应商；实际外键仍需在范围内。owner/reviewer仅历史数字ID，不作授权、不populate其人事资料。因实际关系迁出而隐藏的历史仍保留，后续完整历史须独立脱敏契约，不强行扩大本次读取。

只从请求kind集合选择明确根字段，depth0、稳定id升序；没有查询另一kind或通用审计的分支。selected行任何规范性/根投影错误则整页503，不返回半页或泄露坏JSON。返回{docs,totalDocs,page,hasNextPage}，真实总数包含当前可维护范围中的所有技术状态。

## 一致性及关闭

共享锁覆盖现有正式版本/能力命令和人员/供应商/会话变更的锁序，多个读取可并行。受支持写路径先拿相同exclusive锁，读取期间不会发生count/正文分裂；原生锁等待后重查身份，不采用等锁前的repeatable-read权限快照。可信Symbol/SQL仅用于受控夹具与故障注入，不作为产品写入口。

对依赖返回的page/limit、非负安全totalDocs、hasNextPage、预期数量、真实稠密数组、逐索引行、稳定唯一正整数id及team做校验；适配器截断/错页/越范围/错误一律503，不扫描全库拼页或伪造count。部署配置须容纳请求的至多50条；故障调用方可降低limit或由维护人员修配置。所有依赖错误隐藏原文；READ ONLY拒绝意外写入，成功和拒绝均用全表指纹证明无写。

不增加schema、迁移、依赖、业务env、路由、页面、导出或下载；不改原键写入服务、原回执、报价1/2、客户门户或产品门禁。测试只经runner新建随机虚构PG15；不部署、不调用真实业务服务、不操作用户库、不自动合并。

## 验收与后续

纯TDD覆盖严格输入/深白名单/规范投影和不共享正文；真实PG覆盖101/51分页、空页/超尾页、price/cost独立、外队和实际引用迁出隐藏且总数一致、未完整旧稿、管理员跨team/创建人不授权、额外角色撤权、原生logout与角色/引用变更两锁序、并发读写一致性、依赖截断/坏正文/错误闭门及只读25006。旧四动作和原键专项重跑，完整check/CRM后顺序modules；一次fresh整批复核，重要问题单轮RED→GREEN且全套绿色，轻微留档，无第二次复核。

本批不是整个任务4或营业验收。后续仍需正式批准/退役、经营证据、能力/有效区间及运营安全选择，再任务5 UI/受控HTTP和P2b报价冻结。
