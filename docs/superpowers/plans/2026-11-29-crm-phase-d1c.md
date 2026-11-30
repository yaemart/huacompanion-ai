# CRM D1c 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans，逐任务完成 RED→GREEN；用户另选子代理方式时使用 superpowers:subagent-driven-development。C1 已实施，单次独立复核三重要RED→GREEN，修正后check/CRM/modules通过；CI见PR156回执。C1已合并PR156，C2本地完整验证通过，整批复核/CI见交接。

**Goal:** 将客户通知和投递资格绑定具体业务，并保持旧发送恢复门禁。
**Architecture:** 新业务事件保存serviceCase，客户接收人按当前view选择；客户投递在原发送占位前进行事务授权判定。
**Tech Stack:** Node24.22.1 / Next16.4.5 / Payload3.92.0 / PostgreSQL15 / TypeScript。
**Spec:** `docs/superpowers/specs/2026-11-29-crm-phase-d1-design.md`。

## Global Constraints

完整继承[总计划](2026-11-29-crm-phase-d1.md)的约束、私表模型、接口、锁序、预算和交付门槛。
只操作隔离CRM随机库，原演示／真实库不操作，无新依赖、真实邮件、费用、部署或自动合并。
每个 Task 为独立顺序PR；前批合并后从最新main建立下一分支，产品切换到D4前一直关闭。

## Review Focus

1. 只凭同咨询推定服务单权限会泄露：C1指定serviceCase且按轨道过滤。
2. 旧通知无serviceCase：C1只按咨询view保守展示，不反向推断单号。
3. 来源读取失败提前消耗attempts：C2复现PR142原故障并保持零尝试／零占位。
4. worker持726282反取281会死锁：C2独立客户领取函数按完整顺序，不调用嵌套updateMailJob。
5. 已发送／uncertain历史被误补发：C2不重建历史任务，不延长23小时／5次边界。

### Task C1：业务对象通知与已读（独立PR，预算350）

**Files:** Create `src/server/customer/access-notifications.ts`、`tests/integration/customer-access-notices.ts`；
Create `src/migrations/20261129_110000_customer_notification_targets.ts`；
Modify `src/cms/workflow/collections.ts`、`src/migrations/index.ts`、`payload-types.ts`、`src/server/business/service.ts`、
`src/server/workflow/service.ts`、`src/server/customer/access-types.ts`、`scripts/test-crm.mjs`。

**Interfaces:**

- 扩展原 `WorkflowEvent` 的 `serviceCase?:number`；events与customer-notifications均加可空serviceCase FK及索引。
- Produces `customerEventRecipients(p:Payload,event:WorkflowEvent,req:TxReq):Promise<number[]>`：legacy按旧咨询关系，v1按事件serviceCase view；无serviceCase的新业务事件不向v1生成通知。
- `notificationAccess(p:Payload,customerID:number,notificationID:number,req:TxReq):Promise<{allowed:boolean;target:AccessTarget|null}>`；拥有者不符返回allowed:false，不泄露目标。
- `readAccessNotifications(p:Payload,customer:CustomerIdentity,query:PageQuery):Promise<AccessPage<AccessNoticeView>>`；
  `AccessNoticeView={id:number;type:string;title:string;target:AccessTarget;readAt:string|null;createdAt:string}`。
- `markAccessNoticeRead(p:Payload,customer:CustomerIdentity,notificationID:number):Promise<{ok:true}>`。

- [x] **Step 1 写RED**：同咨询两个单仅授权一个时只收到该单通知；view-only可收但不能确认；旧通知inquiry-only不暴露case；旧轨原接收人不变；新旧轨同事件去重不重复，已有已发通知不复制。
- [x] **Step 2 运行RED**：新增`customer-access-notices`模式并运行，实际字段／权限缺失失败。
- [x] **Step 3 迁移与生产者**：只加两nullable FK/索引，RESTRICT；旧行不回填推测serviceCase。business emit明确带c.id，并验证serviceCase确属event.inquiry；错配拒绝且整事务回滚。inquiryWorkflowHook的通用case-stage没有确切case时保持无目标；v1无确切目标不生成对客新业务通知。原员工事件／digest不变。
- [x] **Step 4 接收人及读取**：同事务计算、稳定去重，customerEventRecipients不得仅取limit100。通知保存原key及customer/inquiry，serviceCase是新增权威对象。读取与mark-read共用notificationAccess，当前session和账户重验；旧通知仅inquiry目标，不把它提升为服务单信息。未知目标／坏引用503，不误标已读；不再catch所有读取错误当作无权限空数组。
- [x] **Step 5 分页与故障测试**：101条可见跨页无遗漏，隐藏通知不进入totalDocs；别人的notificationID404；读失败503、等锁撤view后已读拒绝全零写；审计／队列故障事务回滚。migration空库up/down/up，已有新serviceCase目标事件／通知时down拒绝，旧行及发送历史指纹不变。
- [x] **Step 6 GREEN提交**：本mode、`npm run check`、`npm run test:crm`、`npm run test:modules`，提交`feat(workflow): bind customer notices to scoped case views`；通知新轨仅fixture，不开放产品转换。

