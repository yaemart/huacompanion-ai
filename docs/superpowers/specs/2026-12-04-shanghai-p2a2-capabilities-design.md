# P2a2 服务能力记录与资格基础

2026-12-04东京。接续PR201，依据[P2a设计](2026-12-04-shanghai-p2a-design.md)及[原计划任务3](../plans/2026-12-04-shanghai-p2a.md)。用户已授权明确本批范围后内联实施；本文件落实既有模型的物理细节，不新增经营决定或放行。

本批只交付任务3的第一个可独立验收边界：隐藏能力集合、纯资格判断、增量迁移及隔离验收。能力命令的角色／原键／事务服务、价格成本版本集合及服务、员工界面和P2b报价接线仍须后批，不能宣称整个任务3或整个P2a2已完成。正常写入口与客户产品开关继续关闭，无部署／真实服务／用户库操作。

## 选择与存储

复用staff、providers、teams，不把华伴员工伪装成外部机构，也不将publicApproved作为接单资格。新增一张provider-capabilities，保留三类productKey及动作映射；按现有隐藏CRM集合模式禁用endpoints／GraphQL／普通CRUD／历史接口、后台隐藏且无导出或附件。服务端专用Symbol令牌仅供后续经过授权的命令和本轮虚构fixture写入；默认LocalAPI绕过access也不能无令牌写，删除始终拒绝。令牌不是员工权限或环境放行。

字段：team、subjectType(staff/provider)、staff或provider恰一项、owner（华伴主责员工）、productKey、actionCode、city(shanghai)、languages（现有七种语言代码的非空去重集合）、qualificationBasis（≤4000字的依据／受控引用，不上传证照）、checkedBy、checkedAt、validFrom、validUntil、reviewDueAt、reviewState(draft/verified/rejected)、accepting(open/paused)、backup（另一能力记录）、revision及系统时间。关系FK均RESTRICT；revision为1至安全整数上限的整数，引用ID限PG serial正整数。

允许草稿缺资格依据、核实人及时间；verified必须这些字段齐全，validFrom<validUntil、checkedAt<reviewDueAt。nullable值明确规范化为null；不猜实际人名／资质／可接时段，不自动核实，不写真实seed。没有客户或CRM业务关联，也不产生客户资料权限。可并存不同能力记录，选择时必须指定确切ID，不按标签或随意第一条记录接单；去重／命令回执留后续服务设计。

## 纯接口与门禁

`normalizeCapability(value: unknown): CapabilityDefinition`：字段白名单即上述业务字段（不含id／revision／系统时间）；规范化关系数字及日期，拒绝未知字段、错误动作搭配、空／重复／未知语言、错误主体关系和不完整verified。允许从可信Payload已填充关系提取ID，不携带其他属性。

`CapabilityCandidate={id,definition,subject,owner}`：subject为当前最小投影`{kind,id,team,active?,status?}`，owner为当前`{id,team,active}`。真实记录的查找及权限必须由后续服务在锁内完成；纯函数不作数据库／身份核验。

`CapabilityRequest={productKey,actionCode,city,language,startsAt,endsAt,now,requireBackup}`，时刻显式输入。`capabilityUsable(candidate,request,backupCandidate?): {eligible:boolean,reasons:string[]}`只返回固定原因码，不返回姓名、联系方式、依据或对象ID。错误形状返回invalid；其余首个失败原因依次qualification、subject、scope、window、backup。不是授权或资源确认接口。

- qualification：verified／open，资格信息齐全且checkedAt≤now。
- subject：主体种类／ID吻合；staff明确active=true，provider当前status为verified/contracted；owner明确active=true且ID吻合；主体／owner／能力同team。
- scope：动作与产品匹配、上海、语言匹配。
- window：now≤startsAt<endsAt，validFrom≤startsAt，endsAt严格早于validUntil和reviewDueAt。到期和复核到期边界拒绝。只用于承接未来动作，不用来重新判断已履约历史。
- backup：若requireBackup=true，必须提供与backup引用ID一致、非自身记录及执行主体（种类＋staff/provider ID）、在同team且对同一请求前四项也合格的备选；不同执行主体可共用同一华伴负责人。只核一层实际替补，不递归追替补的替补。没有替补时不假定可用；供应商接受仍不等于资源确认。同机构多成员的独立容量需后续细分资源模型，不能复制同一provider记录当替补。

语言数组每个位置都必须有合法代码，稀疏空槽也拒绝；请求productKey／actionCode／city／language必须是非空字符串，再进行范围匹配。错误输入不因缺字段／空槽而放行。

将P2a1的时间规范化命名导出为`catalogInstant`供同域复用；保持已有亚毫秒无损规则。统一只支持规范化后UTC年份0001–9999，越界拒绝，不输出本库无法重读或PG不接受的年份。旧quoteTime与旧报价格式不改、不迁移历史日期；这是存储往返所需收口，不放宽任何开关。

## 数据与迁移

迁移`20261204_120000_provider_capabilities`只建表、三个枚举、语言校验函数、FK／CHECK及索引，不改旧行或公开内容。SQL约束涵盖主体恰一、动作配对、语言、日期有限及区间、verified完整性、自身替补与revision；不伪称SQL能判实时权限或机构资质真实性。空表可down，非空拒绝破坏性down；失效／离职保留历史并由资格判断阻止新选择。

复用已核归属的CRM runner，仅新建随机虚构PG15库；新增provider-capabilities模式并纳入既有modules CI。验证空库全部迁移、前版结构／有旧记录的模拟升级、重复运行迁移器、空表up/down/up、非空down保护、旧表逐字段指纹与旧报价解释；不执行真实备份恢复。

所有角色的普通LocalAPI列表／count／读写和关系读取拒绝；真实HTTP关闭入口验证并入既有guarded Next HTTP测试，无新增产品路由或开关。测试只是虚构能力证据，不是实际资格、人员或经营验收。

## 验收与停止

TDD覆盖staff/provider、公开许可独立、暂停／失权／复核过期、未来／边界时间、跨team／错动作／错语言、替补缺失／自身／过期、无令牌／伪令牌、字段与历史／count、SQL绕过约束、迁移指纹及旧报价兼容。Node24.22.1，业务src/scripts增删≤400，源码最长200／Prettier100；不得移动源码或改runner检查规避。

出现访问旁路、普通写可用、缺字段仍qualified、材料／联系方式投影、旧行改变、未知连接或迁移恢复风险则停止新能力路径。关闭方式是继续禁用普通入口，保留记录及原有业务；不删除能力历史或覆盖用户库。经营B项和后续角色／幂等／锁序／报价／交付／资金门禁仍保留。
