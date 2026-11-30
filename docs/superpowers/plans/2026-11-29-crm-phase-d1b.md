# CRM D1b 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans，逐任务完成 RED→GREEN；用户另选子代理方式时使用 superpowers:subagent-driven-development。B1已合并；B2因实际501行拆为B2a/B2b，B1/B2a/B2b/B3a已合并；B3b本批验收完成，D1c/d后置，产品授权仍关闭。

**Goal:** 逐账户预检与转换旧授权，并为新轨接入服务单读取和报价确认。
**Architecture:** 只读预检不保存pending；apply在同一事务复算完整基线。产品转换wrapper到D4之前一直拒绝。
**Tech Stack:** Node24.22.1 / Next16.4.5 / Payload3.92.0 / PostgreSQL15 / TypeScript。
**Spec:** `docs/superpowers/specs/2026-11-29-crm-phase-d1-design.md`。

## Global Constraints

完整继承[总计划](2026-11-29-crm-phase-d1.md)的约束、私表模型、接口、锁序、预算和交付门槛。
只操作隔离CRM随机库，原演示／真实库不操作，无新依赖、真实邮件、费用、部署或自动合并。
测试、迁移、接口以下列精确路径为准；生成类型为根目录 `payload-types.ts`。
每个 Task 为一个顺序PR，前批合并后从最新main建下一分支；预算超400再拆，不能合并越界。

## Review Focus

1. 旧关系没有revision：B1 用updatedAt和规范源字段摘要，不能发明旧字段。
2. 预检后新增服务单：B2 409全零写，不悄悄纳入新权限。
3. 原verificationReason不是代表权限证据：B2不生成confirm；有历史确认也不自动续权。
4. 撤销来源后映射凭据仍应有效：B2覆盖核验检查不可变来源归属，不要求来源继续active。
5. 旧API不能回退扩权：B3 每账户只一轨，已转换新业务默认不可见。

### Task B1：账户预检（独立PR，预算320）

**Files:** Create `src/server/customer/access-preview.ts`、`tests/integration/customer-access-preview.ts`；
Modify `src/server/customer/access-types.ts`、`scripts/test-crm.mjs`。

**Interfaces:**

- Consumes: `accessTransaction`、`currentAccessStaff`、`accessTrack`、A1 PageQuery及strict decoder。
- Produces: `previewCustomerCutover(p:Payload, actor:StaffAccessActor, customerID:number):Promise<CutoverPreview>`。
- `CutoverPreview={customerID:number; expectedTrack:"legacy"; baselineDigest:string; asOf:string; links:LegacyCoverage[]; cases:number[]; reviewCases:number[]; blocked:CutoverBlock[]}`。
- `LegacyCoverage={legacyLinkID:number; sourceDigest:string; inquiryID:number; caseIDs:number[]; conversationID:number|null; messageState:"available"|"unavailable"}`。
- `CutoverBlock={code:"inactive-account"|"invalid-source"|"capacity"|"track-conflict"; referenceID:number|null}`，仅管理员返回。
- `readCutoverBaseline(p:Payload, customerID:number, req:TxReq):Promise<CutoverPreview>`为事务内复用，不包含新事务或写入。

- [x] **Step 1 写RED**：0关系／100关系／200服务单允许；101／201完整阻断且不截断。两旧关系同单去重；坏引用、不活跃客户、已转换标明阻断；多咨询会话标unavailable但不阻断。全表指纹与审计队列零写。
- [x] **Step 2 运行RED**：新增mode后`node scripts/test-crm.mjs customer-access-preview`，接口不存在失败。
- [x] **Step 3 实现预检和完整摘要**：只允许现职管理员；READ ONLY事务同锁验证身份。baselineDigest为SHA256规范JSON，按ID排序，含账户ID／active／verifiedAt／updatedAt、全部活动旧关联ID／updatedAt／完整来源字段、当前派生单ID／inquiry／updatedAt、会话全部inquiryLinks原值。asOf不进入digest；坏行整次blocked，不能catch当空。
- [x] **Step 4 规范化与页面不截断测试**：遍历底层分页收集101／201个探针后整次拒绝；会话无消息扫描、不返回消息内容；仅管理员可预检，客户ID猜测无越权信息。并发只读预检全表不变。
- [x] **Step 5 GREEN并提交**：`node scripts/test-crm.mjs customer-access-preview`和`npm run check`退出0，提交`feat(customer): preview complete legacy access cutovers`，按总门槛交付。

