# P2a 三类服务、能力及价格成本版本设计

2026-12-04东京；**待评审设计**。本批只交文档，不改业务代码、数据库、依赖或运行配置；不部署、不调用真实邮件／支付／服务商、不操作用户库。普通启动、受限站和生产的产品授权／转换保持关闭，既有专用runner随机虚构库例外不扩权。

依据：[总体方案](2026-12-01-shanghai-first-orders-design.md)、[总计划](../plans/2026-12-01-shanghai-first-orders.md)、[当前阶段映射](../../planning/shanghai-first-orders/13-implementation-position.md)。具体经营值仍以[经营手册](../../planning/shanghai-first-orders/12-operating-manual-working.md)登记，本文只定义结构与默认实现选择。

## 1. 意图、范围和选择

目标是把已确认的上海三类协助服务变成可核对动作、能力及预计成本版本，为P2b报价和P3经营账提供依据。先支持员工维护及内部虚构演练；不建开放市场、服务商门户、付费墙、资金账或自动派单，不将“字段存在”说成可接真实单。

已比较两条可行路径：

1. 在现有content-published快照中放售价和成本审批：改动少，但公开发布／翻译与私有成本、商业审批捆绑，不宜复用为可售资格。
2. **复用服务目录身份，独立能力与价格／成本版本（建议采用）**：增加受保护的结构化记录，保留发布体系和旧URL；需要增量迁移与投影测试，但能分别控制公开展示、接单、成本和客户资料。

不另建“商品／订单／账号平台”。这是本批实现建议，用户尚未批准新业务代码。价格快照、六方责任及报价指纹接线明确由P2b一次完成，不能提前把半接线格式用于正式报价。总计划的冻结要求保留，只调整实际落点。

## 2. 已核实的复用点与缺口

| 代码／记录                                                      | 当前能做                                                                                  | 本设计处理                                                                             |
| --------------------------------------------------------------- | ----------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| src/lib/catalog.ts、content-model.ts、server/content/service.ts | service-project／provider-profile、多语言发布快照、材料／动作文案、展示价quote/fixed/from | 复用产品contentKey与发布修订；公开内容不是接单资格，现有展示价不是审批版本             |
| src/lib/routes.ts                                               | arrival、transport、interpretation等稳定分类URL                                           | 不新增首发路由；arrival映射落地，transport映射驾驶协助与租车，interpretation仅辅助标签 |
| src/cms/collections.ts Providers、server/provider-review.ts     | 分团队／负责人范围、合作审核、publicApproved、自由文本能力和资质；家政另有专项核验        | 不反推为三类服务的具体合格动作；新增逐动作能力，保留家政和既有审批                     |
| src/cms/business/quote-templates.ts、lib/quote-templates.ts     | 每类一份包含／排除／条款，只补空文案，不保存价格版本                                      | 保留模板；不把模板enabled当价格审批或责任确认                                          |
| server/business/quote-lines.ts、cms/business/collections.ts     | lineFormat2、固定lineId、服务／签约／收款方、独立成本集合                                 | 不改旧协议；managed/referral仍按旧收款逻辑兼容，六方责任在P2b另设格式                  |
| server/business/quote-review.ts、service.ts                     | 报价版本、指纹、审核、幂等事件；主管可在业务范围内看成本                                  | 复用授权、事务、审计；不得因目录管理额外暴露全体客户成本                               |
| server/customer/access-release.ts及D4c                          | 默认关闭，只允许严格校验的本轮随机虚构库指定写入                                          | 原门禁不改；不复用它为所有P2a写入的万能许可                                            |

当前没有结构化PriceVersion／CostVersion、按动作有效期接单门禁；没有P2c分项交付或P3实际资金／工时账。本结论来自集合、服务、校验和迁移入口检查，不只搜索字段名。已核实历史测试与当前CI状态在本批交接分别记录，未读取或验证真实站数据库。

## 3. 服务卡与兼容分类

