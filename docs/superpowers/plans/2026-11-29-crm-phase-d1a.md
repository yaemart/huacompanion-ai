# CRM D1a 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans，逐任务完成 RED→GREEN；用户另选子代理方式时使用 superpowers:subagent-driven-development。所有任务未执行。

**Goal:** 建立不可公开的授权模型、严格契约和事务授权内核，保持产品新轨写入关闭。
**Architecture:** 新私表沿受控服务写入；低层锁模块不导入customer/service，避免原customer／CRM依赖循环。
**Tech Stack:** Node24.22.1 / Next16.4.5 / Payload3.92.0 / PostgreSQL15 / TypeScript。
**Spec:** `docs/superpowers/specs/2026-11-29-crm-phase-d1-design.md`。

## Global Constraints

完整继承[总计划](2026-11-29-crm-phase-d1.md)的约束、私表模型、接口、锁序、预算和交付门槛。
只操作隔离CRM随机库，原演示／真实库不操作，无新依赖、真实邮件、费用、部署或自动合并。
测试、迁移、接口以下列精确路径为准；生成类型为根目录 `payload-types.ts`。
每个 Task 为一个顺序PR，前批合并后从最新main建下一分支；预算超400再拆，不能合并越界。

## Review Focus

1. 私表 overrideAccess 旁路：A1 无内部Symbol的Local API写入也拒绝。
2. SQL约束与CMS差异：A1 用真实SQL故意插坏目标／版本／来源检查失败，非仅单测。
3. Payload原生logout绕过beforeChange：A2 锁等待期间真实HTTP退出，授权零写。
4. 确认能力失去最后view：A2 同事务撤销所有确认来源，非仅前端隐藏。
5. 回执错误主体／错误正文：A2 同键异文409，失权不回放，损坏回执503。

### Task A1：私表、纯契约和隔离测试入口（独立PR，预算330）

**Files:**

- Create: `src/lib/customer-access.ts`、`src/cms/customer/access-collections.ts`、`src/cms/customer/access-hooks.ts`。
- Create: `src/server/customer/access-trusted.ts`、`src/server/customer/access-release.ts`。
- Create: `src/migrations/20261129_100000_customer_business_access.ts`。
- Modify: `src/cms/customer/collections.ts`、`src/migrations/index.ts`、`payload-types.ts`、`scripts/test-crm.mjs`。
- Test: `tests/customer-access.test.ts`、`tests/integration/customer-access-schema.ts`。

**Interfaces:**

- Consumes: 总计划第三节模型、既有crm私表基础配置、`assertCrmTarget`。
- Produces: 总计划所有纯DTO；`parseGrantCommand(raw:unknown):GrantCommand`；
  `parseAccessPage(params:URLSearchParams):PageQuery`；`canonicalAccessBody(input:unknown):string`。
- `src/server/customer/access-trusted.ts` 导出 `customerAccessWriteToken: unique symbol`；
  `src/server/customer/access-release.ts` 导出 `customerAccessReleased():boolean`，返回false。
- `customerAccessCollections: CollectionConfig[]` 注册四私表；schema严格按总计划，拒绝未定义字段。

- [x] **Step 1 写纯解析失败用例**：合法view、service-case确认；咨询确认拒绝；未知action、额外字段、ID0／小数／科学计数字符串、缺expected拒绝；reason9/2001拒绝、10/2000允许；UUID规范化、分页默认25最大100、重复参数拒绝。
- [x] **Step 2 运行RED**：`node --experimental-strip-types --test tests/customer-access.test.ts`，确认因模块／导出缺失失败。
- [x] **Step 3 实现纯契约及四私表**：按总计划模型；collection拒绝公开CRUD/GraphQL/版本，internal写token并验证来源不可变；release固定false。只新增结构迁移，枚举／CHECK／两种目标唯一索引／RESTRICT／有限时间及down非空保护；注册与生成类型，不改旧表数据。
- [x] **Step 4 先写schema集成反例**：`customer-access-schema.ts` 导出 `testCustomerAccessSchema(p:Payload):Promise<void>`，创建合法正例并逐项反例SQL插入；migration空库up/down/up；任一私表有历史down拒绝；旧账户／旧关系／报价指纹不变；无token Local API overrideAccess仍拒绝。
- [x] **Step 5 接入并运行GREEN**：runner新增`customer-access-schema`模式，对应文件先guard再初始化Payload；`node scripts/test-crm.mjs types`后运行`node scripts/test-crm.mjs customer-access-schema`，最后重跑纯解析及`npm run check`，退出0。对当前基线没有该表的schema断言先观察RED再迁移GREEN。
- [x] **Step 6 提交与交付**：只stage本Task文件及一页小结／handoff／progress；`git diff --cached --stat`核预算，提交`feat(customer): add private business access schema`，草稿PR及精确HEAD CI；用户合并后进入A2。