### Task B2a：转换基础契约、锁协议与历史覆盖核验（独立PR，实际290）

完整B2实际草稿501>400，按总约束拆分；本批不提供转换应用/回执写入，产品开关仍false。

**Files:** `access-cutover-input.ts`、`access-coverage.ts`、`access-types.ts`、`access-transaction.ts`、`access-preview.ts`、`access-read.ts`（均server/customer目录）及隔离测试入口。

- [x] 严格JSON命令解析、默认/去重/排序及200确认项上限；DTO供B2b复用。
- [x] 内部cutover模式280→281→283→272，真实后端四锁守卫；旧read/write保持。
- [x] legacyCoverageComplete按旧关系枚举全部来源，核对切换归属与原目标，不要求合法撤销的新来源继续active；共用原来源快照及marker有效性。
- [x] 真实PG反例、锁竞争、零写与历史覆盖；最终check/完整CRM/modules通过。单次复核两重要修正RED→GREEN。
- [x] B2b已补内部JS稀疏confirmations数组严格遍历，真实RED→GREEN；HTTP JSON路径无空位。

**交接：** [B2a小结](../../crm-d1b-cutover-foundation-summary.md)，精确提交/草稿PR/CI见PR回执；本批用户合并后才从最新main实施B2b。原完整B2开发草稿仅忽略目录保留，不能冒充已交付。

### Task B2b：转换原子应用与覆盖凭据（独立PR，原完整B2估算360需扣除已交B2a）

**Files:** Create `src/server/customer/access-cutover.ts`、`tests/integration/customer-access-cutover.ts`；
Modify `access-cutover-input.ts`、`access-preview.ts`、`src/lib/customer-access.ts`、`scripts/test-crm.mjs`；复用B2a DTO，无重复契约。

**Interfaces:**

- Consumes: B1 `readCutoverBaseline`、A2内核／回执、B2a `parseCutoverCommand`／`assertCutoverTransaction`／`legacyCoverageComplete`；当前产品release=false。先修稀疏数组轻微项，不复制旧解析器；沿cutover模式280→281→283→272。
- `CutoverCommand={action:"apply-cutover";operationKey:string;expectedActorID:number;customerID:number;baselineDigest:string;reason:string;confirmations:{caseID:number;evidence:string}[]}`，确认列表默认空，最多200且去重。
- `CutoverReceipt={customerID:number;cutoverID:number;revision:number;importedViews:number;confirmedCases:number;reviewCases:number[];replayed:boolean}`。
- Produces `applyCustomerCutover(p:Payload,actor:StaffAccessActor,raw:unknown):Promise<CutoverReceipt>`（产品wrapper关闭）；
  `applyCutoverWithinTransaction(p:Payload,staff:NonNullable<Staff>,input:CutoverCommand,req:TxReq):Promise<Omit<CutoverReceipt,"replayed">>`。
- `legacyCoverageComplete(p:Payload,legacyLinkID:number,req:TxReq):Promise<boolean>`验证原活动源规范摘要、账户cutover、coverage所有来源归属；新追加服务单不改变历史覆盖结果。

- [x] **Step 1 写RED**：旧账户／会话／报价／确认时间指纹保持；每旧关联咨询及当时派生单建立legacy-import view；无证据confirm=0且reviewCases完整；同单多旧来源不会重复槽。多咨询会话消息仍不可见。
- [x] **Step 2 运行RED**：`node scripts/test-crm.mjs customer-access-cutover`确认缺应用接口失败。
- [x] **Step 3 实现转换事务**：验证管理员后复算B1摘要，摘要不符或blocked则409零写。先建cutover供来源FK，建立view和输入逐单明确确认来源；确认项必须属于快照case集合。reviewCases仅记录缺证据的当前单，后续补证不改历史快照。coverage每项保存原LegacyCoverage及`sourceIDs:number[]`，全为空旧关系也可创建import标记。
- [x] **Step 4 实现原子回执与覆盖核验**：cutover／来源／槽／audit／receipt同事务，任何写失败全回滚。coverage验证不可变来源归属及其原目标；后续合法撤销source不破坏覆盖、旧源字段漂移则恢复阻断。未覆盖另一旧轨账户不可被本次转换豁免。
- [x] **Step 5 竞争与恢复测试**：预检后增加／撤销关系、修改账户或派生单409；两个相同key只一次、异key同baseline一胜一409；吞COMMIT／丢结果新进程原键找实际结果；失权不回放；down有历史拒绝。产品apply仍503，fixture通过原guard调用事务内函数，不能新增公开绕过参数。
- [x] **Step 6 GREEN并提交**：本mode、`npm run check`及完整`npm run test:crm`退出0，提交`feat(customer): import scoped legacy grants atomically`，不把fixture的成功当产品切换已开放。