### Task C2：投递前授权与领取竞争（独立PR，预算360）

**Files:** Create `src/server/customer/access-dispatch.ts`、`tests/integration/customer-access-dispatch.ts`；
Modify `src/server/workflow/service.ts`、`src/server/customer/access-types.ts`、`tests/integration/crm-mail-dispatch.ts`、`scripts/test-crm.mjs`。

**Interfaces:**

- Consumes: C1 `notificationAccess`、A2锁／账户验证、既有admitDispatch/withLocalTransport及mail状态。
- `CustomerMailClaim={kind:"skip"}|{kind:"disabled"}|{kind:"deferred"}|{kind:"claimed";lease:string;to:string;locale:string;idempotencyKey:string}`。
- Produces `claimCustomerAccessMail(p:Payload,jobID:number,expectedUpdatedAt:string,lease:string):Promise<CustomerMailClaim>`。
- 员工通知邮件仍走原updateMailJob；客户分支在持282之前分流到新函数。领取内不请求网络，不新开嵌套事务。
- `recheckCustomerMail(p:Payload,jobID:number,lease:string):Promise<boolean>`在提供者调用前检查当前授权，采用281→283→282短事务；失效则原lease保护更新disabled，不再次计attempts。

- [x] **Step 1 写RED**：实际worker选出客户任务后屏障暂停→撤view→恢复：零provider调用、attempts不增加、无local通道占位；原PR142来源读取故障保持同批后续任务继续。
- [x] **Step 2 运行RED**：新增`customer-access-dispatch`模式；在现实现上验证撤权／领取反例失败，禁止以超时或断库当RED。
- [x] **Step 3 实现授权优先领取**：281→283→282、READ COMMITTED，重读job/lease/version、settings/账户/notification目标能力，全部允许才admitDispatch和attempts+1。不能在原282回调再取281。源读错在占位和attempts前处理：queued/retry→retry；uncertain/过期running→uncertain，保持原时限和清lease规则。
- [x] **Step 4 投递最终决策与状态**：提供者调用前recheck，拒绝则disabled并释放已保留通道；复核通过提交是授权决策点，后续撤权不追溯取消已批准外发。不把“领取时允许”当最终检查。网络调用在事务外，沿10秒provider超时／原idempotencyKey／60秒租约／70秒占位，不持全局锁跨网络。复核读错不得发；未开始transport时保持原attempt已领取事实，不伪造零尝试，按原retry/uncertain语义处理。
- [x] **Step 5 实测双顺序和故障**：撤权先提交无发送；最终决策先提交后撤权按原已批准规则完成，不声称撤回邮件。读取／admit／provider／提交丢响应；不盲重发uncertain，保留原23小时及5次界限与供应商幂等。已sent不改、无历史补发、旧轨邮件深等、员工邮件不回归。验证原native客户logout/停用和反向锁等待无死锁。
- [x] **Step 6 GREEN提交**：本mode、`npm run check`、完整`npm run test:crm`、`npm run test:modules`、`npm run test:subscriptions`退出0；H全站预算／优先单封／确认邮件／回执／拒发保持。提交`fix(workflow): fence scoped customer mail before dispatch`。

## 阶段C退出条件

- [ ] P01/P05/P07–P10/P14/P23的通知／发送用例通过；读取层无关错误不会取消整批邮件或泄露其他业务。
- [ ] customerAccessReleased仍false；没有真实提供者调用，不变更时限／费用／开关以促使测试通过。

C1 实际业务源码及注册400行≤400；完整CRM与modules退出0。本地订阅缺demo state未运行，云端以最终提交实测为准。当前SQL一询盘一单，同咨询双单使用显式读取响应夹具，未来一对多必须补真实SQL回归。
