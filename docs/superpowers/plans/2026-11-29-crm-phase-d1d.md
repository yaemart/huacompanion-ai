# CRM D1d 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans，逐任务完成 RED→GREEN；用户另选子代理方式时使用 superpowers:subagent-driven-development。Task D1已合并；D2a已实施并通过本地完整验证；D2b1已修复五重要并通过本地完整验证，精确CI见PR160回执；D2b2本地验收通过、复核及CI见本批PR；D3a/b/D4未执行。

**Goal:** 完成分页投影、CRM收权与双方界面，再在隔离本地环境统一放行和验收。
**Architecture:** 分离员工派权与客户确认；保持单一操作冻结和原键恢复，最终批前不能产品转换。
**Tech Stack:** Node24.22.1 / Next16.4.5 / Payload3.92.0 / PostgreSQL15 / TypeScript。
**Spec:** `docs/superpowers/specs/2026-11-29-crm-phase-d1-design.md`。

## Global Constraints

完整继承[总计划](2026-11-29-crm-phase-d1.md)的约束、私表模型、接口、锁序、预算和交付门槛。
只操作隔离CRM随机库，原演示／真实库不操作，无新依赖、真实邮件、费用、部署或自动合并。
每个 Task 为独立顺序PR；前批合并后从最新main建立下一分支，产品切换到D4前一直关闭。

## Review Focus

1. 共享会话只过滤public不足以隔离：D1检查全部inquiryLinks，不解锁多咨询会话。
2. CRM解除后legacy-import保留：D2显示实际剩余外部访问，旧源覆盖漂移仍阻断。
3. 浏览器换员工／客户后恢复旧请求：D3a/b绑定SSR发起身份，失效清除资料并拒绝回放。
4. 新旧分页响应相互污染：D3b legacy渲染保留，新轨请求序号／身份变化丢弃在途结果。
5. 空旧账户和新账户初始化：D4只有最终放行后native入新轨，不按同邮箱认领旧业务。

### Task D1：咨询、消息和客户聚合投影（独立PR，预算350）

**Files:** Create `src/server/customer/access-projection.ts`、`tests/integration/customer-access-projections.ts`；
Modify `src/server/customer/service.ts`、`src/app/(frontend)/api/customer/route.ts`、`src/server/customer/access-types.ts`、`scripts/test-crm.mjs`。

**Interfaces:**

- `AccessInquiryView={id:number;reference:string;status:string;stage:string;messageState:"available"|"unavailable"|"none"}`。
- `AccessMessageView={id:number;text:string;author:string;createdAt:string}`。
- `readAccessInquiries(p:Payload,customer:CustomerIdentity,query:PageQuery):Promise<AccessPage<AccessInquiryView>>`。
- `readAccessMessages(p:Payload,customer:CustomerIdentity,inquiryID:number,query:PageQuery):Promise<AccessPage<AccessMessageView>>`，共享会话抛409“历史会话暂不可展示，请联系工作人员”，不返回消息数。
- GET `/api/customer`继续返回登录状态及track；v1显式resource=inquiries/messages/notifications；messages要求inquiryID，其他resource禁止该字段。缺resource只返回认证摘要，不自动一次嵌入全部列表；legacy沿旧响应。
- v1认证摘要明确 `{available:boolean,authenticated:true,track:"v1",customerID:number,email:string}`；未登录仍原authenticated:false且不带客户ID／邮箱，不读业务列表。

- [x] **Step 1 写RED**：单有效咨询会话public可见internal不可见；多咨询／重复模糊关联／已删除引用／不存在编号均unavailable且无消息或数量。只有case view不能读咨询或会话；关系修改后原页不能继续看消息。
- [x] **Step 2 运行RED**：新增mode并运行`node scripts/test-crm.mjs customer-access-projections`，旧实现泄露／截断反例失败。
- [x] **Step 3 实现投影**：基于完整关系原值校验恰好一条inquiryLink且解析为当前同一咨询，不能先过滤失效链接后把混合会话当单一。旧源中conversation指针仅定位消息候选，不作为新授权证明。无会话显示none。所有序列先授权过滤再计数／分页；消息稳定createdAt,id，其他id，默认25最大100。
- [x] **Step 4 客户GET/已读接入**：新轨委托本批与C1接口，no-store、严格query和原session同源契约；旧轨保留。v1未知resource/action拒绝；通知已读只用C1。查询失败503，无权限404，未登录401；不能catch一切再显示无业务。
- [x] **Step 5 GREEN提交**：101咨询／201消息／101通知跨页无遗漏，隐藏字段缺失断言，读取全表零写；本mode、`npm run check`、完整CRM及modules，提交`feat(customer): paginate safe scoped portal projections`。

### Task D2：CRM依赖收权及旧API收口（拆为D2a/D2b顺序PR）

D2 按格式化后的实际草稿（新路由前407行）拆为 D2a 与 D2b 顺序独立PR；不压缩源码或省略回执校验绕预算。D2a 做 CRM 精确撤权、覆盖校验及旧入口收口；D2b 做新授权API、员工来源分页和导入来源撤销。D3/D4须等D2b合并。完整未验证草稿仅.local/crm-d1d-crm-draft。

**Files:** Create `src/server/customer/access-crm.ts`、`src/app/(frontend)/api/customer/access/route.ts`、`tests/integration/customer-access-crm.ts`；
Modify `src/server/crm/links.ts`、`src/server/crm/service.ts`、`src/app/(frontend)/api/customer/links/route.ts`、`src/server/customer/service.ts`、`scripts/test-crm.mjs`。

**Interfaces:**