三个稳定productKey为建议技术标识：`sh-arrival-assistance`、`sh-driving-assistance`、`sh-car-rental-coordination`。以同一productKey关联中英文contentKey；产品身份不取可变标题或URL。技术映射可以先有而published内容保持不变，不能自动创建或发布真实产品。

| 产品／目标客户                                   | 动作与交付证据（草案）                                                            | 排除与结果边界                                                                 | 所需经营确认                                                                 |
| ------------------------------------------------ | --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ | ---------------------------------------------------------------------------- |
| 落地协助／首次来沪访客、居民、家庭               | 行前清单核对→到达安排沟通→约定通信／支付使用指导→生活协调；留核对及沟通、陪同记录 | 不保管账户、密码、验证码或资金；不开第三方结果保证；家庭成员各自资料不默认互见 | 各动作负责人／替补、地点／时间、容量、材料、六方责任、价格、取消规则         |
| 驾驶资格办理协助／有具体驾驶需求者               | 流程初筛→材料核对→有资格者提供翻译→预约→陪同沟通；留逐步核对单和预约／陪同记录    | 不判断或保证最终资格，不代考试；机构审批、考试及制证结果另记                   | 适用具体流程、官方依据及复核日期、翻译／专业动作资质、工时、第三方收费和责任 |
| 租车协调／符合租赁方条件的访客、居民、企业联系人 | 需求→出租方联系→条款说明→取还车沟通；留出租方、具体车型安排及沟通证据             | 协调不等于出租／驾驶／承保，不代管押金或凭据；不保证可租、车辆或押金退还结果   | 出租方与租赁条件核验、保险／押金责任说明、替补、供应价和客户直付／代收分界   |

动作代码固定为`arrival-checklist/arrival-coordination/life-orientation`、`driving-screening/driving-materials/driving-translation/driving-booking/driving-accompaniment`、`rental-needs/rental-terms/rental-handover`；新增动作必须修订产品版本，不靠自由标签获得资格。动作顺序是模板，不声明所有客户都必须购买全部动作。

每个动作附：包含／排除、客户配合、最小材料名称及现场核对替代、区域／语言、预约提前量、服务时段、预计售前／准备／交通等待／现场／售后分钟、交通费／第三方费、完成证据、负责人／替补和异常处理版本。实际数值及人员均未批准，不预填假数据，不把空成本算0。

三种交付方式逐动作选择`direct/supplier/professional-coordination`。同时填写执行、承接、签约、收款、售后及华伴承诺；专业机构项与华伴协调项可以拆开。同一方兼任仍逐格确认。P2a保存能力资料和责任模板引用，P2b才冻结对客责任；不由mode、付款渠道或publicApproved推导责任。

**首期定价粒度的默认设计：一个版本对应一个可购买动作及计价单位。** 不把整张服务卡的所有动作视为必买套餐。P2b套餐由多个动作行组成，优惠只走有原因覆盖及重审，不新增组合定价引擎。价格键为team＋productKey＋actionCode＋currency＋unit；成本还区分scenarioKey，允许同一动作有直交、不同供应商的不同预计成本，不从供应商成本自动反推售价。scopeSnapshot保存该动作的包含／排除、材料规则引用、服务时段／超额规则和交付证据，scopeRevision为其规范化摘要；版本可单独还原范围，不指向会被覆盖的最新文案。

材料只描述“何种材料／是否必要”，本批不建立上传或下载通道；敏感原件首期仅现场核对是**待批准建议**。资质依据先存非敏感受控记录编号／官方公开来源和核实结论，不把证照扫描件放公开media。

## 4. 建议数据边界

以下是拟实施的注册映射、物理集合与接口，不是已建表。所有内部集合默认禁用通用REST CRUD／历史读取，业务服务经现有staff能力及范围检查后投影。无公开GraphQL、无批量导出或附件通道。