### Task A2：身份、授权动作与回执（独立PR，预算380）

**Files:**

- Create: `src/server/customer/access-types.ts`、`access-transaction.ts`、`access-auth.ts`、`access-read.ts`、`access-command.ts`、`access-receipt.ts`（均同目录）。
- Modify: `src/cms/customer/access-hooks.ts`、`src/cms/customer/collections.ts`、`src/cms/collections.ts`、`scripts/test-crm.mjs`。
- Test: `tests/integration/customer-access-core.ts`、`tests/customer-access.test.ts`。

**Interfaces:**

- Consumes: A1的DTO／schema／trusted Symbol；现有p.auth/createLocalReq、inquiryScope及business权限。
- Produces: 总计划共享服务全部签名。`customerGrantAction`产品wrapper在release=false时503；
  隔离fixture直接调用事务内核，不接受任何客户端headers/env启用测试旁路。
- `customerAccessAccountLock` 为账户／会话beforeChange/beforeDelete hook；`customerAccessStaffLogout` 为staff afterLogout hook。
- receipt函数严格采用总计划签名；`mutateGrantWithinTransaction`由调用方已持锁／已验证身份，不开启嵌套事务。

- [ ] **Step 1 写RED集成**：`testCustomerAccessCore(p:Payload):Promise<void>`：两个客户同单view／confirm分权、两团队与本人范围、已验证但无真实session拒绝、未切换409、来源重复409、非本对象sourceID404；缺证据不得confirm；旧账户与报价不变。
- [ ] **Step 2 运行RED**：添加runner对应mode，`node scripts/test-crm.mjs customer-access-core`应因接口缺失失败，不能因连接配置失败冒充RED。
- [ ] **Step 3 实现事务和身份**：read为READ COMMITTED READ ONLY，write为READ COMMITTED；281→283，员工再272。原生staff afterLogout在其现有事务内取同序锁，实际版本hook位置见总计划；账户／会话停用和撤销加入同序，保留现有auth/CSRF。真实身份在事务连接内重验；不从外部传staff对象当权限证明。
- [ ] **Step 4 实现授权与回执**：新轨及目标范围重验后，grant追加来源；revoke-source仅本槽指定来源；revoke-capability撤销该槽全部有效来源。最后view撤销连带同单全部确认来源；两槽版本按真实变化加1。审计、槽／来源和回执同事务。复用audit-events，不新增raw evidence到对客日志。
- [ ] **Step 5 实际竞争RED→GREEN**：SQL屏障观察pg_locks；等待281后原生logout、权限编辑、账户停用／客户退出分别先提交，动作401/403或不可用且全表／队列零写。反向次序已批准提交允许完成，不追溯回滚。原键重试只一次、异文409、故障回执／审计全回滚、密钥变更409、失权回放拒绝、最后view联动计数实测。
- [ ] **Step 6 GREEN并提交**：`node scripts/test-crm.mjs customer-access-core`、`npm run check`、完整`npm run test:crm`退出0；记录新增hook对旧模块的实际影响。提交`feat(customer): enforce transactional scoped access grants`，不打开产品写入，按总门槛交付。

## 阶段A退出条件

- [ ] 四表私有／原生auth竞争／回执全通过；customerAccessReleased仍false，客户中心／真实邮件关闭。
- [ ] P01/P03–P05/P07–P08/P11–P14/P23对应用例进入测试，未覆盖D1其余项明确后置。
- [ ] 无用户库迁移；仅给下一电脑迁移说明，不能声称已同步。

## 2026-11-29 A1交付实录

A1已在codex/crm-d1a-schema实施，草稿PR147；check967/967、真实schema、完整CRM/build/HTTP及12模块通过。
唯一复核三重要已同轮RED→GREEN，三轻微延期见docs/crm-phase-d1a-schema-summary.md。
实际源码及注册增删360≤400，原330为估算；A2未实施，PR147用户合并后再从最新main开始。
精确HEAD/远端/CI见PR最终回执，不把上述历史结果当未来版本通过。