- `revokeCrmAccessSources(p:Payload,staff:NonNullable<Staff>,linkID:number,linkRevision:number,reason:string,req:TxReq):Promise<{changedCount:number;remainingIndependentAccess:boolean}>`，调用方已持281/283并验证CRM与咨询交集。
- `revokeImportedLinkSources(p:Payload,staff:NonNullable<Staff>,legacyLinkID:number,expectedDigest:string,reason:string,req:TxReq):Promise<GrantReceipt[]>`，只收回该旧源转换来源；replay由外层封套管理。
- POST `/api/customer/access`仅接受GrantCommand或CutoverCommand；管理员预检用GET `?resource=cutover-preview&customerID=N`；员工列表GET `?resource=grants&customerID=N&targetKind=...&targetID=N&page=1&limit=25`。
- `readStaffAccess(p:Payload,actor:StaffAccessActor,customerID:number,target:AccessTarget,query:PageQuery):Promise<AccessPage<StaffGrantView>>`；StaffGrantView为本目标grantID/capability/revision/sourceID/kind/evidence/reason/grantedAt/revokedAt，严禁返回客户其他业务；所有列表先范围后计数。

- [x] **Step 1 写RED**：同能力有crm-link+independent，解链只撤crm-link，view保留；只crm来源则最后view及confirm全收；legacy-import不推定CRM依赖；旧未转换用户仍阻断。已转换旧源合法撤销后覆盖仍成立，坏coverage503／源漂移409零写。
- [x] **Step 2 运行RED**：新增`customer-access-crm`mode并证明原旧active守卫会错误阻断已转换来源或缺新来源撤销。
- [x] **Step 3 同事务接入**：applyInquiryLink原版本检查后调收权；CRM变更／grant来源／audit／原CRM回执原子提交。保留原业务/客户权限和来源修订匹配，禁止反复解链误撤新修订来源；扩展安全CRM回执含remainingIndependentAccess，不返回他人邮箱／证据。
- [x] **Step 4 API与旧入口收口**：新POST严格身份、origin、16KiB、主体绑定、release guard。旧link/revoke仅允许两个动作；legacy保持原逻辑，v1旧link拒绝409并指引新控件，v1旧revoke不执行并提示使用预览确认的撤销来源动作，不能悄悄全撤。新增`ImportedRevokeCommand={action:"revoke-imported-link";customerID:number;legacyLinkID:number;expectedDigest:string;operationKey:string;expectedActorID:number;reason:string}`，扩充POST动作联合及严格解析器，先预览影响再同事务撤销，仅管理员或全部目标均在其范围的员工可执行。
- [x] **Step 5 GREEN提交**：真实logout等待锁HTTP401/403／跨团队拒绝且全零写；CRM审计故障回滚授权及解链；native集合REST/GraphQL/版本/导出/附件均关闭或沿原业务过滤；本mode、check、完整CRM/modules，提交`feat(crm): revoke dependent external access without overreach`。

#### Task D2a：CRM精确撤权与旧入口收口（独立PR）

- 范围：原Step1–3的CRM来源/覆盖校验、原Step4旧link/revoke动作及新轨拒绝、原Step5原生身份竞态/原子回滚/隔离性回归。
- 不实现新 `/api/customer/access`、readStaffAccess 或导入来源命令；这些保留 D2b，不能把本批称作完整D2。
- 验收：CRM+independent保留、最后view级联confirm、精确CRM修订、legacy-import保留、旧轨阻断/转换覆盖/合法撤销后仍覆盖、坏覆盖503/源漂移409零写；旧入口新轨拒绝及原生logout等待锁；审计/回执故障回滚、原键重放；mode/check/完整CRM/modules。

- [x] **D2a本地验收**：专项、check971/971、完整CRM（build154页面/实际HTTP）与modules退出0；六项重要复核问题RED到GREEN，精确CI以PR159实核回执为准。

#### Task D2b：授权API及旧来源定向撤销（前批合并后独立PR）

- 范围：上列新接口、原Step4新API及ImportedRevokeCommand、Step1的导入来源命令回放，以及来源列表分页和跨目标范围/同源/原生身份/封套验证。
- 原D2五步复选框保留为整批验收，待D2b完成后才全部标记。

#### Task D2b1：来源分页、导入预览/定向撤销服务（独立PR）

- 完整D2b格式化草稿422>400，继续拆分；不压缩实现绕预算。
- 严格Grant/Cutover/Imported联合解析、readStaffAccess、previewImportedRevoke、revokeImportedLinkSources及原子回执服务；无HTTP入口，wrapper开关false。
- 预览expectedDigest绑定完整覆盖/版本/来源，首次执行漂移409；原键先当前身份/全目标范围复核，再密封结果回放，不能撤销后授来源。
- [x] 本地check975/975、完整CRM（build154页面/实际HTTP）及modules退出0；单次整批复核、提交/推送/草稿PR及精确CI以本批PR回执为准。

#### Task D2b2：严格员工授权HTTP入口（前批合并后独立PR）

- 承接原Step4新GET/POST（含cutover-preview、grants及导入影响预览），严格参数/同源/16KiB/主体绑定/release guard。
- 补真实HTTP读取、错动作/未登录/跨范围/私表、原生等锁退出及关闭写入口；先不开放产品写入。
- 完整未验证route草稿仅.local/crm-d1d-access-api-draft，不能当作已交付或已测。

- 对外暴露前先修正Imported parser的legacyLinkID标量早校验，补16KiB内深层无效正文400回归，不能递归栈错。

- [x] D2b2本地check976/976、完整CRM/build154/实际HTTP和modules退出0；深层legacyLinkID先校验。业务源码170≤400，独立复核和精确CI见本批PR最终回执。

- 单次复核两重要HTTP RED→GREEN：统一公开404正文、拒绝非空POST query；深层HTTP有效命令夹具和分页说明同步纠正。修正后完整验证退出0，精确CI见PR161回执。

### Task D3a：员工授权与转换界面（按实际草稿拆为D3a1/D3a2顺序PR）

格式化的界面及协议初稿已达472行，尚未包含完整写入恢复，超过业务源码增删400行硬门槛；不压缩或删去校验绕预算。D3a1先交付SSR员工身份、按目标核验客户、轨道分流和来源只读分页；D3a2承接下列原D3a契约的其余部分（转换预检、显式授予/撤销、精确CRM来源、未知提交恢复及同父写入冻结）。D3a2必须等D3a1合并后从最新main开始，实际草稿再超限则继续细分。未验证完整方向草稿仅.local/crm-d1d-staff-ui-draft，D3a整体未完成。

