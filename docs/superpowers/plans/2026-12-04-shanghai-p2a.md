# P2a 三类服务与价格成本版本实施计划草案

> **2026-12-15 补记。** S01 已在目录维护原生 POST 以独立数据库运行注释失配验证，S02 三个目录工作台浏览器场景继续跟踪。P2b 报价冻结及客户确认的本期范围见 [B15 验收对照](../../handoffs/shanghai-p2b-quote-acceptance.md)。

> **2026-12-07收口更新：** PR212已合并至main `893a980872bd205d6adbe30ebdd2f9f2179504b8`。任务3的能力／隐藏存储、任务4的维护事务／批准／退役／内部可用价格查询、任务5的价格维护HTTP／工作台已逐批实现；任务3–5的实际验收、合并CI与延期以[收口对照](../../handoffs/shanghai-p2a-closeout.md)为准。下文保留各批当时的授权范围和复选框，不将旧“未来任务”文字或未同步框当现状。P2b报价接线仍未实现，Task 5最后一项继续未勾选；S01数据库身份不符的独立HTTP反例为待补强。

> **For agentic workers:** 设计批准后使用 superpowers:executing-plans 按任务内联实施；用户已选择内联，不另问执行方式。本轮用户在PR200合并后明确授权P2a1任务1–2；复选框只按实际验证标记，其余未来任务不提前实施。

**Goal:** 为上海三类协助服务提供独立、可核对的能力和售价／预计成本版本，为P2b原子报价快照接线做准备。

**Architecture:** 复用目录contentKey、providers、staff范围、事务审计和既有报价。版本内核先与数据库／UI隔离，再加隐藏集合与受控员工维护；不另建身份、订单、公开市场或财务账。报价与客户确认新协议留P2b，P2a不改变历史报价。

**Tech Stack:** Node24.22.1、TypeScript、Node内置test、Payload3、PostgreSQL15、Next16.4.5；无新增依赖。

**Spec:** [P2a设计](../specs/2026-12-04-shanghai-p2a-design.md)。P2a1任务1–2已获本轮明确实施授权，基线实核PR200合并后的main b47aee2；[本批交接](../../handoffs/shanghai-p2a1-core.md)。任务3–5仍是未来草案，另批核对具体设计与门禁。

## Global Constraints

- 上海、英文用户端／中文后台，保留既有中文内容及URL；不混入跨境电商数据或品牌。
- 普通启动、受限站、生产产品授权／转换保持关闭；不改customerAccessReleased，不把管理员身份或env布尔值当通用放行。
- 不部署、不接真实邮件／支付／服务商、不操作用户库；只由已核归属的runner创建随机虚构库。
- 价格、主体、责任、材料和人员未批准时保持草稿，不把历史试卖价或David技术职责补作经营决定。
- 源码Prettier目标100字符、最长200；不压缩、改检查或移动业务源码规避既有单批400行硬上限，超过预算必须在安全边界拆顺序批。
- 新顺序批只在上一PR由用户合并后从最新origin/main建codex分支；保留worktree、其他文件和原键／原正文，不强推或自动合并。
- PR200仅文档；本批P2a1仅纯内核，代码每批先RED后GREEN，运行check及相关隔离集成，独立中文交接／小结、草稿PR和精确最终SHA CI。

## Review Focus

1. 同一个服务的公开价与私有成本不通过关系、搜索计数、历史或错误互相泄露；任务4、5覆盖。
2. 价格自然到期、退役、能力暂停与旧报价恢复并发，不能静默改历史合同或把旧价用于新单；任务2、4及P2b接线门禁覆盖。
3. 同键重试、不同正文、跨账号恢复及撤权竞态，只有原意图能在仍有权限时返回；任务4、5覆盖。
4. 跨币种、未知成本、舍入和整数溢出不能得出虚假贡献；任务1、2覆盖。
5. 展示许可、专业标签与具体动作／交付日期不一致时不能接单或获得客户资料；任务3、4覆盖。

## 交付边界与下一次实际实施

**本批已确认仅P2a1的任务1–2：纯类型、校验、状态决策和预计成本计算。** 不建表、不接API、不改页面、不开放新功能，先在≤400行业务源码内钉牢输入及版本不变式。产品卡由本设计提供，不新增平行经营值表。