| 集合                   | 主要字段及不变式                                                                                                                                                                                                                                                                                                   |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 产品注册映射           | 复用代码内serviceProductMap与已有内容contentKey，不新增catalog-products集合；productKey稳定，city=shanghai、legacyCategories／actionCodes固定，实际locale→contentKey关联后续由受控发布投影核验；不另存正文或账号                                                                                                   |
| provider-capabilities  | 沿用逻辑名但subjectType=staff/provider，恰有一个staff或provider关系；team；productKey／actionCode；地区／语言；qualificationBasis、checkedBy／checkedAt、validFrom／validUntil、reviewDueAt；reviewState=draft/verified/rejected；accepting=open/paused；替补能力引用；revision；不改变providers.status或staff角色 |
| catalog-price-versions | team＋productKey＋actionCode＋currency＋unit＋version唯一；owner；state；baseMinor；priceMode=fixed/from；taxNote；第三方／代收说明；validFrom／validUntil；scopeSnapshot／scopeRevision；审核及退役原因                                                                                                           |
| catalog-cost-versions  | team＋productKey＋actionCode＋currency＋unit＋scenarioKey＋version唯一；owner；state；执行方式／能力引用；人工各阶段分钟和hourlyMinor、供应价／交通／等待／获客／其他预计费用及依据；validFrom／validUntil；scopeRevision；成本完整度；审核记录；不属于公开价格行                                                  |
| catalog-version-events | actor＋operationKey唯一；commandHash、对象、原版本、结果版本、审核／退役理由、时间及原回执；只追加；不包含客户材料、成本正文或公开可下载URL                                                                                                                                                                        |

PriceVersion不存CostVersion关系；服务端维护报价选择上下文时分别读取两者，防止价格投影泄露成本ID、审批路径或成本指纹。P2b私有成本快照单独关联报价，公开快照仅保存售价、范围、责任和条款。成本改变不修改已确认报价，也不触发客户确认记录变更。

scenarioKey为受信代码对执行方式及所选能力ID生成的稳定标识，不接受客户端任意字符串指定供应方；固定格式为`交付方式:subjectType:subjectID:capabilityID`，不含姓名或成本。P2a1纯校验器根据形状合法的这四项构造候选key而不持久化，P2a后续服务须在锁内验证真实主体、动作与能力，再重建最终key；客户端自行带scenarioKey字段拒绝。成本scopeRevision须匹配动作售价范围；不匹配不能借同名动作拼入新报价。team必填，现有staff仅一个当前team；主管不能自行改归属，管理员可显式指定team，审计保留。不同team可并行维护各自版本，不设跨team互斥或全局草稿选项。

暂不允许运行时新增任意国家币种；沿用现有CNY/USD/EUR/GBP/AED，均为2位最小单位，金额安全整数≥0、单位售价≤100000000、数量1–10000且总额≤1000000000。计算后再次检查安全范围。一个价格或成本版本只含一种币种，不做隐式汇率换算。报价仍有最多30行限制。

预计人工分阶段：`presale/preparation/travel-wait/onsite/aftercare`。每阶段金额为`ceil(minutes × hourlyMinor / 60)`，分别向上取最小单位后求和；minutes与hourlyMinor均为非负安全整数，乘法及总和都校验边界。交通／等待人工与实际车费分列；供应商已含某费用时记录included-in-supplier不再相加，未知保留null并列缺项。自有人工也计入，P3另记实际值，不把预计成本当已支付或利润。

草稿可以缺数值；生效必须币种、计价单位、服务范围／有效期／审批齐全，成本版本所有必需分项明确数值或有依据的“不适用”。0是明确的零，不能代表未知。未来from价格还须有触发条件，不能承诺最低价覆盖全部范围。

## 5. 状态、时间和资格门禁

版本命令为create-draft、revise-draft、submit、approve、reject、retire；状态`draft→review→effective→retired`，reject回draft并记理由。review期间正文不可编辑；退回后编辑递增revision。批准后的正文永不覆盖，变更另建版本；retire只追加退役事件及状态。validFrom可为未来，effective不等于此刻可用；按`validFrom ≤ now < validUntil`选择，运营显示上海UTC+08:00，审计UTC，本文交接日期按东京。