### Task D3a1：员工身份与只读授权入口

- 服务端取当前staff.id传入BusinessDesk和CustomerLink；新UI请求强制带expectedActorID防止SSR后切换员工。GET及旧链接POST可选此字段以保留原调用兼容；lookup新契约要求此字段。
- scoped resolveAccessCustomer使用既有只读三锁事务、锁内原生身份及目标权限，仅返回已验证启用账户的ID/脱敏邮箱/轨道；错误统一404，同源16KiB，门禁false可读且零写。
- 核验后按legacy/v1分流；新轨道只读展示来源和分页，未选择客户不返回资料。旧轨明确咨询编号及现有/未来服务单和报价确认范围；未核验仅保留按邮箱定向撤销，停用账户也可撤销，关联须核验后人工填依据。旧写新增可选expectedCustomerID，在事务内匹配实际邮箱账户，旧调用可省略。
- 401/403、blur/pagehide/visibilitychange清除账户/邮箱/旧轨依据，并终止及忽略迟到lookup；旧控件按清理代次与客户身份重建，更换客户不得复用旧依据。父CustomerLink按staff/case/inquiry身份重建，详情刷新改挂咨询时重新核验。AccessManager通过必需onExpired回调清父资料，只在Client组件间传递。
- 检查及最终交接见crm-d1d-staff-ui-summary.md；D3a2原契约如下，尚未完成的复选框不改成完成。
- Files：CustomerLink、AccessManager、BusinessDesk、business-center/page、access-staff、customer/access和customer/links路由；tests/helpers/customer-access-{lookup,lookup-http,ui-browser}.ts、tests/integration/customer-access-ui-render.tsx；test-crm注册受guard的customer-access-http模式。
- 验收：lookup缺函数RED→GREEN；正式SSR缺组件RED→GREEN；实际HTTP角色/范围/员工绑定/Origin/16KiB/no-store/全表零写、281锁等待原生退出；真实Chromium1440/390/键盘和26来源翻页。check及完整CRM/modules均需通过。
- 整批最终验证命令：`node scripts/test-crm.mjs customer-access-http`；该模式先SSR，再生产build与真实HTTP/浏览器。提交`feat(customer): add scoped staff access lookup and read-only controls`。产品开关false，无新顶级页面。

### Task D3a2a：管理员只读转换预检与纯草稿契约

D3a1已合并为PR162；新BASE为f183b019161a3123f291282c18dfee7561721f5c。实际格式化草稿协议169+恢复控制器164+预检113=446，尚未含父接线和写表单，超过400行硬预算，因此按总计划继续顺序拆分。本批不交付sessionStorage控制器、同父写入冻结或显式授予/撤销表单；原D3a2完整契约保留在下一节，整体不勾完成。

**Files:** 新增`src/components/customer/AccessCutover.tsx`、`access-draft.ts`，修改business-center/page、BusinessDesk、CustomerLink、scripts/test-crm.mjs；新增纯draft单测和cutover SSR，扩展现有真实HTTP/浏览器夹具。

**Interfaces:** SSR传必需administrator:boolean给BusinessDesk，CustomerLink默认false；AccessCutover增加必需onExpired Client回调，清理父账户资料。后台权限仍以当前原生管理员身份为准。AccessDraft及begin/restore/settle/validReceipt为未接线的纯契约，不声称实际浏览器原键恢复。restore另要求当前页面expectedTarget，严格绑定外层目标；回执按原命令精确版本/数量核验，失败200保持unknown。旧关联写busy期间卸载预检并取消在途GET。

- [x] Step 1 RED：缺draft模块、缺cutover组件均真实失败；扩展无效NaN状态测试先RED，修为unknown后GREEN。
- [x] Step 2 GREEN：严格主体/客户/目标/UUID/原正文及16KiB、转换摘要/证据/显式确认、精确回执；pending恢复unknown，401/403清理、unknown遇409不解冻。
- [x] Step 3 只读界面：管理员旧轨显示预检，运营无入口；现有/未来范围、固定来源、共享消息、逐单确认与阻断解释；应用始终禁用，默认无选择。
- [x] Step 4 实际验证：受guard模式先SSR再生产build、真实HTTP和Chromium；运营直接GET403零写，管理员换身份403清资料、换客户忽略迟到预检，1440/390无横向溢出。无真实新写成功声明。
- [x] Step 5 本地交付：修正后check981/981、完整CRM/modules退出0，一次复核四重要RED→GREEN、轻微显示项延期，无二次复核；草稿PR163已建立。最终精确HEAD推送及两套CI/订阅步骤以PR最终实核回执为准，旧89e83ed不作修正头证据。

整批最终验证命令：`node scripts/test-crm.mjs customer-access-http`；另需check及完整CRM/modules。提交`feat(customer): preview legacy cutover and validate access drafts`。产品开关false，无新页面/依赖/迁移；后续D3a2b须本批人工合并后从最新main继续。

### Task D3a2b：恢复内核与统一员工失效清理

BASE aa8263a00fbc4367efa519ef82f3ede04790af7d（PR163已合并）；分支codex/crm-d1d-access-recovery。一次复核六重要安全修正后完整UI已411>400且尚未含父失效，因此本批收敛为恢复内核+既有员工控件失效清理，最终源码297。恢复面板/同父冻结接线归D3a2c，新授权表单仍后续，D3a整体不勾完成。

**Files:** 新增src/components/customer/access-recovery.ts及tests/customer-access-recovery.test.ts；修改BusinessDesk、CustomerLink、既有customer-access-ui-render.tsx及customer-access-ui-browser.ts。无新runner模式、顶级页面或依赖。

**Interfaces:** createAccessRecovery({staffID,storage,request,changed,expired})提供load(target?)、hide、refresh、retry、start(customerID,input)、dispose及snapshot（locked/busy/draft/message）。恢复内核当前未挂载；start的先存储再发送由纯测试验证。CustomerLink新增必需onDenied:()=>void，只在原生401/403调用；原expired保留blur局部清理，父BusinessDesk回调永久撤下旧业务DOM直到刷新登录。