### Task B3a：安全读取与旧咨询权限边界（独立PR，实际264）

完整B3草稿业务/注册472>400，按总约束拆分；本批只交付读取，确认实现草稿仅忽略目录保留，未交付。

**Files:** `src/server/customer/business-projection.ts`、customer/business两个service、business/customer route、测试入口及隔离夹具。
**Interfaces:** 保留原B3 `AccessCaseView` / `AccessQuoteView` / `readAccessCases` / `readAccessQuotes`；共用原PageQuery、accessTrack、currentAccessCustomer、hasBusinessCapability及publicQuote。服务层返回旧{cases}或新AccessPage联合类型，旧轨测试明确缩窄并深等原契约。

- [x] 缺投影接口RED→GREEN；新轨咨询view不继承服务单，指定单view与确认能力分离，安全字段及未确认安排隐藏。
- [x] 真实PG101服务单/101报价完整分页、撤权后过滤总数、底层cap=1、存储异常503、旧轨深等、旧active不补权。
- [x] 严格resource/caseID/page/limit与重复/未知参数；caseID指数拼写反例404→400 RED→GREEN。
- [x] 新轨customerOwnsInquiry/customerLinkedInquiries仅消费新inquiry view且必须真实客户会话；邮件无会话适配仍留C1/C2。
- [x] 真实PG等锁撤view、退出、停用拒绝，已批准读取先完成；新轨确认503，禁止落入旧确认逻辑。
- [x] 实际HTTP字段/无缓存/查询/身份/新轨确认拒绝、check/完整CRM/modules及单次整批复核通过；草稿PR154已建立，精确最终提交CI以PR回执实核。

**B3b衔接（现已完成）：** PR154合并后已从最新main接入严格确认；B3a读取复用，本批B3b步骤完成。产品仍未开放，D1c/d后置。

### Task B3b：服务单读取及报价确认接入（独立PR，预算360）

**Files:** Create `src/server/customer/business-confirm.ts`、`tests/integration/customer-access-confirm.ts`及专用helpers；Modify原business/service、business-projection重导出、现有CRM/HTTP测试和runner；B3a读取及HTTP安全边界复用。

**Interfaces:**

- `AccessCaseView`固定为 `{id,inquiryReference,title,stage,revision,customerSummary,scheduledAt,publicArrangement,latestQuote,capabilities:{view:true,confirmQuote:boolean}}`；属性类型沿实际ServiceCase/既有公开报价，不复制内部字段。
- Produces `readAccessCases(p:Payload,customer:CustomerIdentity,query:PageQuery):Promise<AccessPage<AccessCaseView>>`；
  `AccessQuoteView=ReturnType<typeof publicQuote>&{updatedAt:string}`；
  `readAccessQuotes(p:Payload,customer:CustomerIdentity,caseID:number,query:PageQuery):Promise<AccessPage<AccessQuoteView>>`。
- `AccessConfirmInput={action:"confirm";quote:number;key:string;expectedCustomerID:number;expectedQuoteUpdatedAt:string}`；
  `confirmAccessQuote(p:Payload,customer:CustomerIdentity,input:AccessConfirmInput):Promise<{case:number;quote:number;duplicate?:boolean}>`。
- GET `?resource=cases&page=1&limit=25` 或 `resource=quotes&caseID=N&page=1&limit=25`；未知／重复参数400；无resource旧轨沿原契约，新轨默认cases；所有响应no-store。