P2a1合并后再逐批详细核对任务3–5的物理结构、事务及UI预算；以下给出必须遵守的接口和验收，不能因本草案包含后续任务就一批全部实施。任务3、4必要时按能力／价格服务拆顺序批，每批更新其精确测试命令及迁移编号；未提供的迁移编号不在本批假造。P2a2仅指受控维护阶段，不承诺恰好一个PR。

## Task 1: 产品映射、版本输入与数值边界（P2a1）

**Files:**

- Create: `src/lib/catalog-pricing.ts`
- Test: `tests/catalog-pricing.test.ts`
- Read only: `src/lib/catalog.ts`、`src/lib/routes.ts`、`src/lib/business.ts`、`src/lib/quote-time.ts`

**Interfaces:**

- `VersionKind = 'price' | 'cost'`；`VersionState = 'draft' | 'review' | 'effective' | 'retired'`。
- `parseVersionCommand(input: unknown): VersionCommand`；区分kind及create-draft/revise-draft/submit/approve/reject/retire；operationKey按现有UUID格式校验，expectedRevision非负安全整数，创建为0且无target，其他命令target为同kind的正整数ID；draft字段按kind白名单，拒绝多余字段及成本进入价格正文。
- `VersionCommand`包含`kind, action, operationKey, expectedRevision, target?, draft?, reason?`；返回新对象，不保留原输入多余键，不读取process.env／时间／数据库。
- `serviceProductMap`只含设计第3节的三个productKey、原category及动作代码；保持arrival／transport路由，不修改serviceSlugs。
- `validateVersionDraft(kind: VersionKind, value: unknown, complete: boolean): VersionDraft`；VersionDraft是区分kind的价格／成本结构，字段和边界严格依设计第4节。一个版本对应单个actionCode＋unit，不做组合引擎；价格按team分组，成本另有scopeRevision及根据交付方式／主体／能力构造的scenarioKey，拒绝客户端直接传scenarioKey。complete=false允许未知值null；complete=true拒绝必需项缺失。时间均转有效UTC ISO，拒绝无偏移的歧义输入／无效日历／start≥end。team／主体／能力引用在本纯函数只做形状检查，真实范围必须由后续服务验证。

- [x] **Step 1: 写失败断言。** 测试“create draft keeps unknown price as null”“price cannot carry cost fields”“unknown product/action rejected”“one version selects exactly one action”“from price requires conditions”“cost scenario and scope reference required”“version input rejects unknown keys”“expiry calendar and offset boundary”“legacy service categories unchanged”。虚构价格10000、币种CNY仅用于测试；不得生成种子或公开常量。
- [x] **Step 2: 运行并确认目标RED。** `node --experimental-strip-types --test tests/catalog-pricing.test.ts`；应因目标导出缺失或对应行为未实现而失败，不能把配置／秘密缺失当行为RED。
- [x] **Step 3: 实现上述纯接口。** 明确draft与complete校验，沿现有币种及金额上限；quantity1–10000、最多30行，总额与乘法结果都校验，不依赖浮点金额。
- [x] **Step 4: 验证GREEN及兼容。** 同专项命令，另运行`node --experimental-strip-types --test tests/catalog.test.ts tests/quote-lines.test.ts tests/quote-templates.test.ts`；旧路径与报价解释完全不变。
- [x] **Step 5: 独立提交任务文件。** 例如`feat(catalog): define service pricing version inputs`；提交前按仓库规范完整check。任务1与2共用首批分支，不因每任务提交另开PR。

## Task 2: 状态决策、有效区间与预计成本（P2a1）

**Files:** Modify `src/lib/catalog-pricing.ts`；Test `tests/catalog-pricing.test.ts`。

**Interfaces:**

- 消费任务1的类型与完整性校验，不引入Payload／Next依赖。
- `nextVersionState(state: VersionState, action: VersionCommand['action']): VersionState`：仅允许设计第5节状态边；创建由调用者提供新draft；不在这里判角色或实际写库。
- `versionUsable(version: {state,validFrom,validUntil}, now: string): boolean`：只接受已完整合法的版本，区间`from≤now<until`；未来effective尚不可用。
- `versionIntervalsOverlap(a: {validFrom,validUntil}, b: {validFrom,validUntil}): boolean`：半开区间，相邻边界不重叠；同team／产品／动作／币种／单位分组（成本另有scenarioKey）由服务端在锁内判断，不同team不互斥、不透露冲突。
- `estimateCatalogCost(input: CostEstimateInput): CostEstimate`：五阶段minutes/hourlyMinor以及供应价、交通、获客和其他明确费用；返回`{currency,totalMinor:number|null,missing:string[]}`。每阶段`ceil(minutes*hourlyMinor/60)`；included-in-supplier不再次相加，缺必需项totalMinor=null。只计算预计成本，不输出已收、已付或实际利润。