- [x] Step 1 RED：缺内核模块、未可靠保存重试pending、存储变动吞401/403、editing范围未过即解冻、POST404仍显正文、首次错页/空缓存丢键、普通原生拒绝后父DOM残留均观察失败。
- [x] Step 2 GREEN内核：每次POST前可靠保存pending及原body/key；比较不同记录避免覆盖，401/403清页独立于存储I/O且仅删除匹配记录；范围GET期间/失败保持锁定；404响应头即隐藏正文并等重验；同员工冷错页记录只私下持有，空字符串不是缺键，迟到/隐藏/dispose不复活旧状态。
- [x] Step 3 既有界面：核验/来源分页/旧写/预检四路径原生拒绝统一父失效；blur仅局部，SSR回调只跨Client边界。真实浏览器先RED再GREEN，重新载入后才继续操作，不让旧报价/服务单可交互。
- [x] Step 4 本地验收：内核17组，check998/998、lint0/434、1115源码行长无例外；完整CRM（build154/真实HTTP/Chromium1440/390）及modules退出0。六重要集中修正，无二次复核；后批UI按钮就绪/独立子控件inert测试轻微延期。
- [ ] Step 5 最终交付：更新中文交接、最终提交推送/fetch一致、草稿PR164及精确HEAD两套CI/两订阅步骤实核；以PR最终回执为准，不复用旧986eb4e/1d49f10检查。

整批最终验证命令：node scripts/test-crm.mjs customer-access-http；另需npm run check、npm run test:crm、npm run test:modules。产品授权literalfalse，无环境变量/依赖/schema变化，不合并、不部署。

### Task D3a2c：恢复面板与同父冻结接线

PR164已实核合并，从最新origin/main 0faa6309bcaba0962f7c3b283d8b5aa3cf03dc8e建立codex/crm-d1d-recovery-ui，草稿PR165。只交付原服务单恢复面板/同父冻结，不新增grant/revoke/CRM/apply表单或咨询草稿导航，D3a整体未完成。业务/runner289≤400。

**Files:** 新增useAccessRecovery.tsx、恢复SSR及浏览器helper；修改access-recovery.ts、BusinessDesk、BusinessAI、CustomerLink、恢复单测、既有UI/HTTP夹具和test-crm注册。
**Interfaces:** useAccessRecovery(staffID,target,onExpired,parentBusy?)返回locked、canWrite()、acquire()、deny()、panel。acquire同步占用同父客户端写入，返回一次性release；BusinessDesk.act、LegacyCustomerLink.save和BusinessAI.action均参与，重试及复制检查同一当前状态。Client控件新增beginWrite，AI新增onRejected；原生拒绝仍统一撤下父DOM，已卸载实例忽略迟到回调。内核deny复用匹配记录清理，hide作废读/冻结，忙时refresh排队，GET完成时复核缓存及状态。

- [x] Step 1 RED：SSR缺模块、未接线真实浏览器等待失败；后台初始显示证据、普通原生403残留缓存均真实RED。
- [x] Step 2 GREEN：恢复面板在inert外、原目标导航保留，SSR先冻结；act/copy同步守卫，旧onDenied保留并扩展安全清理。
- [x] Step 3 竞态：内核23组、浏览器21组。冷错页返回、editing重试刷新、缓存丢失/替换/异常、迟到JSON、401/403/404、原键、初始隐藏/失焦存储区、旧A-B-A回调、三写互斥及父/AI原生拒绝；独立子控件真实键盘/指针与父合成事件，1440/390、DB指纹不变。
- [x] Step 4 修正后本地验收：check1004/1004（lint0/434，1118行长无例外）、完整CRM/build/实际HTTP与modules退出0。七重要各RED→GREEN集中修正，无二次复核。
- [x] Step 5 交接记录及草稿PR165已建立；最终推送提交、task-done与对应CI实时结果以PR最终实核回执为准，不把初始1de0e3d检查代替修正头。

一次复核0严重/7重要/1轻微；七重要修正依次为缓存完成核对、404取消旧读、忙时前台排队、存储区/焦点区分、旧实例忽略、客户端写互斥、父/AI原生拒绝。轻微状态提示措辞延期，按executing-plans不纳入重要修正轮次。真实产品新写仍503，成功/丢响应用模拟transport并明确标注；D4真实成功验收后续。产品literal false，无依赖/环境变量/schema变化，不合并、不部署。最终整批task-done命令仍为node scripts/test-crm.mjs customer-access-http。

### Task D3a2g：咨询目标与原请求恢复导航

PR168合并已核实，BASE6cadb319dfe52c03dcda73c5538fab586c5d3f53，分支codex/crm-d1d-inquiry-controls。沿已批准D3a补齐咨询入口；仅从当前有权服务单进入其当前所属咨询，不能由URL任意填咨询ID。转换应用仍禁用，D4前不接成功产品写。咨询独立授权不派生服务单、报价确认。

**Files:** 修改BusinessDesk.tsx、business-center/page.tsx、customer-access-ui-browser.ts；新增tests/helpers/customer-inquiry-access-browser.ts；更新交接/进度/本计划及一页小结。
**Interfaces:** BusinessDesk新增initialAccessKind?:"inquiry"|"service-case"（默认服务单），SSR只传可序列化标量；access=inquiry仅选择目标种类，真实咨询ID来自已读取当前服务单。useAccessRecovery及CustomerLink使用同一精确target，key包含kind/id；同父写仍共享互斥。在途写禁止种类切换，未决结果落定后允许返回原目标。恢复专用recoverInquiry只选同员工有效草稿的原咨询，不挂普通授予表单；originalTarget只返回最小目标元数据，原文须真实范围GET通过。导航位于inert外，未知结果可返回原目标；刷新保留种类和服务单定位，不从缓存自动核验客户。