- [x] **Step 1（B3a已交付）写RED**：仅咨询view看不到服务单；仅指定服务单view能看该单／已发报价但不见咨询详情；双联系人能力不同。case/quote均101条跨页无重复遗漏，过滤后计数；错误读取503不能空列表。旧轨完整fixture深等。
- [x] **Step 2 运行RED**：`node scripts/test-crm.mjs customer-access-business`缺接口或旧权限反例失败。
- [x] **Step 3（B3a已交付）接入读取**：保留旧customerBusinessRead的legacy分支，只在accessTrack=v1时调用新投影。仅显示resourceConfirmed后的安排；沿publicQuote并仅额外返回该报价updatedAt，供确认绑定预期版本；排除draft／未sentAt、成本／毛利／审核／证据。关联ID不代替外部咨询内容；列表稳定id排序并以同事务asOf返回。
- [x] **Step 4 接入确认**：按轨道分派；v1在281→283锁后重查真实session／账户／confirm+view及quote版本，expectedCustomerID不等当前客户则403，然后沿原canConfirmQuote等规则。共用原service-events幂等key和业务写入，正文digest/receipt绑定客户／quote，重复结果不得放宽失权检查；不得另造第二个确认事件。已有legacy key冲突需比对原event，旧成功可核对回放但不生成新确认。
- [x] **Step 5 竞争／HTTP准备测试**：等锁撤confirm或view、退出、停用拒绝零写；撤回／过期／换新版409；成功正文丢失原键仅一次；同键另报价409；员工JWT不能调用客户确认。严格action白名单，新轨缺action／额外字段400，旧客户端确认格式仅legacy保留；service错误不整批吞掉。
      同批收口旧customerOwnsInquiry/customerLinkedInquiries：检测v1后只消费新inquiry view，不以旧active补权；仍需邮件的无会话检查在C1/C2改用专用notificationAccess，不能给客户HTTP加入无会话绕过。
- [x] **Step 6 GREEN并提交**：本mode、`npm run check`、完整CRM（含business/customer/权限与生产HTTP）退出0。提交`feat(customer): scope case reads and quote confirmations`，新轨产品转换仍关闭。

## 阶段B退出条件

- [x] P01/P04–P05/P07–P08/P10–P14/P17/P23的B服务/API相关断言覆盖，原报价审核／对客文案回归保留；跨通知/UI全入口仍由D1c/d最终收口。
- [x] 预检只读、转换完整、无证据不补确认；遗留数据未自动转换；D1c/d未完成不得开放切换。

## B1 交付记录（2026-11-30）

见[一页小结](../../crm-d1b-preview-summary.md)。B1只读预检已实现，check/完整CRM/模块回归通过；单次复核三项重要问题已RED→GREEN。100/101旧关联和100单真实PG验证；200/201单因当前一询盘一单约束采用显式读取响应夹具，非SQL基数验收。业务/注册实际322≤400，产品开关仍false。B2/B3未实施，须用户合并本批后继续；精确提交与CI以草稿PR回执为准。

## B2b 交付记录（2026-11-30）

见[一页小结](../../crm-d1b-apply-summary.md)。业务/注册321≤400；复用B2a契约/守卫/覆盖，原子应用/审计/严格回放、新进程未知提交恢复及完整PG竞态已验收。单次复核三重要项均RED→GREEN，无二次复核；稀疏数组延期项已解决。最终check967/967、lint0/445、完整CRM与modules退出0；本地订阅因demo state缺失未跑。产品开关false，B3待本批用户合并；精确SHA/PR/CI见PR回执。

B3a单次整批复核三重要及一升等参数兼容项已一轮真实PG RED→GREEN，暂无延期轻微项；最终完整回归与精确提交CI以交付回执为准。

B3a最终单轮修正后check967/967、lint0错误/445既有警告、1057源码行长无例外；完整CRM（build/154页面/实际HTTP）及modules退出0。业务/注册264≤400，无二次复核；最终提交对应CI见PR154回执。B3b已只补原任务中的确认/重试/竞争部分，复用B3a读取，不重做已合并批次。

B3b当前业务/注册328≤400。单次复核1严重/2重要均已有PG及HTTP RED，集中修正PG GREEN；最终全套回归和精确提交CI待实核，不重复复核。Step6已完成，最终精确提交CI另见PR155回执，D1c/d通知/消息/UI及统一开放门禁继续后置。

## B3b最终本地交付（2026-11-30）

单次复核1严重/2重要均PG及HTTP RED→GREEN，无二次复核；计划状态轻微项已更新。最终check967/967、完整CRM及modules退出0，业务/注册328≤400。B范围矩阵：P01/P04–P05为会话/双客户/查看者/未知对象；P07–P08为投影/私表/严格正文；P10–P14为失权回放/查看确认分离/新版本/旧源覆盖/真实竞争；P17沿business/quote-lines/permissions；P23为五处写失败及全表/队列指纹。D1c/d通知/消息/UI及统一放行继续后置，release=false。精确最终提交CI见PR155回执，不预填云端通过。
