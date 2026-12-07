# P2b责任报价与价格快照详细设计

2026-12-08（北京时间）。**用户已接受设计；本批仅补分批实施计划，不实施业务代码、迁移、协议或功能开放。**

接续状态：PR214原设计提交`3d0e4e3`的push run1092及PR run1093已实核各5/5成功；[分批实施计划](../plans/2026-12-08-shanghai-p2b-quotes.md)据此编写、待评审。下文“建议／提案”保留设计形成时的措辞，工程方案现已获接受；不代表经营事实已核实或业务功能已实现。

## 1. 起点、目的与已确认决定

[PR213](https://github.com/yaemart/huacompanion-ai/pull/213)已合并至`ef265135914c2fcc55e2d57ca4259aa403ad467c`，包含源`8124d4a`且合并树与源树一致。[main CI run1091](https://github.com/yaemart/huacompanion-ai/actions/runs/47930037039)本轮已实核completed/success、5/5作业成功，包括完整CRM后新随机库modules及独立订阅。满足用户“main CI通过后开始设计”的前置条件；设计分支从该最新main建立。

目标：员工为三类上海协助服务逐动作制作可审核报价，客户明确看到谁执行、承接、签约、收款、处理售后以及华伴承诺；确认的是同一份冻结方案，价格变化、第三方变化和内部成本不暗改历史合同。

本轮用户明确确认两项，仅适用于新报价审核：

1. 保留现有管理员自审例外：管理员须显式确认自审并写原因；普通起草人不得自审。**不改变P2a目录价格／成本版本禁止创建人自批的规则。**
2. 允许主管明确确认“成本未知”后审核发出；未知不是0，不能据此输出利润。普通运营不获得成本读取或该审核能力。

其余接口、字段、锁序和补强顺序作为工程设计已获用户接受；实施拆分见新计划、仍待评审。设计接受不等于经营批准；法定主体、真实价格、资质、人员及B01–B08仍按[经营手册](../../planning/shanghai-first-orders/12-operating-manual-working.md)登记，本轮没有新增经营事实或营业批准。

## 2. 路径选择与范围

| 路径                                | 收益与代价                                                                                         | 本设计处理                 |
| ----------------------------------- | -------------------------------------------------------------------------------------------------- | -------------------------- |
| 在lineFormat2上继续加字段           | 初期入口少，但现有字段白名单拒绝额外字段，managed/referral按收款推导，旧审核与恢复字节契约容易改变 | 不采用；旧行为保留         |
| 新建独立报价／订单平台              | 与旧代码隔离，但重复服务单、客户授权、事件、审核及确认                                             | 不采用                     |
| 同一服务单新增lineFormat3及私有快照 | 可原子冻结新合同并保持旧协议；需显式格式分派、新投影、事务入口与兼容测试                           | **建议采用；不是已建功能** |

复用inquiries、service-cases、service-quotes、service-events、当前staff/customer身份及授权来源账。一个服务单继续对应一条咨询；不新增付款、交付任务、客户账号或合作方门户。

P2b不做P2c分项交付、P3资金账／实际工时／利润、真实邮件支付、材料上传、自动派单、公开目录选价或真实站点放行。新协议未全链验收前只能在明确授权的随机虚构库运行，不把字段存在当可售。

## 3. 当前代码接点与需补齐的边界

| 当前接点                                                            | 已有事实                                                                              | P2b拟变更                                                                                          |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `src/lib/quote-lines.ts`、`src/server/business/quote-lines.ts`      | 格式2严格白名单、三方主体、代收与逐项审核；其他格式只返回基础金额                     | 新增格式3专用解析／投影；禁止把新字段塞进格式2或降级成基础金额                                     |
| `src/server/business/service.ts`                                    | businessTransaction先锁726281；运营创建、主管审核、管理员自审例外、另存版本和事件去重 | 格式3在进入旧事务前分派到专用入口；复用服务单状态／权限，不在281内倒取271                          |
| `src/server/catalog/pricing-options.ts`                             | 自开只读事务，锁271→281→272，当前仅主管／管理员，返回安全价格但只保证存在合格能力     | 增加事务内解析器；新case绑定选项允许有咨询范围的运营使用，并精确指定本行能力；旧管理查询权限不放宽 |
| `src/server/business/quote-review.ts`、`quote-notices.ts`           | 旧指纹按既有字段数组；格式2送审时写说明，发送前重核当前说明                           | 格式3首次保存即冻结，单独指纹算法；旧分支输出逐字不变                                              |
| `src/server/customer/business-confirm.ts`、`access-transaction.ts`  | 严格五字段确认、legacy多一字段，281→283→272，签名原键回执                             | 新格式用显式新确认协议与271→281→283→272入口；旧字段、原键、回执不升级重算                          |
| `src/server/customer/business-projection.ts`、`src/lib/business.ts` | 授权后只读已发报价白名单；publicQuote不输出lineFormat，格式2无六方责任                | 只对格式3增加安全格式标识、合同指纹及新行结构；历史格式DTO保持原样                                 |
| `src/cms/business/collections.ts`、`quote-margin.ts`                | lineFormat目前仅允许2；成本行costMinor必填；现有毛利仅识别格式2                       | 增量允许3，新增独立可表达unknown的私有快照；格式3不落入旧总成本／毛利算法                          |

先读安装版Next Route Handlers指南再实施路由。本批已阅读该指南，仅定义拟新增路径，不创建路由或调用业务服务。

## 4. 格式3的逻辑契约

### 4.1 报价与行

继续使用报价`revision`作为同一服务单的版本号，沿用最多100个报价版本的限制；每次成功命令原子递增case.revision，创建新报价才分配新的quote.revision；草稿保存不替换latest／accepted指针，发出再按原状态机更新，状态仍为draft/sent/accepted/superseded/withdrawn；审核状态仍为unsubmitted/pending/approved/rejected。每次成功保存均创建完整公开合同的新报价版本；改价、改范围、改责任和改日期都通过显式另存，不原位重写合同。成本未知不等于公开合同不完整。

格式3沿用报价title/scope/included/excluded/terms/currency/expiresAt，并保存`contractSchema=3`、`contractFingerprint`及明确的条款来源说明。termsRevision是冻结条款规范文本的SHA256，不假设目前已有独立条款版本表；来源可为当前模板标识与更新时间或manual，均不代表经营批准。

每行包含以下逻辑字段，新增字段最终由格式3专用类型定义，不能复用宽泛Record任意透传：

| 字段                                  | 约束与来源                                                                                                                                          |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| lineId／label／quantity／unitMinor    | lineId由服务端首次写入生成UUID并固定；label最多200字；quantity沿用1–10000整数，unitMinor沿用0–100000000安全整数。客户端只能通过明确调整意图影响单价 |
| productKey／actionCode／unit          | 来自三类注册动作和所选价格版本；单位per-action/per-hour，不建立组合定价引擎                                                                         |
| serviceWindow                         | city=shanghai、已支持language、完整startsAt/endsAt，规范UTC毫秒；界面显示北京时间。日期不明仅留未提交界面，不能落库                                 |
| fulfillment                           | direct/supplier/professional-coordination，逐动作明确；不能从收款方或旧mode推导                                                                     |
| priceSnapshot                         | 原版本号、baseMinor、最终unitMinor、币种、单位、priceMode、起价条件、税费说明、价格有效期、scopeRevision与scopeSnapshot，全部由服务端当前原引用生成 |
| scopeSnapshot                         | 复用P2a的included/excluded/materialsPolicyRef/responseWindow/overage/deliverables；描述材料规则，不建立材料通道                                     |
| responsibilitySnapshot                | 六项明确角色，见4.2；同一方兼任也逐项填写                                                                                                           |
| paymentArrangement                    | 明确pay-hua/pay-third-party/hua-collects-for-third-party；收款方、第三方收费／押金说明及对客代收说明。只描述约定，不表示到账或收入                  |
| adjustment／conditionsAcknowledgement | 调整单价时记录原价、最终价、内部reason及独立customerNote；仅后者进入对客合同。from价格必须给出明确成交单价及本次条件说明，不能将“起价”当完整总价    |

一报价1–30行、同一币种，乘法和总和沿用1000000000总额上限；不得直接合并多币种。价格／成本的单位必须一致；预计成本按同一计价单位乘quantity，未明确一次性费用与计价单位关系时保留unknown，不发明分摊法。

公开合同未完整时，仅保留界面内存中的未提交编辑状态，不写service-quotes、不占报价revision、不写引用／成本／事件／成功回执，也不填假0。缺价格、服务日期、责任或必要条款均拒绝保存；字段错误返回明确400／409，界面保留输入供修正。若产品以后需要持久化未完成表单，另立草稿准备契约，本批不改变旧totalMinor必填或增加平行草稿平台。

因此所有已保存格式3的totalMinor都是合法非空安全整数，公开合同完整并生成contractFingerprint；每个lineId恰有一行非空原价／能力引用，以及一行私有成本快照。成本可以unknown：costVersion、定义、unitCostMinor、lineCostMinor均为null，missing至少含not-selected或明确缺项代码；不得缺整个私有行，也不影响公开总额。完整公开合同配unknown成本可以送审，由主管按已确认政策逐项审核。

### 4.2 六项责任

固定键为`execution`（执行）、`undertaking`（承接）、`contracting`（签约）、`payee`（收款）、`aftercare`（售后）、`huaCommitment`（华伴承诺）。前五项至少有明确对客名称、职责说明与来源类别；huaCommitment明确华伴主体名称、承诺动作、排除／结果限制。内部主体ID／依据与对客名称分列，公开投影只取名称、类别和职责。各职责说明最多2000字；主体名称最多200字；不显示个人联系方式或资格扫描件。

内部主体引用支持company/provider/staff/manual并与冻结名称分开存储：

- 具体执行能力必须精确引用同团队staff/provider能力及主体，不能用manual或“任意一家合格”替代；客户看到执行责任实体，内部staff ID、团队及资格依据不进入公开DTO。
- manual仅可描述尚无系统机构档案的承接／合同／售后主体等责任文本，必须有非敏感依据引用并人工审核；它不授资质、客户访问或资金操作权限。**收款方不接受manual／staff：只能选择当前公司或权限范围内已核实／签约的provider。**这是保持现有第三方收款名单规则的工程提案，需要其他收款方时先登记核实，不能靠手填名称绕过。
- direct使用合格staff能力并明确华伴执行责任；supplier使用精确provider能力；professional-coordination把专业事项与华伴协调承诺分开。精确能力始终对应“这一行购买的动作”：华伴预约／陪同协调引用完成该协调动作的staff/provider能力，专业机构执行另一个购买动作时必须另列该专业动作及其能力；不以协调资格代专业资格，也不把专业机构列作协调行的实际执行者。若实际上购买两个动作，分成两行；不承诺第三方批准／考试／租赁结果。
- 选择同一收款方不能自动填满其他职责。主体已核实／publicApproved不能代替具体动作、日期和能力；真实法定名称及B项未核时不开放真实报价。

### 4.3 收款安排与代收开关

三种安排须与独立payee一致：pay-hua仅公司收自己的该行动服务费；pay-third-party仅已核实／签约的provider直接收款；hua-collects-for-third-party的payee必须公司，另明确被代收责任实体、原因和对客代收说明。不得用人工名称或标点／大小写／不可见字符伪装第三方；沿用既有companyNameKey／历史公司别名的保守匹配和当前provider名核验，矛盾一律拒绝。

公司名称、收款方及必要关系在保存、送审、批准、发送锁内重核。代收行还必须同时满足现有public-company-settings.allowQuoteCollection=true；关闭则这些动作拒绝，不另造默认开启的开关。已发格式3首次确认若开关关闭／收款实体失效也拒绝，员工需显式撤回或另存重审；客户仍可读取原约定，已确认历史／原键合法回放不重写。旧格式1/2沿用原约束，不追溯改变其协议。

### 4.4 价格覆盖与调整

新引用要求原价格规范、effective，且当前`versionUsable(version, now)`与完整服务窗口校验均通过。**这是P2b入口的额外严格约束**：已合并PR211纯窗口函数允许未来validFrom覆盖未来预约；P2b提案再限制当前已到生效时间，避免把“未来生效”当当前可引用。不得修改PR211旧函数或隐瞒差异；实施须有未来价格反例。

服务窗口覆盖沿用现有保守端点：`validFrom ≤ startsAt < endsAt < validUntil`，且`startsAt ≥ now`。endsAt等于validUntil仍拒绝，与现有测试一致；不在本批将它放宽为小于等于。

无调整时由服务器取baseMinor；调整时客户端提交`{unitMinor,reason,customerNote}`意图：reason是内部调整依据，customerNote是员工明确预览的对客费差说明，不能复用成本或审核原因。服务端记录原价与两种说明，审核逐行确认；0合法但也必须具备完整调整依据。固定价与from价都不接受隐含手填单价或从AI草稿直接继承可信金额。from额外说明适用条件，差价不自动视为已批准折扣。

## 5. 冻结时点、私有成本与物理边界

**第一次保存新报价版本的同一事务**中完成：当前身份／服务单范围→精确价格、收款安排与执行能力重读→冻结完整公开合同→冻结内部引用和所选成本（或unknown）→保存报价与每行私有记录→事件与回执。不存在“先保存报价、稍后补一个无锁快照”的中间状态。

| 物理结构提案                         | 主要内容及约束                                                                                                                                                                                              |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 现有service-quotes                   | 新行只允许lineFormat=3，保存合同JSON、contractSchema／Fingerprint及条款来源。旧记录的这些字段为空，不反填、不重算                                                                                           |
| 新隐藏service-quote-catalog-links    | quote＋lineId唯一；服务团队、原priceID/version/revision/规范定义摘要、精确capability/subject、内部责任依据、调整reason及来源。FK/范围和目标行绑定，不含可公开的成本连接                                     |
| 新隐藏service-quote-cost-snapshots   | quote＋lineId唯一；costVersion引用及规范摘要、scenarioKey、币种／单位、每单位／行预计成本、分项依据、completeness=complete/unknown和missing。未知金额为null，不写入原costMinor必填表                        |
| 新隐藏service-quote-v3-review-proofs | quote＋reviewEvent唯一；审核人、decision／例外标识、完整私有原因、publicFingerprint、privateIntentDigest、成本摘要、required／confirmed行集合及签名。允许追加不同审核事件，不原位改写；FK绑定实际review事件 |
| 新隐藏service-quote-v3-receipts      | principal kind/id＋operationKey唯一；协议域、规范请求HMAC、epoch、目标case/quote、不可变原结果。只追加，不复用旧access-receipts键域                                                                         |

所有新集合通用REST／GraphQL／关系／历史／删除默认拒绝；LocalAPI默认也拒绝非受信内部上下文，受信服务必须在当前事务重核授权。禁止删除、TRUNCATE及改绑主键／quote／lineId／原引用；增量SQL保护格式3合同和私有快照不被原位改写。报价只允许受控状态／审核／确认元数据变化；禁止旧格式UPDATE成3、3降级成2或绕过新服务INSERT。

最终迁移编号在实施批实际生成，不在设计中假造。旧service-quote-line-costs及原格式1／2成本解释保持不变；新私有快照需要对应quote/line外键与唯一性／生命周期检查，不得成为绕过业务范围的populate入口。

用户确认的unknown路径：普通运营不传costVersion或成本正文；服务端固定unknown。主管／管理员可在新报价意图中显式选择成本版本，服务端校验同团队、币种、单位、scopeRevision、精确执行scenario、能力和有效期后冻结。缺失／未知成本不偷偷选最新或变0；补换成本同样另存新报价。已发后纯内部差异以后走独立追加记录，本批不建设可改合同的成本更新接口。

审核界面仅主管／管理员看到成本与缺项，批准时需精确确认unknown行集合；发出核对该批准已包含相同unknown集合。任何未知成本时整单预计成本和利润均不输出数值。格式3本批不新增实际利润或收入报表；代收不是收入，实际资金与经营贡献留P3。成本版本／原因／ID／hash／计数不进入客户、普通运营、通知、邮件、导出或AI上下文。私有审核证据只落新review-proofs表；service-events.detail只存协议版本、quote/review事件锚点、公开合同指纹和不含成本信息的结果代码。格式3businessRead的事件投影显式白名单，经理原始审核原因和unknown集合也不可透传给运营。现有quote.reviewReason、event.reason及事件detail中仅写安全结果／受限记录锚点，不填主管完整原因；原始原因仅在review-proofs中。运营需要的补正说明使用独立显式可见反馈，不直接复用私有原因；通知同样只使用安全结果。运营发出时由受信服务内部核私有签名，不向调用者返回该证明；只有有case范围的经理可读私有详情。

## 6. 权限、选项与事务内接口

拟新增接口（签名为设计契约，当前不存在）：

- `quoteV3Transaction(p, fn)`：开启READ COMMITTED并统一取得下节锁，成功后整体commit，失败整体rollback。
- `quoteCatalogOptions(p, nativeActor, {expectedActorID,caseID,expectedCaseRevision,productKey,actionCode,currency,unit,city,language,startsAt,endsAt})`：有权业务员工只在已授权服务单上下文读取可用售价／执行候选；不接收独立teamID或任意客户参数。
- `resolveQuoteCatalogInTransaction(p, nativeActor, intent, req)`：要求现有事务及完整锁协议，返回内部价格／精确能力／可选成本的规范材料；不再begin/commit，不调用自开事务的catalogVersionOptions。
- `quoteV3Action(p, nativeActor, command)`：解析固定action与actor/case/revision/operationKey，调用冻结／审核／发送服务；仅返回有权查看的原回执和新状态锚点。
- `projectQuoteV3Public(quote)`、`quoteContractFingerprintV3(quote)`：纯验证及白名单投影／规范指纹；坏行整份503，不静默丢行、假0或退到旧格式。

actor必须来自原生认证对象，锁内使用currentNativeActor；禁止伪造JSON staff对象。服务团队从当前服务单所属咨询重读，经理按team、运营按team＋owner，管理员跨团队也必须显式打开目标服务单；客户身份不能叠加员工能力。case、咨询、team或revision已变化返回统一404／409，不泄邻队版本存在性。内部case授权复用businessInquiry／既有inquiryScope语义，不开放全队成本目录。

候选只返回该case服务团队内的已核精确动作、展示实体、可用日期及安全售价，不返staff人事信息、审核依据或成本。未知／重叠／超查询上限／坏规范行都关闭，不随意挑一个；权限与SQL范围先于count、分页或错误构造。成本候选独立经理接口与字段白名单，运营连costVersion ID／总数都不可见。现有manager-only catalogVersionOptions保持原权限。

## 7. 全链锁序与并发

格式3员工写和客户确认的事务入口均按 **726271→726281→726283→726272** 取得排他事务锁；只读选项可按同序共享锁，但不进行共享转排他的升级。271覆盖provider／能力，281覆盖服务单／报价，283覆盖客户会话／授权相关，272覆盖当前staff会话。该顺序保留现有链的相对次序，不能按数值升序重排。

旧businessTransaction只持281；旧accessTransaction持281→283→272。新入口须在外层选择专用事务，不能先进入旧事务后补271，不能在已有事务里调用自开事务的目录查询，不能在父事务下等待第二连接取得自己的锁。内部函数不重开事务、不借第二pool连接验证同一快照。

锁内重读当前原生身份、咨询范围、团队、原回执、报价与原引用、资格／来源及当前审核证明；最后写quote/cost/link/event/receipt，事务内无外部网络／邮件。授权撤销、provider暂停、版本退役与发送／确认须双连接屏障测试两种先后：先提交者确定结果，后操作重读后拒绝或回放，不能出现半条报价／成本／审计。

### 7.1 跨格式间接写的封口

不能只按请求的lineFormat分派。实施时旧businessAction在原281锁内、当前case权限和原回执读取之后、任何新状态写之前，检查该case是否已存在格式3报价。一旦存在，旧入口的新命令统一409提示使用新入口，包括格式2新建／发送、withdraw、arrange、stage及AI采纳；它不能标格式3为superseded/withdrawn或清latest/accepted指针，也绝不补取271。合法旧格式原键只回放已有结果，不执行新写，仍需原权限。

此检查与新写共享281：若旧写先完成，新保存必须看到新的case revision；若格式3先完成，旧写看到它并拒绝，不存在预查后的竞态放行。旧customer确认也明确拒绝格式3目标；旧格式目标与旧回执保持原流程，不能触碰新指纹。

新员工命令除报价动作外提供受限stage用于discovery/quoting/paused/cancelled，按原状态机允许关系、明确原因及完整锁执行；牵涉sent时显式withdraw并保留历史。格式3进入后的新报价只允许3，旧1/2历史继续可读；不提供新3→2降级。arrange/in-service/completed属于P2c后续，当前对格式3服务单明确关闭。纯旧case仍完全走原事务与行为，不因本设计改变所有旧业务锁。

只读客户历史仅需要现有授权读锁和冻结合同，不因供应商暂停抹去已发／已确认文字。首次客户确认必须取得新完整锁；纯回放先核当前客户及查看／确认授权，再核原回执，不因正常调价或资格事后变化伪造新的确认。

### 7.2 精确能力和原定义的变化

内部引用冻结capabilityID、subjectType/ID、product/action/city/languages、validFrom/Until、reviewDueAt、checkedBy/At、reviewState/accepting、qualificationBasis和替补ID／主体／同组语义字段摘要；不把全局updatedAt当能力身份。保存、送审、批准、发送及首次客户确认必须是相同主体与相同语义摘要且当前仍eligible；重核资格或更换替补即使仍合格也不静默承接旧合同，要求显式另存／重审。主体公开名称或相关责任实体来源变化同样进入显式核实。

已发首次确认仍验证原priceID/version/kind的规范定义摘要与冻结值相同；正常退役带来的state/revision／时间变化不作定义改变，价格正常到期／退役不阻该确认。丢失原行、非法改定义或指纹异常统一503，不用B替代。已知成本版本在送审／批准／发送前也须仍有效且原定义一致；失效时另存选择新成本，或显式另存为unknown再由主管确认，不能把原已知行自动降级／修改。发送后的成本版本状态变化不追溯改变合同或阻止确认，首次确认只核必要身份／责任／执行资格与原售价完整性，不向客户查询或返回私有成本状态。

## 8. 审核、发送及确认状态规则

| 操作         | 必须满足                                                                                                                   | 变更／拒绝行为                                                                             |
| ------------ | -------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| 保存         | 当前case/actor范围和revision，公开合同完整且严格字段；原引用原生重读；金额／范围规范                                       | 创建新报价版本与固定快照；不完整公开输入零写且保留界面输入，原键回放不重新抓当前价         |
| 送审         | 完整合同、原价格仍可新引用、精确能力与主体有效、无缺失责任／日期                                                           | pending；不重写已冻结文案或条款；成本未知可送审但需后续主管逐项确认                        |
| 批准／退回   | 当前经理权限与quoteUpdatedAt；普通自审拒绝，管理员自审须selfReview=true＋原因                                              | 批准证明绑定公开合同指纹、私有成本摘要及逐项确认；退回后改正文须另存                       |
| 发出         | 当前case阶段允许、匹配批准证据、原引用仍有效／未退役、能力和unknown确认仍相符                                              | 原有sent/accepted版本可标superseded但冻结正文／原确认留存；新quote成为latest并等待客户确认 |
| 首次客户确认 | 事务内原Cookie验证的客户、该case确认能力、当前latest/sent且报价自身未过期、合同指纹和updatedAt匹配、精确能力与收款安排有效 | 同事务写accepted、case指针、确认事件与签名回执；确认不等于付款／资源已落实                 |
| 撤回         | 当前有权员工、明确目标和原因、完整锁／原键                                                                                 | 保留原合同与确认历史；正常状态变更，不删除／改价                                           |

审核需精确lineId集合：`responsibility`为所有完整行、`priceAdjustment`为调价行、`collection`为华伴代收行、`unknownCost`为成本未知行；禁止重复、漏项或额外ID。集合由服务端实际快照计算，客户端不能自定required。管理员自审的例外标识、原因、当前权限与审核人仍进入审计；系统只验证原生staff账号ID，未有可信自然人映射；一人一号和独立人员任命属于B08管理前提，不宣称现有代码能识别同一自然人的多个账号。管理员例外本身也不算双人独立已验。

价格A在草稿保存后到期／退役或原定义异常，送审／批准／发送拒绝409，要求员工显式另存引用B的新报价并重审；不自动替换或再复制最新价。已发报价按冻结价和自身expiresAt处理，**正常价格退役／调价不使它自动失效**。能力失效则阻止首次新确认，提示员工撤回或另存重安排；已有确认不回写撤销。报价自身到期、已替代、撤回仍按现有规则拒绝首次确认。

## 9. 指纹、幂等与客户新协议

### 9.1 公开合同与私有审核证明分离

格式3采用独立SHA256域`quote-contract-v3`：规范编码绑定quoteID、caseID、quoteRevision、contractSchema及完整公开合同；公开合同包含金额／币种、行顺序与lineId、服务日期、原售价安全快照、范围、六方责任、收款说明／代收披露、独立对客调整说明customerNote与条款／有效期。内部reason、成本依据及主管原始审核原因不进入公开hash。文字按已验证trim规范保存，对象按固定模式／键序编码，行顺序保留；不能对任意JSON直接随意stringify。

status、sentAt、confirmedAt、updatedAt及审核元数据不进入不可变合同指纹；它们独立做状态／代次核验。客户可见的原价／调整依据不得含私有员工或成本来源。私有审核证明另绑定当前经理有权读的成本快照摘要、内部调整／责任依据摘要及unknown集合，并使用独立HMAC域quote-review-v3绑定reviewEvent／quote／reviewer、决定、例外、publicFingerprint和privateIntentDigest；成本摘要不返回客户或运营，不混入可公开的合同hash。

格式1／2继续原quoteReviewProof算法、通知规则和确认记录；不重算旧hash、不补PriceVersion、不猜六方责任，不改变旧JSON序列化或已保存请求字节。新格式发出必须同时具备匹配的公开合同证明和私有审核证明，不能只看到reviewStatus=approved就通过。

### 9.2 员工原键

新员工命令包含固定action、expectedActorID、caseID、expectedCaseRevision、operationKey及对应意图字段。合法旧键只能回放相同actor／协议域／case／规范正文的原结果；不同正文409、跨账号拒绝，当前已失权不能靠原键读取受保护对象。回执、event与quote/line必须互相绑定，HMAC及epoch异常统一503。

合法回放不是新选择：报价已保存后即使原价格正常退役，也在当前权限核验后返回原保存结果，不再抓新价或重建lineId；下一步送审仍重新核原引用。pending／unknown保原正文原键，本页同一服务单的新写意图冻结；COMMIT结果不明不报“失败可重新创建”，独立核实／原键恢复，不删审计或硬回滚。

员工恢复槽使用独立sessionStorage键`hua-staff-quote-v3-intent:v1`，保存actor/team/case、协议与动作、原始请求正文／operationKey／规范摘要和pending/unknown尝试代次；不存Cookie／令牌或成本原始定义。重载先原生核对同一员工、当前case与角色后才显示原正文，成本权限丢失时撤下受保护字段并停止回放，不能换账号继承。存储失败／坏槽闭门；明确已知400/409且零写才能修正为新意图，未知不得清槽。另存旧1/2或AI稿只带来源ID／更新时间及可见文字，不推算价格／能力／六责任；另存格式3须重新选择／核实原引用。普通运营不继承源报价私有成本，新报价为unknown；主管需显式选成本引用，均不能静默复制当前不可用来源。

### 9.3 客户格式3确认

拟新增`POST /api/business/customer/quote-v3`，复用customerSession、currentAccessCustomer及现有view/confirm-quote能力，不新增账号或授权来源。请求严格为七字段：

`{action:'confirm',quote,key,expectedCustomerID,expectedQuoteUpdatedAt,expectedQuoteFingerprint,confirmationVersion:2}`。

legacy授权轨另有唯一附加字段`confirmationTrack:'legacy'`，总共八字段；这是客户授权轨，与报价lineFormat不是同一概念。UUID新键、规范毫秒时间和64位小写SHA256必须合法；成本、单价、责任正文等额外字段拒绝。响应保持`{case,quote}`及回放时`duplicate:true`，签名原结果包含quoteRevision／fingerprint及事件锚点以供内部验证。

新增原生客户证明边界：`authenticateQuoteV3Customer(p, headers)`只由路由传入原始请求头，读取真实hua-customer Cookie并按现有customerSession校验后，在模块私有WeakMap登记一个不可序列化／不可复制的principal及Cookie来源；不接受JSON customerID/sessionID当认证。`currentQuoteV3Customer(p, principal, req)`在完整新事务锁内，通过私有来源重新计算customerHash，以**同一req**查询tokenHash匹配的当前customer-sessions，再核usable、customer关联、账号active/verified及customer-settings；必须与外层principal的原customer/session一致，然后再调用当前授权检查。令牌／原头不得存入DB、回执、日志或客户端。没有WeakMap登记的对象、副本或等锁期间换号／注销均401；不依赖仅重读给定ID的currentAccessCustomer来证明Cookie持有。

新确认专用回执域防止与旧customer-access-receipts互撞；先当前身份／授权，再检查原回执。合法回放可在已确认后的updatedAt变化时返回原结果，不能重新确认或改已冻结合同；首次请求须同时匹配当前updatedAt及不可变合同指纹。旧确认入口面对格式3必须明确409要求新协议；新入口面对旧格式也不静默降级。原五字段、legacy六字段和历史三字段恢复继续旧分支处理。

浏览器为格式3采用独立存储键`hua-customer-quote-confirm:v2`，保存协议版本、目标／客户／case／quote、原指纹、updatedAt、原始body/key及尝试revision。旧v1槽不迁移／重写；父门户统一检查两个槽，任一pending/unknown时冻结冲突新意图，不能因切换报价格式绕过已有冻结。原生核验身份／目标后才恢复正文；换账号、退出、撤权、A→B→A及迟到响应按会话代次隔离。坏槽／写入或清理不实闭门；不得凭localStorage随机信号或页面缓存断言身份。

本批跨页保证刻意限定：sessionStorage按标签页隔离，父组件“双槽冻结”仅保证同一页v1/v2意图互斥；不宣称A页unknown会在B页自动形成持久全局冻结。双页验收检查原生身份变化、并发首次确认至多一次、不同键的第二次提交不能新记确认及原键恢复；服务端完整锁／case revision/quote状态承担一次提交保证。页面间认证写锁继续既有Web Locks规则；若以后需要跨页乃至关闭页后的持久未决意图协调，须另设计服务端未决记录／恢复归属，不靠扩散客户正文到localStorage补出来。该限制不改变本页unknown保原键及不自动新建的要求。

明确409后重新读新版本并让客户重新同意；未知结果不能清键换新意图。重载／双页／网络中断／COMMIT后丢响应／客户授权撤销均要真实HTTP与持久化证据，模拟transport不替成功验收。

## 10. API、界面及默认关闭

拟新增员工`/api/business/quotes-v3`的GET（严格resource=options/cost-options白名单）及POST（quote/submit-review/review/send/withdraw及受限stage固定动作），复用当前登录与case授权。普通运营仅安全选项／对客合同，成本选项只经理；旧`/api/business`对格式3新写明确拒绝，不能落入旧281入口。已有businessRead／customerBusinessRead按格式分派显示，未发送稿／坏记录和成本不进入客户列表或统计。

员工正文上限1000000字节、客户确认5000字节；服务端展开模板和快照后也检查保存体积，不截断、不因大文本绕过字段限额。新接口均no-store，原生会话、Origin、大小与重复查询参数校验；普通／托管／生产的新写默认503，关闭门禁在业务正文处理之前执行。

独立`quoteSnapshotReleased(p,req?)`门禁提案额外要求本次专用runner目的标记，同时要求现有customerAccessReleased真实通过；不修改后者、不复用目录维护的不同数据库注释。测试runner沿用`hua-crm-restore:<runID>`注释、精确CRM随机库／crm_owner／PG15／loopback／pool连接串／实际data_directory与恢复runID归属，增加报价目的标记，事务内再次核身份。这样新报价与客户确认在同一已证明归属的随机库完成，不能只凭env布尔值或管理员放行；具体环境键在实施runner批确定并记录，不创建生产配置。

关闭写入、环境匹配但实际DB身份不符均503且零写；不把P2a的S01／S02因本设计存在而销项。新报价门禁和新界面需自己的完整负控／会话测试；普通历史读取保留，默认不开任何真实报价、收款、材料或服务商调用。

员工页面逐行显示冻结价与来源版本、六项责任、条件／时间、含税和第三方费说明；需要更改时提供“另存新版”，不提供静默刷新价格。经理独立显示成本未知及审核勾选；客户完整看到冻结方案后明确同意，不以查看／滚动代确认。1440与390视口／键盘必验，实体手机及实际人员验收单独记录；新控件英文客户／中文后台，其他已支持语言需要明确文案策略，不能因字段多而漏掉责任。

## 11. 迁移、兼容与恢复

仅增量扩展lineFormat和新增可空元数据／隐藏表、唯一键、RESTRICT引用及格式3不可变保护，不改旧行、旧contentKey/URL、provider状态、原审核/确认和成本。先空库up，再前版虚构副本up、重复迁移、旧1/2原值与原回执指纹比较；由锁定Payload工具生成类型，不手写假编号。

若代码分批，存储批先无运行入口；随后事务／审核、确认及UI必须在新协议默认关闭下逐批接入。任何旧代码将格式3当未知格式时必须明确关闭新功能，不能部署会把格式3降成基础金额的旧客户端／服务端。回退优先关闭格式3入口、保留新表及可读快照；有格式3数据就拒绝破坏性down，不能用旧库覆盖已确认记录。

## 12. 必须具备的验收矩阵

| 编号           | 可执行断言与证据要求                                                                                                                                                                              |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Q01 输入／金额 | 未识别动作／字段、坏ID/UUID、稀疏数组／日期／毫秒、数量／乘法／总额溢出、混币种；0与null区分，展开后体积上限；坏存储整份失败                                                                      |
| Q02 原子冻结   | 首次保存后同lineId的价格／范围／六责任／条款及成本均可还原；quote/link/cost/event/receipt任一点故障全回滚；禁止后来补写半快照                                                                     |
| Q03 权限       | 运营本人case允许、跨team/owner/case及停职拒绝；原生身份伪造拒绝；成本正文／ID/hash/count、关系、历史、错误、导出和通知均无泄漏                                                                    |
| Q04 价格窗口   | 草稿／未批准／未来未到当前生效／到期／退役不可新引用；完整服务窗口及endsAt=validUntil拒绝；重叠关闭；A失效后旧草稿不自动选B                                                                       |
| Q05 精确能力   | 另一人合格不能代替所选人；staff/provider／动作／语言／日期／复核／暂停／迁队／审核人及替补实时核对，公开许可不授资格                                                                              |
| Q06 审核       | 普通自审拒绝、管理员缺显式例外或原因拒绝；六责任／调价／代收／成本未知集合缺漏或重复拒绝；私有成本hash不匹配也不得发出                                                                            |
| Q07 两种历史   | A正常调价／退役不改已发冻结价，报价自身过期仍拒绝；能力失效阻首次确认；已有确认及历史文字／指纹保持，不能改造成新成功                                                                             |
| Q08 原键与故障 | 同键同文一次写、异文409、不同身份不能回放、伪造event/receipt拒绝；COMMIT丢响应跨进程原键核实，不生成新lineId或抓新价                                                                              |
| Q09 锁与竞争   | 真实双连接provider暂停／价格退役／staff或客户撤权与保存/审核/发送/首次确认两种顺序；完整锁集合可观测，旧281内补271及嵌套事务反例被拦；旧格式发送、stage／AI新写遇格式3case零写409，含两种先后竞态 |
| Q10 客户协议   | 旧1/2及三/五/六字段body与槽字节不变；格式3七/八字段绑定指纹；旧入口不能确认3、新入口不降级；首次与回放的updatedAt差异处理正确                                                                     |
| Q11 浏览器     | 1440/390、键盘、原文原键重载、同页双槽冻结、双页服务端单次确认、事务内原Cookie拒伪造／注销竞争、409重新同意、unknown不清键、A→B→A／退出／换号／撤权后迟到响应不披露，存储损坏／拒写闭门           |
| Q12 迁移／门禁 | 空库／前版副本／重复迁移、旧报价和成本权限、FK及不可变／非空down；新写普通环境及实际数据库身份不符503/no-store、全表指纹零写                                                                      |

新专项runner建议逐批注册`quote-snapshot-storage`、`quote-snapshot-core`、`quote-snapshot-http`等模式；**当前不存在，不声称可运行或已通过。** 每批先注册再在自建随机库执行，记录Node24.22.1 check、相关CRM/modules、business/customer/catalog回归、迁移／build与真实HTTP；不能以已有P2a CI替新链路验收。

## 13. 建议实施切分与评审入口

以下是设计层工作包，不是已批准的逐行实施计划或固定PR数量：

1. 纯合同／六方责任／指纹与旧格式兼容；无运行入口，严格定义unknown和金额／日期边界。
2. 隐藏引用／私有成本／回执及增量迁移；保持旧1/2与历史恢复，注册存储专项。
3. case绑定选项、事务内解析、原子保存与原键；核全部锁序和精确能力，不接客户写。
4. 审核／发送／撤回及当前引用重核、私有审核证明与unknown确认。
5. 格式3客户投影、新确认协议与跨重启恢复；旧原键及双槽协议先验，不开放正式业务。
6. 员工／客户UI、专用默认关闭HTTP门禁与全链隔离验收；收尾S01/S02关联项及实际人员／手机待办。

每个代码批按既有目标350、硬限400行业务增删核预算，必要时在安全接口继续拆顺序批，不能压行或改检查绕过。上一PR用户合并后再从最新main开下一批，不叠加依赖PR；设计获批后才进入实施计划和业务代码。

待本设计评审的工程裁量：采用格式3；额外限制当前已生效价格；内部引用／未知成本新隐藏表；客户独立七／八字段协议与双槽冻结；完整新锁入口；仅完整公开合同落库（成本允许unknown）、私有审核证明与内部／对客说明分离、跨格式旧写封口及同页冻结／双页服务端一次性的明确边界。用户确认的两个审核政策见第1节，其他不当作已批准经营值。

## 14. 一次builder检查后的工程收口

独立只读builder提出六组关键分叉，本轮一次性收口，不将这些提案称作用户新增经营决定：

| 分叉                     | 本设计裁量                                                                                             | 代价／验收                                                                    |
| ------------------------ | ------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------- |
| 未完成稿与原非空字段冲突 | 公开合同不完整只留界面内存；不新增未完成报价记录。完整合同配unknown成本允许保存                        | 不能服务器恢复未完成表单；保留旧totalMinor非空及每行引用／成本完整性，Q01/Q02 |
| 跨格式间接写             | 旧281事务中对已有3的case拒绝新写；只许合法旧回执回放，新入口处理报价与受限暂停取消                     | 旧页面需提示切换；格式3履约入口等P2c，Q09                                     |
| 代收与主体               | 保留allowQuoteCollection门禁，收款方仅company／已核provider，manual不作payee；已发首次确认也核安全门禁 | 新收款方须先登记；关闭时人工撤回／另存，Q03/Q06/Q07                           |
| 私有审核与调整原因       | 新review-proofs为私有权威；service-events／运营读白名单；公开customerNote与内部reason分开              | 新增隐藏表及HMAC／原子事件验证；成本失效另存或显式unknown，Q02/Q03/Q06        |
| Cookie与跨页范围         | 私有WeakMap来源＋同事务重验原Cookie；同页双槽冻结，跨页仅服务端一次性及会话隔离                        | 不承诺持久全局unknown锁，不引入新未决意图平台，Q10/Q11                        |
| 能力及原定义变化         | 固定精确主体和语义摘要，变化另存；已发正常价格退役不阻确认，但定义完整性仍验                           | 更换替补或重核资格可能需重报价，Q05/Q07                                       |

账号ID不能证明自然人独立，已在第8节明确管理前提。未产生业务代码或测试成功证据；后续设计评审／实施计划须保留上述裁量与代价。