- [x] Step 1 RED：在guarded真实浏览器新增咨询入口断言，观察缺导航失败。用真实lookup/grants断言咨询目标、无confirm、切换清私字段、当前CRM精确源；真实503保存咨询原文/key，切回服务单冻结且隐藏正文，返回咨询/刷新后重试严格同键。晚到lookup不能污染另一目标，真实员工更换403清父DOM/缓存。全部病例逐组数据库指纹不变。
- [x] Step 2 GREEN：最小目标模式/导航/SSR query接线，不扩权限或新顶级页面，不猜咨询ID；改挂咨询使用既有当前view，旧子实例卸载。
- [x] Step 3 验收：npm run check（基线1032/1032）、完整npm run test:crm与npm run test:modules，提交后node scripts/test-crm.mjs customer-access-http；1440/390无横向溢出、原生键盘导航。Expected退出0，业务/runner增删≤400。
- [ ] Step 4 交付：尽早草稿PR，一次fresh整分支复核、重要项单轮RED→GREEN，中文记录、提交推送/fetch一致，精确HEAD两套CI及两个订阅步骤。产品literalfalse，不合并、不部署；其他任务文件保留。

最终命令node scripts/test-crm.mjs customer-access-http。转换应用禁用仍为正确产品契约，D3a完整闭环及D3b/D4不在本批声称完成。

末尾复核0严重/4重要/2轻微，一轮RED→GREEN：父404快照持续撤下；唯一单改挂后同员工原目标专用恢复/范围失权隐藏；写租约种类互斥/同父AI迟到原生403撤页，旧A-B-A仍隔离；未知结果原生Enter往返及当前地址Page.reload，导航inert变异真实RED。元数据32单测、11咨询浏览器、真实PG转交/改挂和字节相同POST通过。修正后check1033/1033、1137行长无例外，完整CRM/modules均退出0，业务/runner124。两轻微为报价放弃提示措辞和旧浏览器逐请求状态码绑定（独立实际HTTP已覆盖）。最终提交后task-done、同步最新main文档及精确CI见PR170回执。

云端初始89407b3的PR CRM作业已完成test:crm，在modules正常通过期间触及15分钟作业硬上限而取消；同头push CRM已通过。仅把CRM作业时限改为25分钟，全部原步骤保留；新最终提交的两套CI须重新实核，不复用旧头绿色。

### Task D3a2f：当前业务精确CRM来源授予

BASE4292d2927b506a6297cef4ab038eaad5414d846e，PR167已核实合并且包含f29b240；从最新origin/main建立codex/crm-d1d-crm-grants。延续已批准D3a设计/内联交付；本批仅CRM来源授予，转换应用、咨询导航及D3b/D4后续，产品literal false。

**Files:** 新建src/components/customer/crm-grant-input.ts、CrmGrant.tsx、tests/customer-crm-grant-input.test.ts、tests/integration/customer-crm-grant-render.tsx、tests/helpers/customer-crm-grant-browser.ts、tests/helpers/customer-crm-grant-basis.ts；修改access-staff.ts、AccessManager.tsx及guarded测试注册/夹具、交接/进度。
**Interfaces:** StaffAccessPage新增crmSource:{target:AccessTarget;linkID:number;linkRevision:number}|null；同一三锁RC只读事务从当前业务所属咨询的唯一active CRM关联取得，仅返回必要ID/修订和当前目标，拒绝多义，不提供CRM客户资料。crmSource(raw,target)校验精确目标及int32正ID/修订；crmGrant(staffID,customerID,target,raw,{source,capability,reason,evidence,representative,acknowledged})返回无operationKey的严格grant输入，origin固定crm-link且id/revision只能来自当前元数据并由员工显式选择，不能任意填号或降级independent。确认须已有view及额外代表权限确认。CrmGrant默认来源/能力零选、确认零勾；每次编辑/依据读取清确认，源或版本变化需重新选择。SubmitGrant沿原body/key恢复及同父互斥，grant严格回执沿既有规则（changedCount1及确切版本），不修改撤销预期缓存协议。成功仅清匹配提交，保留后来文本编辑；错误/丢响应不能换CRM修订或操作键。

- [x] Step 1 RED：纯模型缺模块/默认零选/不接受手填或其他目标CRM来源/版本变化/缺代表权限/缺证据/ID及体积界限；PG无关联null、精确当前关联、分页一致、停用/重关联新修订、他目标隔离、只读指纹及实际写锁后重验；SSR默认态/无关联禁止提交/咨询无confirm。
- [x] Step 2 GREEN：最小来源元数据及新表单接现有原键桥，不默认CRM，不修改独立授予/撤销语义或release。
- [x] Step 3 浏览器/集成：真实503零写及当前link修订精确body；模拟409保留/丢响应后原键回放/来源修订变化不替换原文/确认与来源A-B-A清勾/匹配成功重读/后来编辑保留/真实换员工403及404头撤下资料；1440/390/键盘与DB指纹。Expected check、完整CRM/modules、guarded customer-access-http均退出0，业务/runner≤400。
- [ ] Step 4 交付：尽早草稿PR、一页中文小结和交接；一次fresh整分支复核、一轮重要修正RED→GREEN与绿套件；提交推送/fetch一致，提交后task-done及精确HEAD两套CI/订阅步骤实核。不合并、不部署、产品false。

最终整批命令node scripts/test-crm.mjs customer-access-http。提交feat(customer): grant access from an explicitly selected current CRM source。

复核后：0严重/3重要/1轻微，一轮处理，无二次复核。相同editing正文主提交复用原键，变更正文仍新意图；补从confirm-quote双确认均勾起始的字段往返/同修订/新修订重读测试，删除重置变异RED；补内核授予→CRM服务解链→原键回放的真实PG不复活/能力/全库指纹断言，跳过回执变异RED后恢复。原实现后两处正确，只补覆盖。提示加载/错误/空来源轻微项延期。check1032/1032、源码/runner274，完整CRM/modules修正后均退出0，12CRM+10撤销+10独立+21恢复通过；最终task-done和精确CI见PR168回执。

### Task D3a2e：来源撤销与能力撤销控件

BASE 8d6c2cc86b836a01a81e1857a2ba9c700fb2484d；PR166已实核合并且包含7cd5b51，从最新main建立codex/crm-d1d-revocation-controls。延续已确认D3a设计及内联执行授权；本批不重开产品放行。CRM授予/解除关系、转换应用、咨询导航及D3b/D4仍后续。