- [x] **Step 1: 写RED。** “approved content cannot be revised”“rejection returns draft”“retired is terminal”“future effective is not usable”“adjacent windows do not overlap”“one unknown component is not zero”“provider inclusive fee not counted twice”“all five labor phases counted”“unsafe multiplication rejects before rounding”。
- [x] **Step 2: 跑专项确认RED。** 使用任务1专项命令，记录实际失败断言。
- [x] **Step 3: 实现四个纯函数。** 1分钟×10000最小单位／小时=167；2分钟=334；五阶段各1分钟=835，明确逐阶段舍入；跨币种拒绝。0合法与null未知保持区别。无实际价格、生效记录或账户初始化。
- [x] **Step 4: GREEN与整批检查。** 专项、任务1兼容测试、`npm run check`；确认git diff没有src/server、src/cms、API、配置或迁移。目标业务源码≤400行；若逼近上限缩减批范围，不改行宽／runner绕过。
- [x] **Step 5: 提交与交付。** 中文小结说明纯内核不等于版本持久化；尽早草稿PR，最终fetch、推送对齐、精确SHA的push及pull_request CI，逐项核对实际结果。用户合并前不启动后续顺序批。

**P2a1停止条件：** 需要改旧报价格式才能通过、测试依赖真实DB／外部服务、或输入／计算规则不能从已评审设计唯一确定，停止该部分并更新具体差异，不静默发明经营值。恢复为只读原行为，新增纯函数无运行入口、无数据回滚。

## Task 3: 隐藏集合、能力资格与增量迁移（后续P2a）

**当前核销：** 能力基础PR202、能力命令PR203、价格／成本隐藏存储PR204已进入main；当前验收与剩余轻微项见[收口对照](../../handoffs/shanghai-p2a-closeout.md)。以下为分批实施时保留的原始范围，不表示这些功能仍全部未开发。

PR202的能力基础按[独立详细计划](2026-12-04-shanghai-p2a2-capabilities.md)及[交接](../../handoffs/shanghai-p2a2-capabilities.md)完成隐藏能力集合／纯资格／增量迁移及拒绝路径。后续角色、锁内重读、原键命令／审计回执由[能力维护计划](2026-12-04-shanghai-capability-commands.md)及[独立交接](../../handoffs/shanghai-capability-commands.md)接续，结果以该批实际证据为准。价格成本隐藏存储由[本批详细计划](2026-12-05-shanghai-version-storage.md)及[独立交接](../../handoffs/shanghai-version-storage.md)接续，结果以该批证据为准；维护授权事务、区间和版本分配仍属任务4，以下整项不提前勾选；详细纯／维护接口以各批设计为准，不把原草案签名当全部已有功能。

**Files（后续批核对后锁定）:** Create `src/cms/catalog-pricing/collections.ts`、`src/server/catalog/capabilities.ts`、`tests/integration/catalog-pricing-migration.ts`、`tests/integration/provider-capabilities.ts`；Modify `src/payload.config.ts`、`src/migrations/index.ts`、生成的`payload-types.ts`，新增当批真实编号迁移；Read `src/cms/collections.ts`、`src/server/provider-review.ts`、`src/server/catalog/eligibility.ts`。

**Interfaces:** `CapabilityCommand`包含operationKey／expectedRevision、subjectType及恰一个staffID/providerID、team／productKey／actionCode及设计第4节能力字段；`CapabilityReceipt={operationKey,id,revision,replayed}`。`providerCapabilityCommand(p, actor, input: unknown): Promise<CapabilityReceipt>`；`capabilityUsable(capability, subject, requestedWindow, region, language)`仅返回判定和非敏感缺项代码，不创建客户授权。subject是最小staff或provider投影，不要求员工另建机构入驻档案。