纯状态函数只允许draft＋revise-draft→draft、draft＋submit→review、review＋approve→effective、review＋reject→draft、effective＋retire→retired；其他组合拒绝。create-draft在命令服务新建记录，不是对已有版本调用状态边；retired不可恢复，另建版本。函数不负责身份或完整性，服务须先独立校验再落库。

同team＋productKey＋actionCode＋currency＋unit的effective价格有效区间不得重叠；成本版本在相同键加scenarioKey后约束。未来版本可预批不重叠时段；提前调价需先退役旧版再生效新版，退役与批准在同一产品锁下串行，期间可暂停新报价，不允许自动改旧版有效期。区间有空档则无可用价格，不自动回退历史版本。冲突只在有权team内检查，不能通过审批拒绝或计数推断其他team版本。

能力可接单须同时：subjectType=provider时原provider在verified/contracted；subjectType=staff时对应真实staff仍active且在有权team，不虚构供应商申请。两类能力均需已核实、accepting=open；动作／语言／地区匹配；`validFrom ≤ 预计开始`且`预计结束 < validUntil`；复核日未到期；负责人及需要时替补合格。专业机构负责、华伴协调时分别核实专业机构动作和华伴员工协调动作，不能互代。主管仅在当前team核实员工动作能力，读取staff仅id／active／team等最小字段，不因此得到账号管理或人事资料权限；管理员跨team仍留明确范围。未确定交付时间不能记资源确认。publicApproved只管展示；没有公开许可的合格供应商也可作为内部候选，但不会进入公开目录。标签、机构名称、收款资格和客户授权均不能代替能力核实。

能力暂停／到期阻止新选择和新分派，不悄改历史报价或进行中子项；提示人工复核和重安排，P2c处理暂停与重新确认。价格自然到期或正常退役不追溯使有效已发报价自动失效，P2b以已冻结范围、报价自身有效期及实时权限／资格重核决定；安全或资质问题走显式撤回／新版，不改原确认。

## 6. 角色、范围及字段矩阵（建议）

复用`isActiveStaff/isAdmin/isManager/isOperator`、现有providerScope及团队／负责人规则，不增加finance或企业自动权限。目录没有客户资料。价格与成本team必填，跨团队manager不能通过知道ID定位草稿。只有本team的effective安全字段可供有权运营选择，其余草稿按team／owner过滤；拥有另一客户／伙伴身份不能叠加读取。管理员跨team操作须明确team，不能借报价当前客户自动切team。将来公开价只能经内容发布白名单选取已批准版本的安全快照，不公开团队目录API。

| 操作／字段                                             | 管理员                                      | 本团队主管                              | 本范围运营                               | 内容编辑／审核           | 客户、服务商、伙伴、匿名 |
| ------------------------------------------------------ | ------------------------------------------- | --------------------------------------- | ---------------------------------------- | ------------------------ | ------------------------ |
| 生效售价安全字段、动作说明                             | 查看                                        | 查看                                    | 查看用于内部选项                         | 仅经发布投影的公开字段   | 只看已发布公开内容       |
| 草稿、资格依据、内部备注                               | 管理                                        | team范围                                | 仅负责provider的能力安全摘要；无内部备注 | 无                       | 无                       |
| 成本、供应价、预计贡献                                 | 管理                                        | team范围                                | 无；不能借错误／排序／统计推断           | 无                       | 无                       |
| 创建／修改价格、成本草稿                               | 是                                          | team范围；不能变team                    | 否                                       | 否                       | 否                       |
| 核实能力／暂停资格                                     | 是                                          | providerScope内机构能力／本team员工能力 | 仅提交补资料建议，不自行核实             | 否                       | 否                       |
| 提交／审核／退役版本                                   | 是                                          | team范围；不得自审                      | 否                                       | 否                       | 否                       |
| 公开发布内容                                           | 沿用内容权限及复核流程                      | 不能因主管身份自动发布                  | 不能因运营身份自动发布                   | 沿用kind授权，不获得成本 | 否                       |
| 分派、客户确认、退款、结算、导出、附件下载、授权／撤权 | P2a均无新增入口，继续各原模块权限及关闭策略 | 同左                                    | 同左                                     | 同左                     | 同左                     |