**Files:** 新建src/components/customer/revoke-input.ts、RevokeAccess.tsx、tests/customer-revoke-input.test.ts、tests/integration/customer-revoke-render.tsx、tests/helpers/customer-revoke-browser.ts；修改AccessManager.tsx、access-staff.ts、access-input.ts及guarded测试注册/夹具、交接文档。
**Interfaces:** StaffAccessPage新增activeSources:{view:number;confirm:number}，同一现有三锁RC只读事务统计当前对象全部未撤销来源，不由当前分页推导，不增加来源ID披露。revocation(staffID,customerID,target,basis,{action,capability,sourceID,reason,acknowledged})返回{input,expectedReceipt:{changedCount,revisions},removed:{view,confirm},remaining:{view,confirm}}；仅当前页明确且未撤销来源可选，cap/source版本匹配当前槽。撤销整项能力与单来源分开，最后view同时撤销全部confirm来源，非最后view保留其他来源支持的能力，confirm撤销不动view。组件复用SubmitGrant通用命令桥及原键恢复；默认零选择/零确认，明确目标、来源、级联和剩余访问，摘要变化需重新确认，证据仅本机会话提示在提交前。确认成功清匹配提交，后来编辑保留；重新读取依据。parseAccessCommand预检意外发现递归int32界限包含expected版本，本批以测试保持版本安全整数、ID int32的既定契约。

- [x] Step 1 RED：纯校验抓错来源/历史源/版本/未知动作/缺确认/跨页统计错误；PG两页/空页同activeSources、历史不计、0槽/大版本/只读指纹；SSR零选/无依据禁提交/咨询无confirm；浏览器缺表单、真实503原正文保存、模拟409/丢响应回放/级联/剩余访问/新版本重读及员工拒绝。
- [x] Step 2 GREEN：最小模型、来源全量计数、撤销表单接现有桥与恢复，不改release；源分页保留，当前未显示的来源不能作为单来源提交。
- [x] Step 3 验收：npm run check、完整test:crm与test:modules、guarded customer-access-http、1440/390及键盘；真实PG指纹零写。Expected均退出0，业务/runner增删≤400。
- [ ] Step 4 交付：尽早面向main草稿PR，一页中文小结及交接/进度；一次fresh整分支复核、一轮重要修正RED→GREEN及完整绿套件；提交推送/fetch一致、提交后task-done与精确HEAD CI/订阅步骤实核。不合并、不部署、产品授权false。

最终整批验证命令：node scripts/test-crm.mjs customer-access-http。提交feat(customer): add explicit source and capability revocation controls。

复核后接口补充：AccessDraft可选expectedReceipt={changedCount,revisions:{view,confirm}}，仅新撤销保存，旧草稿格式/原回执规则兼容。beginAccessDraft第6参、engine.start第3参、SubmitGrant第4参传该冻结预期；它不进入POST正文。restore严格校验元数据，sameRecord比较元数据，200匹配精确数量和两槽版本才清理。每个显式输入编辑清ack，不能靠token往返复活确认。

最终本地：check1025/1025、lint0/434、1129行长无例外；完整CRM/modules及10撤销+10授予+21恢复通过，42纯用例通过，业务/runner353。一次复核0严重/2重要/2轻微，两重要均RED→GREEN集中修正，无二次复核；轻微延期为咨询级联文案、混合范围聚合/隐私联合测试。最终提交/task-done/CI以PR167最终回执为准。

### Task D3a2d：显式独立授予与授权依据快照

PR165已实核合并，包含099ac6e；BASE 8ce2adc8b2cbc7dfefa0b89fc2a12f2af1352788，分支codex/crm-d1d-explicit-grants。按400行业务/runner硬预算先交付独立授予；撤销、精确CRM来源、转换应用和咨询草稿导航仍顺序后续，完整D3a不勾完成。产品授权literal false，不修改release或通过测试开启产品写入。

**Files:** 新建src/components/customer/grant-input.ts、IndependentGrant.tsx及单测/SSR/浏览器helper；修改access-staff.ts、AccessManager、CustomerLink、BusinessDesk、useAccessRecovery、access-recovery及既有guarded测试注册/夹具。
**Interfaces:** StaffAccessPage=AccessPage<StaffGrantView>&{revisions:GrantExpected;capabilities:{view:boolean;confirm:boolean}}，同一当前身份/目标三锁RC只读事务返回两个槽的最新版本及有效来源能力，不从某页推导。grant-input严格验证依据快照/ID/能力/证据和独立来源明确确认；默认零选择，确认能力须已有view且只允许服务单。hook.start(customerID,input,started?:(key:string)=>void)同步检查同父互斥后调用原内核，原正文/key先保存再POST；内核仅完整有效200且清理成功返回true，其他不得冒充成功。回传接受键及非隐私完成计数/键；成功只清匹配已提交填写并重读依据，409/后来未提交编辑保留；unknown冻结、身份变化/离页/卸载不复活旧表单。仅Client之间传函数，SSR只序列化原数字/布尔。

- [x] Step 1 RED：纯输入校验缺模块/缺证据/默认零选/确认需view/咨询禁confirm；PG分页边界、历史无有效来源但版本保留、空槽0、只读零写；UI真实503及模拟成功/409/丢响应、存储失败零POST、互斥与换客户/离页迟到响应。
- [x] Step 2 GREEN：原锁内追加依据元数据；独立授予表单明示目标/查看与报价确认/独立来源持续后果，默认零选择；接原键恢复内核和同父互斥，无新顶级页面、依赖或环境开关。
- [x] Step 3 验收：check、完整CRM与modules、guarded customer-access-http task-done；桌面1440/390/键盘、真实按钮存在及DB指纹不变。真实成功新产品HTTP留D4，模拟明确标注。
- [ ] Step 4 交付：一页中文小结、交接/进度、单次整分支fresh复核、一轮重要修正；提交推送/fetch一致、面向main草稿PR及精确HEAD CI/订阅步骤实核。不合并、不部署、产品开关false。