- [ ] 先补RED：通用REST／历史／关系绕过拒绝；跨团队ID不可见；action不匹配、交付期越过validUntil、复核过期、暂停合作、仅publicApproved均不能接；无公开许可但内部合格仍可选；员工active／team及能力分别重核，专业与协调动作不能互代，主管不获人事敏感字段，原家政行为不变。
- [ ] 依设计第4节创建隐藏集合及约束；默认无真实seed，不改旧表数据。产品与能力权限、删除限制及反向关系按服务端执行，外部机构没有自行核实或接客户资料能力。
- [ ] 在现有provider审核锁序`726271→726281`中重读staff/provider，再核范围和资格；写入／审计／回执整体提交。没有资格附件上传或下载，不在锁内联网核验。
- [ ] 在当批专用随机库跑空库up→前版虚构副本up→重复迁移运行器→旧内容／报价读回，核数据指纹，禁止破坏性down。注册隔离runner模式及CI，不把现有直连集成测试对未知DATABASE_URL运行。
- [ ] check、权限／catalog／provider回归通过后逐批交接和PR；真实HTTP能力写入只在该批另行明确的受控环境门禁验收。失败不生成有效能力或半条审计。

## Task 4: 价格／成本版本事务服务（后续P2a）

**当前核销：** PR205草稿事务、PR206维护读取、PR207退役、PR209批准门禁及PR211内部可用价格查询已进入main；当前证据见[收口对照](../../handoffs/shanghai-p2a-closeout.md)。以下“批准／退役／UI仍后续”等为各批当时边界，已由后续对应批接续；经营事实、P2b接线与继承延期不因此核销。

2026-12-05用户确认后，按[任务4A详细计划](2026-12-05-shanghai-version-commands.md)和[独立交接](../../handoffs/shanghai-version-commands.md)先接续四动作草稿事务与原键回执，草稿PR205。仍以该批实际测试／最终SHA CI为准；批准／退役、经营证据及当前可售资格／区间、安全分页读取属任务4后续批，任务5 UI和P2b仍未实施。本项完整勾选须等后续契约全部验收，不能把内部review当正式批准。

PR205实际合并9e2576f后，按[任务4B维护读取计划](2026-12-05-shanghai-version-read.md)、[设计](../specs/2026-12-05-shanghai-version-read-design.md)及[独立交接](../../handoffs/shanghai-version-read.md)接续，草稿PR206。仅当前管理员／本team主管的price/cost独立维护分页，SQL范围、规范DTO及只读共享锁；不是运营可用选价。批准／退役、经营证据、资格／区间仍后续，任务4整项与任务5、P2b不提前勾选，结果以该批实际测试与精确SHA CI为准。

PR206实际合并71c1239后，按[任务4C退役计划](2026-12-05-shanghai-version-retire.md)、[设计](../specs/2026-12-05-shanghai-version-retire-design.md)及[独立交接](../../handoffs/shanghai-version-retire.md)接续，草稿PR207。仅原命令的原生显式退役、增量SQL动作CHECK及原键原子回执；旧报价/原审核不变，approve仍503，经营证据/资格/区间/运营选价及UI/P2b仍后续。任务4整项不提前勾选，最终以该批实际证据核销。

**Files:** Create `src/server/catalog/pricing.ts`、`src/server/catalog/pricing-read.ts`、`tests/integration/catalog-pricing.ts`；Modify任务3集合及迁移（需要时）、`scripts/test-crm.mjs`和相应CI注册；Test `tests/catalog-pricing.test.ts`及权限专项。

**Interfaces:** 消费任务1–2；`catalogVersionCommand(p, actor, input: unknown): Promise<VersionReceipt>`，Receipt=`{operationKey,kind,id,revision,state,replayed}`；`catalogVersionRead(p, actor, input: unknown): Promise<VersionPage>`，Page=`{docs,totalDocs,page,hasNextPage}`，页长默认20、范围1–50，稳定id排序。price／cost分别列白名单，公开价格数据不含成本ID或指纹。

- [ ] RED覆盖：create／submit／approve／reject／retire；普通自审拒绝；无经营批准不能正式生效；同team并发相邻／重叠区间，不同team可并行且不泄冲突；同动作不同供应成本scenario并行；草稿完整度／scopeRevision不匹配；创建／审计中间故障整笔回滚；同键原回执、异正文409、跨账号拒绝；切团队／停职和退役的真实双连接屏障竞争。
- [ ] 先按现有锁序取得锁→当前身份重读→范围→原回执→版本与区间校验→写／审计／回执。独立price／cost读取；不从关系自动populate成本，不用列表后过滤伪造count。不引入P3实际费用账。
- [ ] 售价审核与成本审核分别进行。管理员自审例外未获设计批准时禁用；不可用资格不因价格通过而放行。自审是否启用不能由实现者临时猜测。
- [ ] 全部集成在runner新建虚构库，注册并实际运行新增模式；`npm run check`、`npm run test:crm`、`npm run test:modules`及business／catalog／权限回归。命令参数须在当批先注册再运行，不伪称本计划当前已有新runner模式。
- [ ] 跨进程原回执、停用／撤权仍不泄资料、重试不重复写通过后交付；本阶段尚无普通产品写路由或客户入口，不能声称可售价格已开放。