沿现有报价审核实践，建议管理员自审仅有原因的显式例外并记selfReview；这不是独立人员复核，也不自动批准财务兼任。对P2a1先测试普通自审拒绝；例外是否启用由设计确认，未批准则禁用。售前看到售价不意味着能看成本；报价成本仍走原服务单范围，无全局报表旁路。

同一服务端白名单用于页面、API、选项、搜索、计数、历史和错误信息；通用集合API、版本端点与关系自动populate拒绝。没有P2a导出／下载权限；后续加入口须另评审。供应商只获资格也没有任何客户业务／材料读取权限。

## 7. 命令与并发契约

建议类型放`src/lib/catalog-pricing.ts`；命令服务放`src/server/catalog/pricing.ts`；能力服务放`src/server/catalog/capabilities.ts`。类型边界：`VersionKind='price'|'cost'`；`VersionRef={kind,id,revision}`；`VersionCommand={operationKey,expectedRevision,action,target?,draft?,reason?}`；创建时expectedRevision=0、无target，其他命令带同种target。未知字段／非法ID／大正文拒绝400；无权限统一403或按现有隐匿规范404，不泄对象存在性；版本冲突409；不可用503。

接口草案：`catalogVersionCommand(p, actor, input: unknown): Promise<VersionReceipt>`，回执仅`{operationKey,kind,id,revision,state,replayed}`；`catalogVersionRead(p, actor, input: unknown): Promise<VersionPage>`，page为`{docs,totalDocs,page,hasNextPage}`，每页1–50、默认20、稳定id排序；`providerCapabilityCommand(p, actor, input: unknown): Promise<CapabilityReceipt>`同样带原键／revision。投影用逐字段构造，不先展开整对象再删成本。

### P2a1纯内核的精确输入约定（建议）

为了首批不凭空猜字段，先锁定以下纯契约；后续持久化服务只增加实际引用／范围核验，不把业务含义另定义一套。