Expected：RED必须观察缺功能/行为断言失败；GREEN全部命令退出0；业务/runner增删≤400。最终命令node scripts/test-crm.mjs customer-access-http。提交feat(customer): add explicit independent access grants。

最终复核：0严重/3重要/2轻微，三重要一轮RED→GREEN，无二次复核。404头撤下目标资料/表单，安全整页刷新前可靠保存唯一原请求且不覆盖后来记录；A→B/A→B→A迟到成功后重载当前状态；可授予夹具＋受控第二次GET＋下一命令版本，删除重读触发的变异真实RED。轻微延期为409重读指引及存储提示前置；前批提示润色为398≤400预算撤回，全部安全守卫保留。check1015/1015、lint0/434、纯恢复/回执33/33、customer-access-http十组授予+继承21组通过，最终修正后完整CRM及modules退出0；提交后task-done与精确CI以PR166最终实核回执为准。草稿PR166已建立。

### Task D3a2：转换预检、显式授权及未知提交恢复（D3a1合并后另开）

以下为原D3a完整契约；D3a1已交付只读部分，其余待D3a2，不将整体勾选完成。

**Files:** Create `src/components/customer/AccessManager.tsx`、`AccessCutover.tsx`、`access-draft.ts`（同目录）、`tests/customer-access-draft.test.ts`、`tests/integration/customer-access-ui-render.tsx`；
Modify `src/components/customer/CustomerLink.tsx`、`src/app/(frontend)/business-center/page.tsx`、`src/components/business/BusinessDesk.tsx`、`src/app/(frontend)/api/customer/access/route.ts`。

**Interfaces:**

- `AccessManager({customerID,target,staffID,onExpired}:{customerID:number;target:AccessTarget;staffID:number;onExpired:()=>void})`；
  `AccessCutover({customerID,staffID}:{customerID:number;staffID:number})`；无新顶级页面；business-center服务端取当前staff.id传给BusinessDesk新增必需staffID prop，再传子控件。
- `AccessDraft={staffID:number;customerID:number;target:AccessTarget;operationKey:string;body:string;state:"editing"|"pending"|"unknown"}`。
- D3a 增加POST只读lookup联合：`ResolveAccountInput={action:"resolve-account";target:AccessTarget;email:string;expectedActorID:number}`；lookup不受release写门禁，但先验当前staff和目标范围，仅返回已验证启用账户，否则统一404；限16KiB／同源，不记录完整邮箱查询日志。
- grant列表先有权员工明确核验已验证账户，再返回必要ID/脱敏邮箱；新增`resolveAccessCustomer(p:Payload,actor:StaffAccessActor,target:AccessTarget,email:string):Promise<{customerID:number;maskedEmail:string;track:AccessTrack}>`，不提供全站邮箱搜索；仅同源POST action=resolve-account，属于只读且不创建账户。

- [ ] **Step 1 写RED**：默认不勾确认能力／CRM来源，缺代表证据禁提交；目标服务单明确；咨询不能选confirm。管理员可预检，运营无跨账户转换入口；409输入保留、unknown冻结、换员工旧请求拒绝。这些状态由纯UI模拟回执验证；真实产品POST在release=false必须503。
- [ ] **Step 2 运行RED**：纯draft测试先缺模块失败，render测试由`customer-access-http`mode运行前挂载，不另开不受guard的用户库。
- [ ] **Step 3 实现界面与lookup**：现有CustomerLink按track显示旧或新控件；视图分清查看／确认／来源，默认零选；CRM来源只能显式选择当前业务精确关联。管理员预检显示旧/新差异、待核对、容量与共享消息限制；产品apply仍503且按钮解释尚未开放。角色未授权不出现资料。
- [ ] **Step 4 未知提交恢复**：沿CRM已验证原键协议，sessionStorage只保存当前staff绑定原正文／key／目标，完成即清；若正文含证据提示仅本机会话暂存。未知冻结同父表单其他写入，安全刷新不能改正文；401/403清资料/缓存/草稿，409保留可复制；新员工身份不能回放旧操作。
- [ ] **Step 5 GREEN提交**：单测、实际SSR render、桌面/390/键盘；使用mock transport验证丢响应状态并标注非真实成功HTTP；实际HTTP验证503、认证／同源拒绝。check+完整CRM。提交`feat(customer): add explicit staff access controls`；截图仅.local，产品切换仍关。

### Task D3b：客户能力、分页及确认恢复（独立PR，预算350）

D3b按400行业务源码硬门槛顺序拆分，完整契约不勾完成。
D3b1见[只读与身份隔离计划](2026-12-02-crm-d3b-portal-read.md)：咨询／服务单／共享消息，
GET客户绑定与会话隔离。末尾安全修正后，新轨通知／报价展示也移到D3b2，
后者连同确认版本、原键恢复、旧轨兼容按实际草稿继续细分，合并前不得堆叠下一PR。
D3b2a按[通知与完整报价只读计划](2026-12-02-crm-d3b-quote-read.md)继续；确认恢复为D3b2b。完整D3b仍不勾完成。
D3b2b继续按400行拆分：[D3b2b1严格确认与恢复内核](2026-12-02-crm-d3b-confirm-recovery.md)
仅协议／持久化／身份及目标核验；D3b2b2再接新轨UI、父会话及409重新同意、旧轨适配。
内核不挂新写按钮，不能据此认定完整D3b或D4已完成。
D3b2b2按[新轨确认UI及父会话接线计划](2026-12-03-crm-d3b-confirm-ui.md)继续：新轨确认、原键恢复、409重新读取和同意。
旧轨格式／显示／历史继续回归；旧轨原键恢复契约适配独立D3b2c，完整D3b仍不勾完成。

**Files:** Create `src/components/customer/ScopedPortal.tsx`、`quote-confirm-draft.ts`、`tests/customer-confirm-draft.test.ts`、`tests/integration/customer-access-http.ts`；
Modify `src/components/customer/CustomerPortal.tsx`、`src/lib/customer-copy.ts`、`scripts/test-crm.mjs`。