## Task 5: 受控员工维护与P2b交接（后续P2a2）

**Files（当批详细设计补齐现有业务中心挂载点）:** Create `src/components/catalog-pricing/VersionEditor.tsx`、`src/app/(frontend)/api/business/catalog-versions/route.ts`、`tests/integration/catalog-pricing-http.ts`；Modify现有业务中心导航的确切文件须先核对，未核对不直接实施。先读安装版Next guide，禁止照旧API知识猜路由。

**Interfaces:** 只消费任务4投影和原键命令；UI不自定范围／价格，不绕过服务端；目标、账号及父会话代次隔离迟到响应。普通HTTP写默认503，仅经本批设计确认的runner虚构环境允许指定验收；新门禁列精确环境、实际连接／库归属与负控，不修改customer授权门禁。

- [x] 先真实HTTP RED：普通启动／托管／生产拒绝且零写入；成本不可读角色／跨团队／关系／历史／搜索计数／伪造字段拒绝；精确随机虚构环境成功，提交成功丢响应后原键恢复。证据见本任务独立交接及PR #212。
- [x] 原生浏览器已验：pending／unknown保原正文原键、同对象冻结；同一管理员团队A→B→A迟到响应隔离、1440／390及键盘操作。传输模拟只证明界面，不替真实HTTP成功。
- [ ] S02补强：退出／换账号／撤权后再释放旧响应的三个工作台独立浏览器场景；停职GET拒绝不替代界面迟到响应证据。详见[收口交接](../../handoffs/shanghai-p2a-closeout.md)。
- [x] 页面区分“草稿”“已生效但未到可用时间”“待经营批准”“历史版本”；不显示“已可接单／已收款／保办成功”，不自动发布价格或客户材料入口。
- [x] check／类型／build／迁移／HTTP／权限／相关CRM/modules全过，一次复核按技能单轮修正，中文交接明确延期；实现SHA两套CI实核成功，不部署、不自动合并。
- [ ] P2b交接：首次保存新报价版本时冻结价格＋范围＋六方责任＋条款并进入审核／确认指纹，成本私有；审核和发送重核原引用，A到期／退役时须显式另存B及重审，不静默调价；已发报价按冻结价／自身有效期，能力实时重核；旧lineFormat1／2、原键和历史确认不变。两锁在报价事务入口按726271→726281取，禁止进入旧businessTransaction后逆序取锁。P2b详细设计批准前不改报价协议。

## 迁移、人工验收与停止／恢复

任务1–2无迁移、env、DB、HTTP或公开行为变化。PR200仅文档，本批P2a1增加纯库及测试，不注册运行入口。任务3以后只增量建表，保留旧contentKey／URL／报价与provider状态；不能把catalog.price.amount灌成正式售价或把旧成本灌成已支付。

每批记录实际迁移编号、前后schema、虚构库归属、相同原键结果、失败回滚和历史指纹。普通测试不得借真实邮件／供应商验证资格；官方资格和具体营业责任由B项经营核实记录，技术测试只验证门禁。

人工卡：选择一张未填金额的服务卡→仍草稿；填虚构版本→独立审阅→未来生效不可选→到时可选→同键丢响应恢复→暂停资格禁止新单→旧历史仍同值。两角色和跨团队卡必须由独立虚构账号验收；实际人员／实体手机验收另记未完成。

发现权限、金额、旧报价或恢复不一致，停止新维护和选择，保留历史与原回执，不清键、不硬回滚或删审计。新结构有数据后不做破坏性down；代码回退须可读新增结构并保留未知请求，真实恢复仍需B0–B5／R1另批批准。本计划不等于受限站、真实收付款或营业放行。

## 计划自检

设计第2–3节→任务1／3；第4–5节→任务1／2／3／4；第6–7节→任务3／4／5；第8–9节→迁移／恢复及P2b交接。五项Review Focus各有明确测试归属。价格／成本模型同名接口由任务1提供，后续只消费，不在不同任务中重新定义字段。任务3–5含后续批待核对的挂载／迁移点，明确不是首批可直接执行任务；不以草案代替它们各批详细设计。