- `ProductKey`和`ActionCode`仅取第3节列举的值且必须匹配；`Unit='per-action'|'per-hour'`。一动作可以定义不同单位版本，具体时长放范围；不支持分数数量，套餐是多动作行，不做新组合引擎。
- 版本草稿公共输入精确为`productKey,actionCode,teamID,currency,unit,validFrom,validUntil`；前五项必填，teamID为正安全整数；两个时间允许null但complete时必填。币种及金额沿第4节；字符串统一trim，不接受数字字符串。
- 价格草稿额外字段精确为`priceMode,baseMinor,taxNote,priceConditions,scopeSnapshot`。priceMode为fixed/from或null；baseMinor为合法金额或null；taxNote为非空≤4000字符或null。priceConditions为非空≤4000字符或null，完整from价格必须非null，固定价可null。scopeSnapshot精确包含`included,excluded,materialsPolicyRef,responseWindow,overage,deliverables`六个非空≤4000字符或null字段；draft可为null，完整时须整份存在且六项明确。“无需材料／不提供超额”也须明确写出，不用空字符串代替。
- 成本草稿额外字段精确为`scopeRevision,fulfillment,subjectType,subjectID,capabilityID,labor,expenses`。scopeRevision为64位小写hex或null；fulfillment为direct/supplier/professional-coordination或null；subjectType为staff/provider或null；subjectID、capabilityID为正安全整数或null。direct仅staff，supplier仅provider；professional-coordination按本行具体协调／专业动作允许其正确主体，后续服务重核该对应关系，不能从标签推断。
- labor精确含五个阶段键，每项为`{minutes:number|null,hourlyMinor:number|null}`；minutes整数0–100000，hourlyMinor整数0–100000000。expenses精确含`supplier,transport,acquisition,other`，每项为`{kind,minor,reason}`，kind为amount/included-in-supplier/not-applicable/unknown；amount时minor整数0–1000000000，其他kind时minor必须null；reason为≤1000字符或null，included-in-supplier和not-applicable须非空理由。unknown或劳动缺值则成本不完整，不当0；included-in-supplier还要求供应价本身为明确amount。
- 成本完整时上述引用／分段数值均非null，expenses不能unknown；纯函数只验形状、组合及边界，不声称ID真实存在或有权。缺省labor／expenses整份允许null作为草稿；计算时列出全部缺项，不能丢阶段。CostEstimateInput是`{currency,labor,expenses}`；CostEstimate为`{currency,totalMinor:number|null,missing:string[]}`，missing按labor阶段再expenses既定键顺序生成，如`labor.presale.minutes`。
- `validateVersionDraft(kind,value,complete)`接受上述白名单输入，返回带kind的规范化新对象；成本额外输出计算得到的scenarioKey（字段不完整则null），价格额外输出scopeRevision（snapshot不完整则null）。scope摘要按六字段固定顺序的值数组JSON UTF-8做SHA-256，不能对不确定键序的原对象直接摘要；这只为完整性，不代替服务端可信核验。敏感成本不进入价格摘要。
- command包精确允许`kind,action,operationKey,expectedRevision,target,draft,reason`；kind仅price/cost；target为同kind版本的正安全整数ID。create-draft需revision=0、无target且有draft；revise-draft需revision≥1、target和draft；其余需revision≥1及target且不许draft。approve/reject/retire须非空≤2000字符reason，其他命令reason可省略。operationKey为现有合法UUID；无关／多余字段400。客户端不得传state、version、价格草稿的scopeRevision摘要（成本草稿允许引用）、scenarioKey或审计人。

纯库的SHA-256采用Node标准crypto，只供服务端及Node测试调用；后续UI使用type-only导入或服务端投影，不将Node实现打进浏览器。P2a1不设计账号、注册网络入口、存草稿或接管客户报价恢复。

每次在事务中取得与既有provider审核一致的`726271→726281`锁序，随后重新读取当前staff及团队／provider／版本权限，再查原回执。同键同actor同正文返原结果，不用当前版本替换原意图；同键不同正文409；撤权后不能靠原键读受保护正文。原键属于actor＋命令集合，重试不跨账号继承。状态写、revision、事件／审计及回执同事务，任何失败整体回滚；不在锁内调用网络。采用已有锁避免另造顺序倒置，实施时须覆盖provider暂停及员工撤权的双连接竞争。

原键恢复仅恢复该请求，不生成新编辑或扩大授权。浏览器pending／unknown保留原正文原键并冻结同对象写；切换账号、换目标、撤权隔离在途响应，旧响应不能复原已撤正文。先有服务端原键契约再接员工维护界面，不复制客户授权恢复协议为第二套身份系统。

P2a1仅实现模型与服务端契约及隔离测试，不注册产品写路由／导航／定时任务。P2a2路由仍默认拒绝写503，只有经该批具体审核的runner虚构环境可验证；不能把管理员登录或一个env布尔值当放行。新门禁须另补精确条件及负控，不修改既有customerAccessReleased。

## 8. P2b接线约束、迁移与恢复

P2b才定义新报价格式，不能当前直接改lineFormat范围。**首次保存新报价版本时**冻结所选动作售价、范围／责任／条款及单独的私有预计成本。审批、发送只重核原引用仍可用于新单及资格有效，不重抄当前价；若A已退役／到期或范围不一致，拒绝并要求显式另存引用B的新报价版本及重新审批，不静默替换原草稿。审批后的未发送报价同样规则。已发送报价按其冻结售价及自身有效期处理，正常调价不改其原指纹；实时资格／权限失效需拒绝操作、走撤回／新版本补救，已确认记录仍不改。