**Interfaces:**

- `ScopedPortal({locale,customerID}:{locale:Locale;customerID:number})`，由旧portal认证响应track=v1才挂载。
- `QuoteConfirmDraft={customerID:number;quoteID:number;key:string;expectedQuoteUpdatedAt:string;body:string}`；unknown后原键/正文冻结；key由crypto.randomUUID产生。
- HTTP runner导出 `testCustomerAccessHttp(baseURL:string,fixture:CustomerAccessHttpFixture):Promise<void>`，fixture含staff/customer两身份cookie和可见/不可见记录ID，创建方式沿crm-http随机账号；不得把凭据写日志。

- [ ] **Step 1 写RED**：view-only无确认按钮；无业务不同于读取失败；service-case权限不渲染咨询详情；共享消息不可用说明；分页切换／客户退出后在途响应丢弃；原键重复确认不新增事件。
- [ ] **Step 2 运行RED**：`node --experimental-strip-types --test tests/customer-confirm-draft.test.ts`；HTTP mode先挂门禁测试；纯状态测试复现旧portal原键丢失，不以提前开放写入口获得成功用例。
- [ ] **Step 3 实现新轨组件**：保留legacy显示；inquiries/cases/quotes/notifications独立分页、消息明确入口；能力由服务端返回，按钮旁解释权限／状态；不把原业务内部枚举直接对客户暴露。
- [ ] **Step 4 实现确认恢复**：body严格包含action/quote/key/expectedCustomerID/expectedQuoteUpdatedAt；sessionStorage客户隔离，未知冻结重试同body；401清全部资料／draft，404撤下目标，409保留提示需重新核对新版，不能自动用旧勾选确认新版本。授权请求／页面不缓存、跨身份无残留。
- [ ] **Step 5 GREEN提交**：真实Next HTTP含读取、未知action400、未登录401、越权404及字段白名单、同源/CSRF、私表原生访问拒绝、授权/转换写入口503。桌面/390/键盘及切换客户实测；写成功/冲突/丢响应用模拟transport测试状态机，真实成功HTTP集中D4。check+完整CRM/modules，提交`feat(customer): show scoped portal actions and retry safely`。

### Task D4：恢复演练、最终本地放行及验收（独立PR，预算220）

**Files:** Create `tests/integration/customer-access-acceptance.ts`、`scripts/lib/customer-access-restore.mjs`、`docs/crm-phase-d1-acceptance-summary.md`；
Modify `src/server/customer/access-release.ts`、`src/server/customer/service.ts`、`src/server/customer/access-cutover.ts`、`scripts/test-crm.mjs`。

**Interfaces:**

- `initializeNativeAccess(p:Payload,customerID:number,req:TxReq):Promise<void>`：release+local才建kind=native空coverage/reviewCases，baselineDigest=SHA256固定规范空来源对象；账户初创事务内调用。
- 已有账户即使零关系也不自动初始化，仍管理员B1/B2空预检转换；只在真正新建账户分支调用，不能在每次verify登录补写。
- restore helper只接收runner已验证的随机源／随机新目标与私有归档路径；调用`assertCrmTarget`、验证两库同原集群身份，拒绝相同目标/非随机库/55442/原backup路径；不接任意远端URL。

- [ ] **Step 1 放行前证据检查**：A1–D3b全部已合并、P测试矩阵无必须项缺口，当前main完整check/CRM/modules/subscriptions退出0；没有用户库迁移或真实服务调用。任一缺项不改release。
- [ ] **Step 2 恢复验收RED→GREEN**：使用runner独立虚构库造旧账户／报价／私有图片夹具，配套pg_dump+媒体manifest归档，恢复到全新随机目标及隔离媒体目录。故意缺媒体／错hash先失败，完整恢复后逐表和媒体hash一致。归档与日志仅.local；恢复helper不得覆盖源或默认演示路径。
- [ ] **Step 3 旧结构升级与转换**：在随机新目标恢复A1前旧结构快照，先证明无新表，执行全迁移且旧业务／旧报价ID与历史指纹不变；完成管理员预检→应用→重启→回执核实。出现真实数据或非目标身份立即停止；不把恢复成功当作真实库恢复验收。
- [ ] **Step 4 放行与新账户**：满足证据后release改true，产品grant/apply仍仅local；注册成功建新账户时同事务initializeNativeAccess；旧已验证账户不自动升级。trial/production wrapper仍503、不自动native；客户中心全局及真实邮件开关保持原关闭，release不负责开启它们。
- [ ] **Step 5 两笔本地端到端**：企业两联系人不同能力：旧授权转换／缺证据只view／补证确认／换新版再确认／撤权／CRM解链保留独立来源／旧轨另一账户不受影响；新账户验证→无业务空态→逐单授权→报价确认；最后view撤销与在途确认原子竞争。额外真实Next HTTP复核：grant/apply/confirm成功正文丢失、刷新原键恢复、换身份拒绝、409输入保留、全部一致无写，以及恢复后重启读回。真实provider调用0。
- [ ] **Step 6 最终验证交付**：`node scripts/test-crm.mjs customer-access-acceptance`、`npm run check`、完整`npm run test:crm`、`npm run test:modules`、`npm run test:subscriptions`，构建与HTTP由完整runner串行；变更后只重跑受影响及要求全套，不复用旧结果。一次整分支复核、中文小结、推送一致性及对应CI实核，提交`feat(customer): release verified local scoped access flows`，用户决定合并。

## D1整体验收清单

- [ ] P01/P03–P05/P07–P08/P10–P14/P17/P23逐项有测试路径、实际命令和结果。
- [ ] 客户／服务单／确认各自授权；共享会话不泄露；分页无截断；失权不回放缓存／回执。
- [ ] 旧轨只在显式核对后切换，confirm不凭旧reason补发；独立来源保留有清楚提示。
- [ ] 虚构备份恢复和旧结构迁移证明齐全；不声称真实数据切换／真人上手／实体手机／真实收件已验。
- [ ] 遗留事项明确，D2账户维护仍后续；本阶段不接服务商门户、支付或部署。
