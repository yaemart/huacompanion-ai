# P2b责任报价与价格快照分批实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: 使用superpowers:executing-plans，沿既有内联方式逐批执行；仅在用户另行选择时改用superpowers:subagent-driven-development。本轮只编写计划，所有实施框均未完成。

**Goal:** 在原服务单中交付完整格式3责任报价、冻结价格与私有成本、审核证明和新客户确认，同时保持旧格式及原键契约。

**Architecture:** 纯契约→隐藏存储→完整事务／原生身份／门禁→case绑定解析→原子保存→审核／发送→安全读取／确认→受控HTTP→员工及客户界面→全链验收。新增入口全程默认关闭，引用和私有成本／证明分离；不另建订单、身份或资金平台。

**Tech Stack:** Node24.22.1、TypeScript、Node test、Next16.4.5安装版指南、Payload3、PostgreSQL15；无计划新增依赖。

**Spec:** [已接受的P2b详细设计](../specs/2026-12-08-shanghai-p2b-quotes-design.md)。用户于2026-12-08接受设计，并要求先核实PR214 CI终态，通过后编写本计划；不等于授权本轮实施代码。

## 0. 前置、批次及顺序

PR214仍为同一草稿PR，head `3d0e4e3f68d829a9df9c0441a3dfcff926eab295`；本轮实核[push run1092](https://github.com/yaemart/huacompanion-ai/actions/runs/47938056728)及[PR run1093](https://github.com/yaemart/huacompanion-ai/actions/runs/47938149007)均completed/success、各5/5成功，包括完整CRM后新库modules。然后才编写本计划，继续`codex/shanghai-p2b-design`／PR214，不建立依赖PR。

**第一批代码只做B01。** 本设计／计划经用户评审并合并PR214后，先核合并main包含关系及精确CI，再从最新origin/main创建`codex/shanghai-p2b-contract`。每个后续代码批均在前一PR经用户合并后再开新分支，不在本设计分支直接累计源码。

| 批次 | 可独立验收的交付                                | 依赖       | 尚不能据此宣称                 |
| ---- | ----------------------------------------------- | ---------- | ------------------------------ |
| B01  | 纯类型及创建意图校验                            | 设计／计划 | 无持久化、无可售报价           |
| B02  | 冻结结构、公开指纹、审核集合及客户wire纯协议    | B01        | 无新读写入口                   |
| B03  | 格式3公开合同／内部目录引用存储基础及隔离runner | B02        | 私有成本／证明及整笔保存未闭合 |
| B04  | 私有成本／审核证明／回执存储与完整性            | B03        | 无有权业务命令                 |
| B05  | 事务锁、原生客户证明、目的门禁及回执签名        | B04        | 无报价保存／确认动作           |
| B06  | case绑定选项及事务内原引用复核                  | B05        | 不能创建／发送报价             |
| B07  | 原子保存与跨格式旧写封口                        | B06        | 不能审核／发送新格式           |
| B08  | 送审／批准／退回与私有证明                      | B07        | send仍明确关闭                 |
| B09  | 发出／撤回／受限stage                           | B08        | 无新客户确认或履约入口         |
| B10  | 员工／客户安全投影与私有成本读取                | B09        | 无新确认成功路径               |
| B11  | 格式3原生客户确认及原键恢复                     | B10        | 无普通HTTP或UI新写             |
| B12  | 默认关闭的员工／客户HTTP及真实隔离验收          | B11        | 无完整界面／真实放行           |
| B13  | 员工编辑／审核／发送及恢复界面                  | B12        | 新客户UI未接入                 |
| B14  | 客户格式3完整展示、双槽协调及确认UI             | B13        | 不等于真实邮件／营业验收       |
| B15  | 全链持久化、并发、升级及中文交接核销            | B14        | P2c／P3／P4仍未完成            |

这是15个工程验收边界，不承诺15个PR。每批业务增删目标350、硬限400行；生成类型单列，迁移及运行脚本按既有预算口径计入，不搬移／压行规避。B03可在“公开合同／目录引用”处分，B04可在“私有成本／证明回执”处分，B08/B09可按动作，B13/B14可按只读／恢复／写控件继续拆顺序批；任何子批仍不得提前开放不完整链路。

## Global Constraints

- 上海、三类注册动作、英文客户端／中文后台；既有中文URL、service-case与一咨询一服务单不变。价格、主体、人员、资质和B01–B08真实值不填造。
- 仅完整公开合同落库，1–30行、quantity 1–10000、unitMinor 0–100000000、总额不超过1000000000，均安全整数；0与unknown不同，未知成本不输出利润。
- 管理员报价自审须显式selfReview及原因，普通起草人不得自审；目录版本禁止创建人自批的原规则不变。
- 格式3的271→281→283→272锁序、case范围、原生身份、原意图／原键、私有证明及精确引用一起闭合；不在旧281内补271、不嵌套自开事务、不在锁内联网。
- 旧1/2、三／五／六字段确认、旧指纹、通知及原缓存槽字节不改；新格式不降级，旧case无格式3时行为不变。
- 新写只允许目的明确且真实身份核实的runner自建随机库，普通／托管／生产默认503；不修改customerAccessReleased，不部署、不真实外发、不自动合并、不访问用户库。
- 每批先RED后GREEN并运行npm run check及相关隔离集成，独立小结／handoff、草稿PR、精确最终SHA CI和远端对齐；只有实际验证才勾选。
- 本计划编写时下述新增文件、函数、模式与CI作业均不存在；B01实际接续见[独立交接](../../handoffs/shanghai-p2b-contract.md)，其余命令仅在对应批注册后才可执行。安全守卫／缺凭据／临时项目漏复制文件等准备失败不是行为RED。

## Review Focus

1. 旧send/stage/AI未标格式3也可能间接改变新case；B07在旧锁内封口，B09/B15验证两种竞争顺序（Q09）。
2. 原始审核原因、unknown集合与成本hash可经普通service-events或quote.reviewReason泄漏；B04/B08/B10逐层白名单及独立敏感标记（Q03/Q06）。
3. 已发正常退价不等于原定义被改，能力仍eligible也不等于同一执行主体／语义；B06/B09/B11分别验证（Q04/Q05/Q07）。
4. 只重读customer/session ID不能证明Cookie持有，双标签sessionStorage也不是全局未决锁；B05/B11/B14核原Cookie与保证范围（Q10/Q11）。
5. 不完整公开输入、成本未知和COMMIT结果未知三者不能共用“缺失=0／重来”分支；B01/B04/B07/B13分别验证（Q01/Q02/Q08）。

## 1. 文件、接口与测试基础约定

### 1.1 类型与所有权

`src/lib/quote-v3-types.ts`为统一类型所有权文件。B01发布创建意图及共享主体／责任／窗口类型；Stored/Public由B02a补齐；PrivateBundle/StaffCommand/ConfirmIntent/StaffResult在B02b–B05相应消费批补齐，不在B01预造未验证的存储／协议形状。此为B01按400行业务源码硬限作的顺序调整，后续不得另定义同名宽松类型：

| 类型                         | 本计划锁定的结构／语义                                                                                                                                                                                                                                            |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| QuoteV3CreateIntent          | protocol='quote-v3'、action='quote'、expectedActorID/caseID/expectedCaseRevision/operationKey；quote为title/scope/included/excluded/terms/currency/expiresAt/termsSource及lines；可选source={baseQuoteID,sourceUpdatedAt}                                         |
| QuoteV3LineIntent            | clientLineKey、label、quantity、productKey/actionCode/unit、priceID/capabilityID、serviceWindow、fulfillment、六项responsibility意图、paymentArrangement、adjustment或null、conditionsAcknowledgement或null；经理可显式带costVersionID或null，运营出现该字段即403 |
| PartyIntent／PublicParty     | 内部kind/id/basisRef与对客kind/name/duty分开；company不接受客户端名称覆盖，provider/staff名称由服务端解析，manual仅允许设计指定的非执行／非收款角色                                                                                                               |
| QuoteV3Stored／QuoteV3Public | 设计§4/§9的完整公开合同、固定lineId、id/serviceCase/revision/lineFormat=3/contractSchema=3/contractFingerprint；Public除已授权case/quote/lineId外不含目录／人员来源ID、reason、成本或私有证明                                                                     |
| QuoteV3PrivateBundle         | 每行目录引用＋完整或unknown成本快照；unknown时costVersion/定义/unitCostMinor/lineCostMinor为null且missing非空，不能缺该行                                                                                                                                         |
| QuoteV3StaffCommand          | CreateIntent，或共同actor/case/revision/key域加submit-review/review/send/withdraw/stage；目标quote与expectedQuoteUpdatedAt用于报价动作；review有decision/reason/selfReview及四集合；stage仅设计允许的四目标                                                       |
| QuoteV3ConfirmIntent         | 设计§9.3的严格七字段；legacy轨严格多confirmationTrack，共八字段；格式3客户端storage和body独立于旧v1                                                                                                                                                               |
| QuoteV3StaffResult           | {case,quote,quoteRevision,eventID}，仅回放时duplicate=true；报价动作quote与quoteRevision均为正整数，stage的两者同时为null。仅标识原动作结果，不冒充当前状态；不得带成本信息                                                                                       |

ID为正32位整数、revision为正安全整数；新operationKey按既有UUID合法版本规则校验并规范小写，lineId由服务端randomUUID生成；日期用现有catalogInstant规范化并校验完整毫秒。文本沿设计上限及已有报价规则。每个action自有精确键白名单；derived unitMinor/总额/快照/审核人等不得从客户端直接作为可信数据。

### 1.2 验收runner与CI预算

B03在`scripts/test-crm.mjs`注册aggregate `quote-snapshot`及首个子模式；后续只把**已实现**子模式加入该aggregate，不自动跳过失败或未满足的目标。新子模式使用原assertCrmTarget、随机hua_crm_test_*库、crm_owner、PG15和已核data_directory；迁移用APP_ENV=migration-test且schema push关闭，清理仅run-owned库。

现有CRM作业已有较长真实浏览器／构建套件，新模式不递归塞回默认test/modules导致重复执行或挤占其30分钟。B03起新增独立CI作业`quote-snapshots`，名称`Quote snapshots isolated PostgreSQL regression`，独立PG15服务、原CRM严格目标端口55443、Node24.22.1/npm ci，运行`node scripts/test-crm.mjs quote-snapshot`，timeout-minutes=30、无needs、无continue-on-error／额外重试；现有五作业保留，新增即为六项。保留旧CRM/modules回归，其失败仍阻整次CI；新检查是否设为仓库必需项由有管理权限者核对，不把403当无保护。

新目的标记固定`HUA_QUOTE_SNAPSHOT_ACCEPTANCE=true`及`HUA_QUOTE_SNAPSHOT_RUN_ID`，后者必须等于该run的HUA_CRM_RESTORE_RUN_ID。runner仅对quote-snapshot子模式设置HUA_CRM_ACCEPTANCE=true、精确SOURCE_DB和`hua-crm-restore:<runID>`注释；普通模式保持原值。B05门禁同时调用原customerAccessReleased，并重核目的／runID及事务连接；不能复用目录维护的另一注释格式。B12 HTTP子模式使用既有私有acceptanceProject和受控transport隔离，不能连接真实邮件或构建目录外服务。

临时验收项目只复制Git已知文件，新文件按既有流程核对后intent-to-add再复制／构建；不得用复制遗漏当业务RED。新CI流程与runner注册的静态核对必须确认测试集合不丢失，实际新作业仍须精确SHA成功，不只检查YAML。

### 1.3 每批通用结束步骤

每个任务最后都执行：专项GREEN→npm run check→其注明的相关回归；真实并发使用可观测双连接屏障，不靠加sleep；审阅diff及预算→提交该批明确文件→草稿PR→fetch main并核组合→精确SHA push/PR CI→fetch确认HEAD等于正确任务远端。每批记录实际成功／失败／未运行及迁移编号，不写未来测试数量。源码变化与本机check通过不能替代迁移、HTTP或客户真实链路证据。

## 2. 分批任务

### B01：创建意图、六方责任与金额纯契约

**Files:** Create `src/lib/quote-v3-types.ts`、`src/lib/quote-v3-input.ts`、`tests/quote-v3-input.test.ts`；Read `src/lib/business.ts`、catalog-pricing、quote-lines。无server/cms/API/迁移改动。

**Interfaces:** 发布上述类型及`parseQuoteV3Create(input: unknown, now: string): QuoteV3CreateIntent`；只校验形状／范围，实际主体／价格／权限由B06/B07解析。客户端不能提交可信快照、derived金额或审核结果。

- [ ] 写测试：有效完整意图规范化、六责任缺项／manual payee／manual execution拒绝、未知字段与访问器／稀疏数组拒绝；quantity 0/10001、坏日期／无偏移、金额意图边界、混币种、错误动作、过大文本拒绝，unknown成本与0不混淆（Q01）。
- [ ] 运行`node --experimental-strip-types --test tests/quote-v3-input.test.ts`，Expected：对应导出或输入行为目标RED，不是环境缺失。
- [ ] 实现精确白名单解析，保持无DB/时间全局/浏览器依赖；必要的now由参数传入，不硬编码经营值。第一批不实现其余任务函数。
- [ ] 同命令GREEN，另跑`node --experimental-strip-types --test tests/business.test.ts tests/quote-lines.test.ts tests/catalog-pricing.test.ts`及通用结束步骤。Expected：旧行为不变、check退出0；交付仅纯契约。

### B02：完整存储结构、公开指纹与审核／确认纯协议

**执行拆分：** B01合并后按400行业务源码硬限，将B02顺序分为B02a“冻结合同类型／校验／公开投影／公开指纹”和B02b“员工及客户严格wire、私有摘要、审核集合”。B02a见[独立交接](../../handoffs/shanghai-p2b-frozen-contract.md)；B02b须待用户合并B02a并核main后另开，不叠加PR。整体B02完成需两部分均有证据，不把本子批称作审核／确认协议已实现。

**2026-12-09接续状态：** PR216合并main5956444及run1106五作业成功已核；B02b在codex/shanghai-p2b-protocol接续，严格wire／四集合／私有bundle与摘要已实现，类型在统一所有权文件补齐。详见[B02b交接](../../handoffs/shanghai-p2b-protocol.md)。两子批覆盖本节纯协议；本批独立复核和精确SHA CI另核，无运行时接线，B03仍待用户合并和main CI。

**Files:** Create `src/lib/quote-v3-contract.ts`、`src/lib/quote-v3-protocol.ts`、`tests/quote-v3-contract.test.ts`、`tests/quote-v3-protocol.test.ts`；消费B01类型。

**Interfaces:** `validateQuoteV3Stored(value: unknown): QuoteV3Stored`、`projectQuoteV3Public(quote): QuoteV3Public`、`quoteContractFingerprintV3(quote): string`；`parseQuoteV3StaffCommand(input, now): QuoteV3StaffCommand`、`parseQuoteV3Confirm(input): QuoteV3ConfirmIntent`、`requiredQuoteV3ReviewSets(bundle)`和严格集合匹配；`quoteV3PrivateDigest(bundle)`只在quote-private-intent-v3域生成私有摘要。对象规范键序及域固定为设计§9，不共享旧指纹分支。

- [ ] 写公开／内部两组敏感标记：责任、日期、行顺序、价差customerNote、条款改变影响公开hash；status/updatedAt/私有reason/cost变化不影响；坏行不能flatMap丢失，额外客户字段、七／八字段串轨、集合重复／额外ID拒绝（Q01/Q03/Q06/Q10）。
- [ ] 运行`node --experimental-strip-types --test tests/quote-v3-contract.test.ts tests/quote-v3-protocol.test.ts`确认目标RED，再实现纯规范序列化／投影和协议校验。Expected：合法同义输入hash一致，内部数据从Public对象、错误和hash输入里排除；过期／已履约历史仍可验证读取，不能将创建时的expiresAt>now／预约未来约束错误用于历史投影。成本摘要在另一私有域。
- [ ] 两新文件及`tests/quote-review.test.ts tests/customer-confirm-draft.test.ts tests/customer-legacy-confirm.test.ts` GREEN；通用结束步骤。保存旧1/2指纹与旧槽body固定fixture逐字比较，无新运行入口。

### B03：公开合同／目录引用存储基础

**2026-12-09执行状态：** PR217合并main b955aba及run1111五作业成功已核。codex/shanghai-p2b-storage按实测376行业务源码同批实现公开合同与目录引用，未超400硬限；[独立交接](../../handoffs/shanghai-p2b-storage.md)。存储aggregate已退出0，相关回归／独立复核／精确SHA六作业CI按本批实际回执补齐，不提前开放有权命令。

**Files:** Modify `src/cms/business/collections.ts`、`src/payload.config.ts`及`src/migrations/index.ts`；Create `src/cms/business/quote-v3-collections.ts`、`src/cms/business/quote-v3-trusted.ts`、`src/server/business/quote-v3-storage.ts`、`tests/integration/quote-snapshot-storage.ts`及当批真实编号增量迁移；生成payload-types；注册runner、专用CI作业。

**Interfaces:** 扩展service-quotes的lineFormat上限及可空contractSchema/Fingerprint/terms来源元数据，旧totalMinor仍必填；新增catalog-links及规范化读写辅助。受信storage token只在server模块内流转，通用CRUD/历史/关系和普通LocalAPI拒绝。此批尚无业务调用者，私有全行完整性于B04闭合。

- [ ] 先注册quote-snapshot-storage和隔离fixture，再写RED：新列／表缺失；旧1/2字段和报价原值指纹、范围、格式降级／非法JSON、引用错行、删除／TRUNCATE及普通账号入口拒绝（Q02/Q12）。
- [ ] 实现规范储存和增量约束；**quoteID先于hash确定**：在同一事务以service_quotes真实serial序列nextval预留ID，服务端据此计算hash，再以已安装适配器支持的`p.db.create({collection,customID,data,req})`受信内部路径写入；不全局开启allowIDOnCreate，不相信LocalAPI传data.id会生效。缺事务／非法token／不一致ID拒绝，读回必须匹配。序列回滚留空号不是业务重复成功。
- [ ] 跑`node scripts/test-crm.mjs quote-snapshot-storage`，Expected：空库up、前版虚构副本up、重复migrate及旧数据指纹通过；新ID/hash一致且无公开入口。原价／能力FK RESTRICT，不给客户端开放customID。
- [ ] 专用aggregate及新增CI作业实际通过，旧`npm run test:modules`与迁移／build回归和通用结束步骤通过；未覆盖的B04约束明确保留，不把内部Symbol fixture当可用报价服务。

### B04：私有成本、审核证明、回执与跨行完整性

**B04b接续：** PR219合并main3f3eee0及run1123总流程／六作业成功已核，在codex/shanghai-p2b-evidence-storage补审核证明／回执存储与实际事件／主体／原结果完整绑定；详见[本批交接](../../handoffs/shanghai-p2b-evidence-storage.md)。B05的HMAC服务／原生身份与B08状态机不在本批提前开放，最终复核与CI另核。

**2026-12-09接续状态：** PR218合并main49b7c49及run1116六作业／总流程成功已核；本批按允许的成本／证明回执边界实施B04a，仅私有成本及quote/link/cost提交完整性，详见[独立交接](../../handoffs/shanghai-p2b-cost-storage.md)。B04b证明／回执待用户合并本批并核main后接续，整体B04尚未完成。B05须注意安装版适配器吞掉延迟COMMIT错误，约束预检和独立回执读回不可省略；本批专用CI名称／30分钟按计划对齐。

**Files:** Extend quote-v3-collections/storage；Create `src/cms/business/quote-v3-private-guards.ts`、`tests/integration/quote-snapshot-private.ts`及真实编号迁移；注册子模式quote-snapshot-private及aggregate。

**Interfaces:** 新增cost-snapshots、review-proofs、receipts；每行已知／unknown成本规范化；reviewEvent＋quote及principal＋operationKey唯一；定义／主键／目标与原结果不可改。receipt固定存protocolDomain、principalKind/ID、operationKey、action、case/quote、inputDigest、epoch、result、resultDigest；input/result分别用quote-v3-receipt-input／quote-v3-receipt-result域HMAC，epoch用quote-v3-receipt-epoch，回放须核全部绑定。quote/link/cost跨行完整性使用可延迟约束，在事务结束时验证每个公开lineId恰有同目标引用及成本行；proof/receipt存在时quote不能删除。B03尚无正常格式3写入口；B04迁移前主动扫描已有3，缺必需私有行／来源时应明确拒绝并保留数据等待前向修复，不静默编成本、填0或放过半条记录；该负控必须在前版虚构副本中执行。

- [ ] RED覆盖漏成本行、少／多／错lineId、未知当0、完整成本混币／溢出、proof绑定别的quote/event、receipt改principal、跨team关系、delete/TRUNCATE和非空down拒绝；合法unknown／完整成本／审核事件追加正例（Q02/Q03/Q12）。
- [ ] 实现增量SQL＋受信集合守卫，保持旧costMinor必填表不变；所有行同一req，未提交前可组装但commit不允许半条。缺项不得靠“读时过滤”掩盖。
- [ ] `node scripts/test-crm.mjs quote-snapshot-private`及aggregate GREEN；空库／升级／重复迁移／旧报价成本读回通过，普通REST、关系、历史、LocalAPI拒绝且全表指纹不变；通用结束步骤。超预算在私有成本与证明／回执边界另拆，完整服务必须等全部约束到位。

### B05：完整锁序、门禁、原生客户证明与签名回执基础

**2026-12-10子批收口：** PR220合并main7886511及run1128总流程／6作业成功已核。完整B05原型核心专项已通过，但业务增删实测489行，超400硬限，按“15个边界不承诺15个PR”拆为B05a（完整锁序／门禁／原生证明）和B05b（签名回执／独立提交核实），不压缩或删弱守卫。B05a在codex/shanghai-p2b-core先交付；B05b须用户合并B05a并核main后从新main接续，整体B05尚未完成。未提交的B05b原型仅本机忽略归档，不进入Git或任何运行路径。B05a对COMMIT异常统一unknown并保留原键，不承诺签名核实恢复；B06须等B05b全部闭合。

**Files:** Create `src/server/business/quote-v3-transaction.ts`、`quote-v3-release.ts`、`quote-v3-receipts.ts`、`src/server/customer/quote-v3-auth.ts`、`tests/integration/quote-snapshot-core.ts`及相关纯单测；注册quote-snapshot-core，消费B04存储。

**Interfaces:** `quoteV3Transaction(p, fn)`；`quoteSnapshotReleased(p, req?)`；`authenticateQuoteV3Customer(p, headers)`／`currentQuoteV3Customer(p, principal, req)`；`readQuoteV3Receipt`／`writeQuoteV3Receipt`使用同req和独立HMAC域。返回opaque客户principal，仅私有WeakMap保存真实Cookie来源。

- [ ] RED：完整271→281→283→272可观测，嵌套／缺锁／只读事务写拒绝；伪造客户JSON／复制principal／等锁时注销／换号／停用拒绝，同事务按原Cookie tokenHash重验（Q09/Q10）。
- [ ] RED：正确env但错误实际数据库注释／目录／pool连接串关闭，缺报价目的或runID不符关闭；回执异正文409、坏epoch/HMAC/锚点503，撤权不能回放。迁移失败与COMMIT后独立读回不确定分别记录（Q08/Q12）。
- [ ] 实现上述基础，无报价命令调用者；不改customerSession旧签名、accessTransaction旧锁或customerAccessReleased语义。
- [ ] `node scripts/test-crm.mjs quote-snapshot-core`及旧`customer-access-core`／`customer-access-confirm` GREEN；针对staff当前会话／provider锁回归、aggregate及通用结束步骤通过。

### B06：case绑定选项与精确引用事务内解析

**Files:** Create `src/server/business/quote-v3-catalog.ts`、`quote-v3-parties.ts`、`tests/integration/quote-snapshot-options.ts`；Read或提取共享纯资格逻辑，旧pricing-options外层权限不放宽。注册quote-snapshot-options。

**Interfaces:** `quoteCatalogOptions(p,nativeActor,query)`、`resolveQuoteCatalogInTransaction(p,nativeActor,intent,req)`；校验case当前咨询owner/team/revision、所选price/capability/主体、能力语义／替补摘要、收款名单／allowQuoteCollection；经理独立解析costVersion。只读选项有完整共享锁，写事务内解析不另开／提交事务。

- [ ] RED：运营本人case可选、邻case/team／冒actor拒绝；无任意teamID入口，cost ID/hash/count不泄；另一条能力可用不能替代所选能力、重核／替补／主体变化拒绝（Q03/Q05）。
- [ ] RED：当前未生效即使覆盖未来预约仍拒绝；endsAt=validUntil拒绝；重叠／坏记录／超限失败；manual payee、公司别名伪第三方、代收开关关闭与收款矛盾拒绝（Q04/Q06）。
- [ ] 实现case安全选项、引用规范化和独立私有分支；价格安全字段来自原引用，不接受客户端priceSnapshot。无保存／HTTP入口。
- [ ] `node scripts/test-crm.mjs quote-snapshot-options`、原`catalog-version-options`和`catalog-version-commands` GREEN，记录双连接撤权／能力暂停的真实屏障，aggregate及通用结束步骤通过。

### B07：原子创建报价与旧写封口

**Files:** Create `src/server/business/quote-v3-create.ts`、`quote-v3-legacy-guard.ts`、`quote-v3-service.ts`、`tests/integration/quote-snapshot-commands.ts`；Modify旧business/service的当前授权及原回执后、任何新写前的守卫；旧confirm目标格式判定。注册quote-snapshot-commands。

**Interfaces:** `quoteV3Action(p,nativeActor,raw)`此批仅quote动作成功，其余固定动作503；保存消费B01/B02/B05/B06，写B03/B04全部行；旧281内`assertLegacyCaseWritable`遇已有3则拒新写、合法旧回执可回放。

- [ ] RED：每行引用／成本／event／receipt全齐；任一中间故障全回滚，case.revision原子递增、quote revision唯一、100版限制、缺公开合同零写。COMMIT丢响应重启同键仍原ID/hash，正常退价后保存回放不抓B（Q01/Q02/Q08）。
- [ ] RED：旧格式2发送／stage/withdraw/arrange/AI采纳不能间接改格式3；旧先写／新先写两序均不死锁且拒过期case revision；旧客户入口不能确认3，纯旧case及旧键不变（Q09/Q10）。
- [ ] 实现一次事务解析／保存／回执；普通运营传成本字段即拒，普通运营另存源稿不继承私有成本。旧1/2或AI来源只验证来源/更新时间，不推算新责任或价格。
- [ ] `node scripts/test-crm.mjs quote-snapshot-commands` GREEN；`npm run test:crm`及`npm run test:modules`、既有business/quote回归通过，aggregate及通用结束步骤通过。新写门禁仍关闭，无HTTP UI。

### B08：送审、审核与私有证明

**Files:** Create `src/server/business/quote-v3-review.ts`、`tests/integration/quote-snapshot-review.ts`；Extend v3-service，仅启用submit-review/review；注册quote-snapshot-review。

**Interfaces:** 服务端计算四种required行集合；审核证据以quote-review-v3 HMAC绑定实际event/quote/reviewer、publicFingerprint/privateIntentDigest、决定、例外和确认集合，写review-proofs。现有quote.reviewReason及event只安全锚点，不写原始私有原因。

- [ ] RED：普通自审拒绝；管理员少显式例外／原因拒绝；unknown可送审但批准缺unknown集合拒绝，漏／重／多行拒绝，成本或内部reason改动导致证明不匹配（Q06）。
- [ ] RED：普通运营经报价、event.detail/reason、通知及错误不能看到敏感标记／成本状态；批准时原价、能力、收款门禁或已知成本失效拒绝，退回不改合同（Q03/Q04/Q05）。
- [ ] 实现原子quote审核元数据＋安全event＋私有proof＋回执；send仍503，不复用旧quoteApproval或quoteReviewWithNotices去改新合同。
- [ ] `node scripts/test-crm.mjs quote-snapshot-review`及旧quote-review集成／纯指纹回归GREEN，aggregate及通用结束步骤通过；账号ID差异不写成自然人独立已验。

### B09：发出、撤回与受限阶段变更

**Files:** Create `src/server/business/quote-v3-lifecycle.ts`、`tests/integration/quote-snapshot-lifecycle.ts`；Extend v3-service；注册quote-snapshot-lifecycle。

**Interfaces:** send核公开／私有证明、当前原引用／能力／收款与unknown确认；withdraw及stage仅允许设计中的discovery/quoting/paused/cancelled且复用原状态机。旧1/2历史可supersede但不改冻结内容／原确认；新3之后不能发新2。

- [ ] RED：A保存后退役／到期使发送409且不自动换B；伪reviewStatus不足以发出；代收关闭／cost失效／能力变更拒绝；sent/latest/accepted/resource指针与event/receipt整笔一致（Q06/Q07/Q08）。
- [ ] RED：正常A退役不改已发合同；明确撤回／暂停保留原合同和历史；arrange/in-service/completed对3关闭；发送与旧stage/撤权/退役两序竞争通过（Q07/Q09）。
- [ ] 实现生命周期与安全通知，不发送真实邮件／派单；内部proof始终不返回运营。不同action的原键不可混用。
- [ ] `node scripts/test-crm.mjs quote-snapshot-lifecycle`、旧业务／客户／workflow及完整CRM/modules回归GREEN，aggregate及通用结束步骤通过。

### B10：员工、客户及事件白名单读取

**Files:** Create `src/server/business/quote-v3-projection.ts`、`tests/integration/quote-snapshot-projection.ts`；Modify business/service读取分派、customer/business-projection、lib/business及quote-lines的显式格式分支；注册quote-snapshot-projection。

**Interfaces:** 格式3调用B02 Public投影，返回lineFormat=3及contractFingerprint；旧1/2 DTO键及指纹不变。经理按case独立读取cost/proof，运营无成本字段／计数；事件输出只安全白名单，格式3不能落旧quoteMargin。

- [ ] RED：1/2输出逐字不变；3坏行整份503，不降成基础费用；未发3不进客户列表；分页／总数／关系／错误及通知敏感标记无泄漏（Q03/Q10）。
- [ ] RED：供应商暂停后历史仍按冻结名可读；未知成本显示待核对且总成本/利润无数值，不能复用旧internalCostMinor补0（Q07）。
- [ ] 实现受权SQL先过滤及有界读取，明确成本／私有证明独立权限；未实现新客户写。
- [ ] `node scripts/test-crm.mjs quote-snapshot-projection`及旧`customer-access-business`、quote-read渲染、quote-margin回归GREEN，aggregate及通用结束步骤通过。

### B11：格式3客户确认与持久化回放

**Files:** Create `src/server/customer/quote-v3-confirm.ts`、`tests/integration/quote-snapshot-confirm.ts`、`tests/helpers/quote-v3-confirm-replay-child.ts`；消费B05原Cookie principal及新签名回执；注册quote-snapshot-confirm。

**Interfaces:** `confirmQuoteV3(p,principal,raw)`走新完整锁；严格七／八字段；目标当前view/confirm能力、轨、latest/sent/有效期、updatedAt/hash及精确能力／收款核验。结果保持case/quote和可选duplicate；原确认事件、case及receipt一事务。

- [ ] RED：伪造／复制principal拒绝、等锁时注销／停用／换号拒绝；跨case／轨／权限拒绝；旧入口不能确认3、新入口不降级，旧3/5/6字段及键不变（Q03/Q09/Q10）。
- [ ] RED：正常price退休仍能确认冻结价，原定义坏／能力语义变／代收关闭阻首次确认；合法已确认回放先权限后原结果，不因updatedAt变更重复写；两键并发只一条确认（Q05/Q07/Q08）。
- [ ] 实现同事务原Cookie hash复验、receipt/event绑定及COMMIT后未知恢复；首个确认与原回放分支分离，不把确认当到账／资源落实。
- [ ] `node scripts/test-crm.mjs quote-snapshot-confirm`、旧customer-access-confirm/acceptance及跨进程原键GREEN；记录是真正重启原键，不用重新创建意图替代，aggregate及通用结束步骤通过。

### B12：默认关闭HTTP和真实Native验收

**Files:** Create `src/app/(frontend)/api/business/quotes-v3/route.ts`、`src/app/(frontend)/api/business/customer/quote-v3/route.ts`、`tests/integration/quote-snapshot-http.ts`；Extend runner私有验收项目／受控transport白名单，注册quote-snapshot-http。先读安装版Route Handlers指南。

**Interfaces:** 员工GET resource=options/cost-options严格各自查询键；POST固定v3动作、原生认证及case作用域；客户POST走B11原Cookie principal。员工1000000字节／客户5000字节，展开后再检查，全部no-store；写门禁先于Origin／正文处理。

- [ ] RED：普通环境匿名／各角色、正确env但实际DB身份错误、非法Origin/JSON/超限请求均503/no-store、全表零写；门禁通过后严格401/403/404/409/413及重复查询参数拒绝（Q12）。
- [ ] RED：真实Next start＋原生登录／客户核验在本run随机库完成保存→审核→发送→确认；HTTP提交后丢响应、重启、同键恢复不重复。受控邮件不外发，模拟transport不替此成功证据（Q08/Q10）。
- [ ] 实现路由薄层，只调用现有v3服务；关闭时不加载或操作业务对象，运行身份在事务内再次核。原/api/business及/api/business/customer旧路径仍通过回归。
- [ ] `node scripts/test-crm.mjs quote-snapshot-http`含生产build退出0，旧customer-access-http、catalog-version-http和CRM/modules通过；aggregate及通用结束步骤，保留S01/S02原任务独立证据，不自动销项。

### B13：员工编辑、审核及原键恢复界面

**顺序实施。** B13a 先在已有格式 3 的服务单展示冻结合同，沿用 B10 的公开合同及 B12 门禁；后续依次交付员工原键恢复、另存编辑、审核与发送控件。先前保存的格式 1/2 继续按原协议处理。B13 整体验收仍须覆盖以下写入和浏览器矩阵。[B13a 交接](../../handoffs/shanghai-p2b-staff-read.md)

**B13b 与 B13c。** B13b 交付可在真实浏览器调用的员工原键恢复模块、只读核验及团队绑定回放。B13c 在工作台挂载恢复面板，协调同页冲突写入，之后再接另存、审核及发送控件。[B13b 交接](../../handoffs/shanghai-p2b-staff-recovery.md) · [B13c 交接](../../handoffs/shanghai-p2b-staff-recovery-panel.md)

**B13d 另存编辑。** #236 合并后先在原有格式 3 的费用行上准备新版合同，在当前服务窗口内显式选择价格及执行方。编辑入口与目录参数全量原型已达 453 行，按每批 400 行上限，将费用结构调整、六方责任／收款、主管成本及完整原键保存留给顺序子批。完整写入验收仍按本节要求执行。[B13d 交接](../../handoffs/shanghai-p2b-staff-save-as.md)

**B13e 费用行与目录参数。** 从 #237 合并后的 main 接续。员工可在另存草稿增加、移除费用行，并逐行选择目录产品、动作、单位、服务语言与执行方式。下一批接续六方责任及收款。验收与边界见[独立交接](../../handoffs/shanghai-p2b-quote-line-editor.md)。

**B13f 六方责任与收款。** 格式 3 另存草稿按行填写六项职责、内部依据、收款与代收披露，并预览对客内容。后续接调价与主管成本编辑，再接完整合同原键保存。[独立交接](../../handoffs/shanghai-p2b-quote-parties.md)

**B13g 调价与主管成本。** 逐行准备固定价／起价成交金额、适用条件和独立对客说明，主管显式选择原执行场景的成本版本。下一批接完整合同原键保存。[独立交接](../../handoffs/shanghai-p2b-quote-pricing.md)

**B13h 完整合同原键保存。** 员工在另存编辑器完成全部费用行后，复用 B13b/B13c 的原意图核验、存储与回放。生成新的格式 3 草稿，后续接审核与发送控件。[实施交接](../../handoffs/shanghai-p2b-quote-save.md)

**Files:** Create `src/components/business/quote-v3/Editor.tsx`、`Review.tsx`、`intent.ts`、`recovery.ts`、`tests/quote-v3-staff-recovery.test.ts`、`tests/integration/quote-v3-staff-render.tsx`、`tests/helpers/quote-v3-staff-browser.ts`；Modify `src/components/business/BusinessDesk.tsx`显式格式入口。不改旧QuoteLineParties/QuoteReview契约。

**Interfaces:** `createStaffQuoteV3Recovery(options)`提供submit/check/retry/snapshot/dispose，注入storage/request/原生verify回调和actor/team/case绑定；staff sessionStorage键hua-staff-quote-v3-intent:v1绑定actor/team/case/action/body/key/digest/attempt；只存原意图，不存Cookie／成本定义；B12原生身份和case核验前不显示旧正文。新合同只另存，不自动更新价格。

- [x] RED→GREEN纯恢复：坏槽／拒写闭门、known零写400/409后才允许新意图、unknown不清键、原始body/key字节稳定、cost权限撤下后不回放受保护意图（Q08/Q11）。
- [ ] RED→GREEN真实Chromium：空价格／缺责任仅内存不保存；六项、日期、价差公开与内部说明分别预览；主管unknown集合、自审例外／代收确认；A→B→A、退出／换号／撤权的迟到响应、1440/390与Tab/Enter（Q03/Q06/Q11）。
- [ ] 接UI到B12，普通运营无私有成本／证明视图，转格式3后旧控件关闭并提示新入口；上一步意图未核实时同页冲突写冻结。
- [ ] `node --experimental-strip-types --test tests/quote-v3-staff-recovery.test.ts`、`node --import tsx tests/integration/quote-v3-staff-render.tsx`及`node scripts/test-crm.mjs quote-snapshot-http`浏览器用例GREEN；旧业务中心／报价模板／复制／AI来源回归、check和通用结束步骤。超预算在编辑、审核、恢复控件边界拆，不删原键测试。

#### Task 13i：格式 3 员工送审与审核

接 B13h。草稿送审后，主管按冻结费用行核对六方责任、调价、代收及未知成本，明确填写意见后批准或退回。管理员自审须显式确认例外。原键恢复沿用员工报价协议。发送控件由下一批实施。[实施交接](../../handoffs/shanghai-p2b-staff-review.md)

#### Task 13j：格式 3 报价的员工发送控件

接 B13i。员工在已批准草稿上发出指定冻结版本。收讫后读取当前报价状态，明确零写冲突后重新核对，结果未知沿原请求、原键恢复。验证新旧版本状态、当前身份和团队、桌面及窄屏键盘操作。[实施交接](../../handoffs/shanghai-p2b-staff-send.md)

### B14：客户完整展示、双槽协调及确认UI

**Files:** Create `src/components/customer/quote-v3/Read.tsx`、`Confirm.tsx`、`draft.ts`、`recovery.ts`、`coordinator.ts`、`tests/quote-v3-customer-draft.test.ts`、`tests/quote-v3-customer-recovery.test.ts`、`tests/quote-v3-coordinator.test.ts`、`tests/integration/quote-v3-customer-render.tsx`、`tests/helpers/quote-v3-customer-browser.ts`；Modify `src/components/customer/QuoteRead.tsx`、`ScopedPortal.tsx`／`CustomerPortal.tsx`按格式显式挂载。旧v1解析／body生成函数不重写。

**Interfaces:** `quoteV3CustomerDraft(target,key)`／`restoreQuoteV3CustomerDraft(raw)`保持B02严格body；`createQuoteV3CustomerRecovery(options)`提供submit/check/retry/snapshot/dispose，`quoteV3PendingCoordinator(v1,v2)`决定本页冲突冻结；storage键hua-customer-quote-confirm:v2，仅格式3七／八字段body；同页coordinator同时观察旧v1和新v2 pending/unknown。协议不支持时新写闭门；跨页保证限服务端一次性与会话核验，不扩大为全局持久未决锁。

- [x] RED→GREEN纯契约：原指纹及updatedAt绑定、旧槽不迁移、不重序列化未知body；双槽有一未决则同页新意图冻结，存储损坏／清理失败拒绝，明确409重新读取并重新同意（Q10/Q11）。
- [x] 真实HTTP/Chromium：客户完整看到六责任／冻结价再明确确认；重载／双标签并发／晚响应／退出换号撤权／unknown恢复，只一次确认；旧1/2与legacy轨仍可读／原键恢复；1440/390/键盘（Q03/Q07/Q08/Q11）。
- [x] 客户英文控件／中文后台保留，其他已支持语言采用现有locale回退并明确未译控件，不隐藏任何责任／披露；不新增真实邮件登录豁免。
- [x] `node --experimental-strip-types --test tests/quote-v3-customer-draft.test.ts tests/quote-v3-customer-recovery.test.ts tests/quote-v3-coordinator.test.ts`、`node --import tsx tests/integration/quote-v3-customer-render.tsx`及`node scripts/test-crm.mjs quote-snapshot-http` GREEN，完整CRM/modules和相关旧customer UI回归，aggregate及通用结束步骤。实体手机及实际人员另记，不冒充Chromium视口已覆盖。

#### Task 14a：客户只读冻结合同

在分项授权和历史授权门户按格式展示完整公开合同。核对服务单归属、价格、逐行责任、收款、有效期和历史状态，保持格式 1/2 的读取与确认契约。验收包括完整与损坏投影、两种门户、1440/390、键盘与零写入。下一批再接同页双槽协调、原键恢复与确认写控件。[实施交接](../../handoffs/shanghai-p2b-customer-quote-read.md)

#### Task 14b：客户确认原键恢复与同页双槽协调

在两个客户门户恢复格式 3 的原确认，先核实客户、服务单权限及冻结报价，再用原请求和原键重试。同页 v1/v2 互斥，明确冲突须重新读取和同意。首次确认控件接续 B14c。[实施交接](../../handoffs/shanghai-p2b-customer-quote-recovery.md)

#### Task 14c：格式 3 报价首次确认控件

在两个客户入口显示未预选的同意控件。验收冻结合同、冲突后重新读取并同意、双标签并发仅一次业务确认。[实施交接](../../handoffs/shanghai-p2b-customer-quote-confirm.md)

### Task 15：B15 组合验收、升级与收口

本阶段以 [B15 验收记录](../../handoffs/shanghai-p2b-quote-acceptance.md) 核对 Q01–Q12 与延期项。上文分批勾选保留各批编制时的状态。 用户在验收时确认将原运营看板的格式 3 漏计纳入 B15，按可见询盘复核已报价、成交、首次响应和原键重试。

**Files:** Create `tests/integration/quote-snapshot-acceptance.ts`及专用fixture、注册quote-snapshot-acceptance和aggregate；Create本批独立交接／中文小结，串行补公共简短索引。无计划新增业务能力。

**Interfaces:** 在新随机库／前版虚构副本上跑完整Q01–Q12；明确原价、能力及成本正常失效的不同状态处理，保存失败／提交未知／重复确认不混淆。故障只注入测试owned连接／进程。

- [x] 先写组合反例：保存后A退役→发送拒绝→显式B重审→已发B正常退役仍确认；另一case能力变更→确认拒绝→已确认原历史不改；unknown成本主管确认与无私有数据外泄（Q04–Q08）。
- [x] 跑`node scripts/test-crm.mjs quote-snapshot`，Expected：已注册所有子模式无跳过、真实DB/HTTP/Chromium/重启回放成功；空库／前版up／重复迁移／旧原键与历史成本指纹／非空down保护通过（Q12）。
- [x] 运行check、完整CRM后modules、生产build与六作业精确SHA CI；fetch最新main评估组合，确认预算、未完成实体手机／经营项及所有失败记录。若真实失败，先定位并单轮修正，不只重跑掩盖。
- [x] 中文小结核销实际可用范围，Q01–Q12只按证据勾选，S01/S02原项有独立证据才销；用户决定合并。P2c、P3、P4及真实开放继续后置。

## 3. 自检、停止与恢复

设计§1/§2政策→B01/B08；§3–§5模型与私有边界→B01–B04/B10；§6–§7权限／锁／主体→B05–B07/B09/B11；§8生命周期→B08/B09；§9指纹／原键→B02/B05/B07/B11/B13/B14；§10 HTTP/UI→B12–B14；§11迁移→B03/B04/B15；Q01–Q12及六组builder裁量均有上表任务。跨批创建／共享类型由B01发布，其余类型随对应消费批补齐，纯指纹／wire由B02发布，后续不得另定义同名宽松协议。

计划新增的ID预留／适配器customID路径来自本机锁定drizzle create实现，必须在B03真实PG验证；不改全局allowIDOnCreate，也不先保存空hash再绕过不可变规则。专用CI作业是测试预算落点的工程安排，当前未创建；它保留原五项回归，不能以减少旧测试换时间。

停止条件：超过源码预算无安全拆点；出现锁序反转、旧数据／原键改变、私有信息进入Public或event、原引用被静默替换、非run-owned目标、真实外发或格式3被旧客户端降级。保持新入口关闭，保留输入／回执／历史，不删审计、不down非空新表、不覆盖真实库。

本计划已自查规格覆盖、步骤可执行性、类型消费、五个Review Focus和篇幅比例；未开始任何任务。后续执行者仍须逐批核实际代码与已合并基线；本计划是接口约束，不授权把15批一次完成或绕过每批检查／用户合并。