售价快照进入新报价指纹、客户原键正文及确认，成本快照只进入私有成本集合；已发报价的纯内部成本更新另记预计差异，不回写合同。客户不能传入可信单价／责任；有原因的价格覆盖重新审核。过期／未批准价格禁止新引用，已确认报价永久保留原版本与原值。已有lineFormat1／2、历史手填报价不推算PriceVersion、不补六方责任；旧格式读取与原键回执字节契约保持。P2b需两锁时，在事务入口统一按`726271→726281`取得；不能进入先持726281的旧businessTransaction后再逆序取726271。

未来增量迁移先建新集合／唯一索引，不改旧报价、provider状态或既有contentKey／URL；产品映射无真实数据seed，虚构例子仅测试库。payload-types由锁定工具生成。空库up、PR199前版虚构副本up、重复迁移运行器、升级后旧报价指纹／原键／成本权限回归都要测试。数据记录后不执行破坏性down，恢复以旧代码兼容新增可空结构、暂停新入口和经过配套验证的隔离副本为主，禁止覆盖真实未决订单。

本次文档提交没有实际迁移／env变化，不执行备份恢复。以后发现误配置：关闭新维护入口和新报价选择，保留只读历史／原键查询及售后；记录候选SHA、运行配置与未知请求，不清键重试、不删审计或猜测提交失败。P4仍须独立B0–B5／R1及现场批准。

## 9. 设计验收与停止条件

本设计交付须：事实与建议分明、三卡不包含虚假正式价格、B项不重复猜填、P2a／P2b接口和旧轨边界一致、角色与字段／计数／关系投影闭合、有具体迁移与恢复及可执行测试计划。独立builder检查只评可实施性，不替经营者批准责任或资质。

代码批验收至少覆盖：角色与跨团队／多身份／撤权；字段、搜索／计数、关系和历史入口；同键不同正文／丢响应／重启恢复；双连接调价审批／退役／撤权；成本缺失与0、币种／整数／舍入；资格精确动作／预计日期／暂停；迁移后旧链接、lineFormat1／2及原确认不变。真实HTTP成功只能在批准的随机虚构环境验证，模拟transport不能代替。

停止：责任由收款推导、公开成本／材料、资格仅凭标签、草稿／过期版本可新引用、重试产生新意图、权限外计数／关系泄露、迁移改历史或实际连接不能证明虚构归属。未定经营值只允许草稿与内部虚构测试，不允许正式发布／报价／收款／收材料。

## 10. 决策状态

- **已核实事实**：第2节代码能力与PR199基线；具体测试及CI以本批交接的实际时点为准。
- **既有已确认业务**：上海、三服务、EN／ZH、业务独立；David的既有技术职责不扩写。
- **设计建议**：独立版本集合、技术productKey／动作代码、权限矩阵、时段与金额规则、P2a1／P2a2拆分及P2b原子接线，待本设计评审。
- **业务假设**：三卡动作草案、现场核对替代、价格／成本结构不是已售产品、实际资格或批准价格。
- **待确认决定**：用户已提供拟签约／收款“华伴”及信用卡、支付宝、iphonepay、微信支付等意向；法定主体与商户可用性仍待核。用户要求交付／材料建议，已写经营手册OR-03，尚未批准；不把供应商直收、临时驾驶许可先试或30／90天复核建议写成既定范围。其余B01–B08仍按手册；管理员价格自审例外未批准，默认不启用。缺主体／责任／退款／材料决定时对应真实功能不得开放。

## 11. 独立可实施性检查的裁决

一次独立builder检查提出4项重要问题，均按Agent默认实现选择收口，不冒充用户确认：按单个动作而非整卡定价、成本按执行scenario区分；staff／provider双主体能力分别核实；价格和成本按team隔离且区间约束不跨team；报价首次保存冻结、审核和发送不静默换价。对应第3–8节及计划任务1–5已同步。P2b事务入口锁序另显式注明，不能在旧281锁内再取271。没有追加第二次检查或开始业务代码。
