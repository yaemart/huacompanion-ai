# P3a 资金依据分批实施计划 · Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal**　让财务独立核实一笔入款并分配至有效合同的具体分期，员工和客户能核对每一项为何可以安排、开工或继续服务。

**Architecture**　业务模块保留原格式 3 及签认变更链，付款条款在同一确认事务内独立存证。财务模块持有不可改写的收款、分配及更正事实，交付模块在原事务内只读判定。客户、员工和财务各用受限投影，共用现有原生身份。

**Tech Stack**　Node 24.22.1、TypeScript、Next.js App Router、Payload、PostgreSQL 15、node:test、真实 HTTP 和 Chromium。

**Spec**　[已接受的 P3 详细设计](../specs/2026-12-18-shanghai-p3-finance-design.md) · [总计划](2026-12-01-shanghai-first-orders.md) · [C11 证据](../../handoffs/shanghai-p2c-delivery-acceptance.md)。[#262](https://github.com/yaemart/huacompanion-ai/pull/262) 已合入 `fae0667`，[main CI #1346](https://github.com/yaemart/huacompanion-ai/actions/runs/50306381080) 七项通过。[F01](../../handoffs/shanghai-p3a-f01-amounts.md) 已合并，[F02](../../handoffs/shanghai-p3a-f02-protocol.md) 随 [#264](https://github.com/yaemart/huacompanion-ai/pull/264) 合入 `0d1c30c`，[main CI #1362](https://github.com/yaemart/huacompanion-ai/actions/runs/50412750731) 七项通过。[#270](https://github.com/yaemart/huacompanion-ai/pull/270) 合入 `318a08d`，[main CI #1382](https://github.com/yaemart/huacompanion-ai/actions/runs/50545059028) 七项成功。[F03](../../handoffs/shanghai-p3a-f03-storage.md) 随 [#271](https://github.com/yaemart/huacompanion-ai/pull/271) 合入 `7ec67c3`，[main CI #1387](https://github.com/yaemart/huacompanion-ai/actions/runs/50554866803) 八项成功。[F04](../../handoffs/shanghai-p3a-f04-identity.md) 已合并。[#272](https://github.com/yaemart/huacompanion-ai/pull/272) 合入 `82d4257`，[main CI #1396](https://github.com/yaemart/huacompanion-ai/actions/runs/50567512127) 八项成功。[#273](https://github.com/yaemart/huacompanion-ai/pull/273) 随后合入 `33090ba`，[main CI #1399](https://github.com/yaemart/huacompanion-ai/actions/runs/50570151222) 八项成功。[F05](../../handoffs/shanghai-p3a-f05-grants.md) 随 #274 合入 `0aa2a3d`，[main #1404](https://github.com/yaemart/huacompanion-ai/actions/runs/50577176693) 八项通过。[#275](https://github.com/yaemart/huacompanion-ai/pull/275) 合入 `0812f59`，[main #1411](https://github.com/yaemart/huacompanion-ai/actions/runs/50585369936) 八项通过。[F06](../../handoffs/shanghai-p3a-f06-terms.md) 复核兼容后随 [#276](https://github.com/yaemart/huacompanion-ai/pull/276) 合入 `acba379`，[main #1414](https://github.com/yaemart/huacompanion-ai/actions/runs/50591173486) 八项通过。[F07](../../handoffs/shanghai-p3a-f07-confirm.md) 随 [#277](https://github.com/yaemart/huacompanion-ai/pull/277) 合入 `76f67ea`，[main #1419](https://github.com/yaemart/huacompanion-ai/actions/runs/50604125725) 八项通过。[F08](../../handoffs/shanghai-p3a-f08-payments.md) 随 [#278](https://github.com/yaemart/huacompanion-ai/pull/278) 合入 `6808a9e`，[main #1424](https://github.com/yaemart/huacompanion-ai/actions/runs/50611759857) 八项通过。[F09](../../handoffs/shanghai-p3a-f09-allocations.md) 随 [#279](https://github.com/yaemart/huacompanion-ai/pull/279) 合入 `8417210`，[main #1431](https://github.com/yaemart/huacompanion-ai/actions/runs/50619277704) 八项通过。[F10](../../handoffs/shanghai-p3a-f10-corrections.md) 随 [#282](https://github.com/yaemart/huacompanion-ai/pull/282) 合入 `feb1430`，[main #1450](https://github.com/yaemart/huacompanion-ai/actions/runs/50636695833) 八项通过。[F11](../../handoffs/shanghai-p3a-f11-amendments.md) 随 [#284](https://github.com/yaemart/huacompanion-ai/pull/284) 合入 `3a70327`，[main #1455](https://github.com/yaemart/huacompanion-ai/actions/runs/50680514301) 八项通过。[F12](../../handoffs/shanghai-p3a-f12-transfers.md) 随 [#285](https://github.com/yaemart/huacompanion-ai/pull/285) 合入 `c631ca2`，[main #1460](https://github.com/yaemart/huacompanion-ai/actions/runs/50692901786) 八项通过。[F13](../../handoffs/shanghai-p3a-f13-gate.md) 随 [#286](https://github.com/yaemart/huacompanion-ai/pull/286) 合入 `558b967`，[main #1465](https://github.com/yaemart/huacompanion-ai/actions/runs/50782570502) 八项通过。[F14](../../handoffs/shanghai-p3a-f14-reconciliation.md) 随 [#287](https://github.com/yaemart/huacompanion-ai/pull/287) 合入 `d6a5a36`，[main #1477](https://github.com/yaemart/huacompanion-ai/actions/runs/50804242608) 八项通过。[F15](../../handoffs/shanghai-p3a-f15-http.md) 随 [#290](https://github.com/yaemart/huacompanion-ai/pull/290) 合入 `88f447b`，[main #1490](https://github.com/yaemart/huacompanion-ai/actions/runs/50907351450) 八项通过。[F16](../../handoffs/shanghai-p3a-f16-staff.md) 随 [#292](https://github.com/yaemart/huacompanion-ai/pull/292) 合入 `1a3ebcc`，[main #1501](https://github.com/yaemart/huacompanion-ai/actions/runs/51037869891) 八项通过。[F17](../../handoffs/shanghai-p3a-f17-finance-desk.md) 随 [#293](https://github.com/yaemart/huacompanion-ai/pull/293) 合入 `db4dacc`，[main #1506](https://github.com/yaemart/huacompanion-ai/actions/runs/51058135871) 八项通过。[F18](../../handoffs/shanghai-p3a-f18-customer.md) 随 [#294](https://github.com/yaemart/huacompanion-ai/pull/294) 合入 `b5e6d3d`，[main #1511](https://github.com/yaemart/huacompanion-ai/actions/runs/51109527665) 八项通过。[F19](../../handoffs/shanghai-p3a-f19-restore.md) 随 [#296](https://github.com/yaemart/huacompanion-ai/pull/296) 合入 `1dfbdd3`，[main #1518](https://github.com/yaemart/huacompanion-ai/actions/runs/51175875188) 八项通过。[F20](../../handoffs/shanghai-p3a-acceptance.md) 在隔离库验证整单，列明 P3b 退款、应付和结算的来源与缺项。[#297](https://github.com/yaemart/huacompanion-ai/pull/297) 合入 `a0b5c5f`，[main CI #1526](https://github.com/yaemart/huacompanion-ai/actions/runs/51305248017) 8/8 通过。G1 已完成，接续[P3b 分批计划](2026-12-23-shanghai-p3b-refunds-settlements.md)评审。不部署，不改变营业开关。

## Global Constraints

- 2026-12-18 已确认新报价同次签认、存量格式 3 另补签。旧字节、原指纹、客户回执、B15 发送和成交计数不变。格式 1／2 只供核对。客户确认、负责人建项、资金放行分别成立。
- 已确认原义务不变时，退款核实后能补足缺口。改约转款要逐笔明示同意和财务核对。至少两名独立人员复核，管理员同样受限。按 personID 比较主辅角色和多账号。报价自审例外不适用于资金。
- 首期仅 CNY、USD、EUR、GBP、AED，金额为整数最小单位，单笔 1 至 1,000,000,000。零价行不造零元流水。明细 bigint，聚合 numeric 和 BigInt，大额汇总传十进制整数字符串。不同币种、收款主体分开。
- P3a 不写退款、应付、结算、佣金或工时。P3b 前只在纯函数和隔离测试输入退款占额、已退及划付事实。运行时只接受已知账本版本；未知版本、缺表或签名损坏一律拒绝放行，严禁将读取失败当零。P3b 写入前必须替换读源并复跑 F09、F11–F13、F20。
- 所有写入默认关闭，只在专属随机 PG15 虚构库验证。无真实渠道、支付指令、附件上传、外发、生产数据或人员任命。P0 的主体、人员、规则和 P4 放行另审。设计通过不授权执行业务。
- 每批从已合并且核实 main CI 的最新 `origin/main` 单独开 `codex/shanghai-p3a-fNN-主题`，用户决定合并，不叠加 PR。下列顺序为依赖顺序，必要时拆分，保留各验收边界。

## 2026-12-21 接续顺序

按[方案 C](2026-12-01-shanghai-first-orders.md)及[阶段证据](../../planning/shanghai-first-orders/13-implementation-position.md)接续，沿用以下 20 批的顺序和验收范围。F03 基于 #270，F04 基于 #271，F05 基于 #273，F06 基于 #274 并整合 #275，F07 基于 #276，F08 基于 #277，F09 基于 #278，F10 基于 #279，整合 #280、#281 后合并，F11 基于 #282，F12 基于 #284，F13 基于 #285，F14 基于 #286 并整合已合并的 #283，F15 基于 #287 并整合已合并的 #288、#289，F16 基于 #290，F17 基于 #292，F18 基于 #293，F19 基于 #294，F20 基于 #296 并整合 #295 路线图。每批由用户决定合并，核对该合并提交自己的 main push CI 全部成功后，再从最新 `origin/main` 单独开下一批。

- F03 以包含 #266、#268、#269 的主线为准。增加财务专项时保留七项 CI、离线虚构备份恢复、`support-handoff` 入口和全新库 `modules`。资金命令仍限隔离验证。
- F05 后、F06 前已[核对企业与个人的授权、分单、改期及复订差异](../../planning/shanghai-first-orders/06-mixed-order-check.md)。后续按批复验，F20 汇总组合证据。这个检查点不改变 F01–F20 编号。
- F06 补独立的 `finance-terms-v1` 固定摘要回归，见 [F02 PR](https://github.com/yaemart/huacompanion-ai/pull/264)。F06–F07 明确存量单服务已完成后补签的时间处理，沿用当前禁止自动倒推到期的限制。

## Review Focus

1. 同一人用运营主号登记、财务辅号核实，或管理员换会话。F04、F05、F08 必须按人员拒绝，财务单角色仍能登录财务页。
2. 客户打开旧页面后条款重审或按旧协议提交。F06、F07、F18 拒绝过期同意，已提交的旧回执仍可查。
3. 已核 100、预留退 30 与实退 30 对履约覆盖相同，对可补额度不同。F01、F09 分开断言，F13 不用多付款抵别项。
4. 改约时只换代收受益人或其中一笔授权过期。F11、F12 不得自动划走余款，也不能部分转用。
5. 资源确认后未到开工截止却提前开工，或客户从旧入口看到待核安排。F13、F18 分开验证安排和开工，撤销后两端都重新求证。

---

## 文件、接口与实施纪律

以下路径相对仓库根。任务内 `L/`、`S/`、`M/` 分别展开为 `src/lib/finance/`、`src/server/finance/`、`src/migrations/`。首次列出的资金文件和测试由该批新建；已有入口在原处修改。每个列出迁移的任务同时更新 `src/migrations/index.ts`，将实表名、复合外键、约束和拒绝非空降级写入该迁移。按实际依赖给迁移名加递增时间戳。每次修改集合均核对 `src/payload.config.ts`、`payload-types.ts`、schema push 关闭、迁移和恢复，重启开发进程。

| 范围    | 责任与交付界面                                                   |
| ------- | ---------------------------------------------------------------- |
| F01–F02 | 纯函数、严格协议与签名输入，无数据库或页面依赖                   |
| F03–F05 | 运行器、追加事件、人员、授权、锁及回执，先证明不能越权或重复提交 |
| F06–F07 | 冻结计划、独立批准、联合签认与存量补签                           |
| F08–F10 | 人工核款、分配、错归更正与反向冲正                               |
| F11–F13 | 改约、授权转用和按节点放行                                       |
| F14–F18 | 安全读取、每日核对、原生 HTTP、员工、财务及两客户入口            |
| F19–F20 | 升级恢复与整单隔离验收，交接 P3b                                 |

**共用约定。** 下文签名中 `p` 为 Payload，`u` 为 CrmActor，`c` 为 QuoteV3CustomerPrincipal，`ctx` 为 DeliveryContext，`actor` 为两种受信身份的判别联合 FinancePrincipal。ID 沿用对应表类型，caseID 和 itemID 为正整数。跨服务只传当前事务内构造的受信上下文。F02 的 L/types.ts 统一导出按 action 收窄的命令类型和回执。ApprovedTerms、NativeDecision、TermsBinding 由 F06–07 在服务端定义；GateResult、FinanceQuery 和视图分别归 F13、F14。精确字段继承设计第 2、3、4、7 节。每批只开放已实现动作，缺失依赖继续拒绝。测试片段是各命名用例的关键断言，局部变量由该批夹具从实际调用和数据库查询取得；对象比较用严格深相等。

**共同锁序。** 使用 `src/server/business/quote-v3-transaction.ts` 的 quoteV3Transaction，READ COMMITTED，726271 → 726281 → 726283 → 726272，读共享、写排他。经 `src/server/delivery/resource-transaction.ts` 的 deliveryContext 再取 726286 共享锁。依次锁授权根、服务单／咨询、报价／有效版本、子项、资源池／时段、财务计划／权益、交易根、付款／分配，后续退款、应付、结算排末。每层按 ID 升序，缺子记录先锁父项。锁后重查会话、授权、版本和实际库归属。只读不用 FOR UPDATE，放行不另开连接，锁中不调用外部服务。

**每批五步。** 先读 AGENTS、上批交接和本机 Next 指南。每个测试先看到目标断言失败，不能把装错依赖、连错库或未注册模式当作业务失败。F03 起将本批 `finance-X` 登记到 `scripts/test-crm.mjs` 的 finance 聚合，新建每个模式时一并加入聚合的显式子模式清单，禁止漏跑或因未知模式静默跳过。每个模式对应 `tests/integration/finance-X.ts`，先接好隔离再测业务。每批复跑定点和受影响的旧专项。失败时检查无业务半写、无多余审计或回执。竞争用两个独立 PG 连接观察阻塞与等待，验证两种顺序。迁移批从空库及已填充前版库各测升级、重复执行和恢复。

第五步均先 `npm run check`，要求 ESLint 零错误、格式／行宽／类型及单测通过，实际结果和未验证项写独立交接及中文一页小结。用 `git add --` 明列当批文件，`git diff --cached --check` 无输出后按给定主题提交。推送任务分支、建草稿 PR，fetch 核实 HEAD 等于远端任务分支且与 main 兼容，按最终 SHA 核实两轮 CI。公共索引由串行整合者更新，用户合并后再核实 main。

### Task 1: F01 金额、分期与覆盖纯契约

**文件**　`L/money.ts`、`L/terms.ts`、`L/coverage.ts`。测试 `tests/finance-amounts.test.ts`。

**接口**　设计 §2、§4、§5。`money(v: unknown): bigint`、`parseTerms(v: unknown): Terms`、`coverage(due: bigint, parts: Part[]): Coverage`。Part 含 A、R、H、S、J，结果含 gap、topUp、free。

- [x] 写失败用例。FIN02／04「先占后退」另测零、负、浮点、字符串、上限加一、跨币、重复期号、无时区、期限矛盾与零价。

  ```ts
  assert.deepEqual(
    [held.gap, held.topUp, refunded.gap, refunded.topUp, reduced.gap],
    [30n, 0n, 30n, 30n, 0n],
  );
  assert.equal(money(1_000_000_000), 1_000_000_000n);
  assert.throws(() => money(1_000_000_001));
  assert.equal(collectionAfterHold.free, 20n);
  assert.throws(() => coverage(100n, overdrawnParts));
  ```

- [x] 运行 `node --experimental-strip-types --test tests/finance-amounts.test.ts`，确认上述断言失败，记录实际差异。
- [x] 实现。以 D=A=100，H=30 或 R=30，减免后 D=70。gap=max(0,D−Σ(A−R−H))，topUp=max(0,D−Σ(A−R))，每桶 free=A−R−H−S−J 不得负。校验逐行、分期及总额相等，节点与提前截止取先到者，完成后只能按签认事件加期限。代收 A=100、J=80 后剩 20，再占 H=50 拒绝，反向同样拒绝。各分量非负且已保留或争议部分不可转。
- [x] 复跑同一命令，要求退出码 0、全部断言通过。
- [x] 按统一检查和交接要求提交 `git commit -m "F01 define installment amounts and coverage"`。

### Task 2: F02 命令、摘要与回执纯协议

**文件**　`L/protocol.ts`、`L/digest.ts`、`L/types.ts`。测试 `tests/finance-protocol.test.ts`。

**接口**　F01 Terms。`parseFinance(v: unknown): FinanceCommand`、`parseCustomerFunds(v: unknown): CustomerFundsCommand`、`digestCommand(cmd: FinanceCommand | CustomerFundsCommand): string`。

- [x] 写失败用例。FIN03／08「变更一项就变摘要」覆盖键序、重复来源、受控字段注入、异身份、换行、换币、换客户和旧报价原文。

  ```ts
  assert.equal(original, reorderedKeys);
  assert.notEqual(original, changedBeneficiary);
  assert.throws(() => parseFinance(injectedBalance));
  ```

- [x] 运行 `node --experimental-strip-types --test tests/finance-protocol.test.ts`，确认上述断言失败，记录实际差异。
- [x] 实现。按设计 §7 判别联合逐动作白名单，协议 finance-v1、finance-terms-v1。统一 UUID、时间、金额、固定字段序和域分隔 SHA-256，保留有意义的数组顺序。定义 SafeReceipt（动作、原键、对象 ID、版本、结果码），员工和客户回执只减字段。签名私钥留服务端。明确 FinanceCommand 的动作组为人员／授权、条款、入款、分配、更正、改约转用及对账；CustomerFundsCommand 仅补签、本人线索、转用同意或撤销。联合确认沿用报价和变更入口。
- [x] 复跑同一命令，要求退出码 0、全部断言通过。
- [x] 按统一检查和交接要求提交 `git commit -m "F02 bind finance intent and receipt protocols"`。

### Task 3: F03 PG15 运行器与追加存储

**文件**　`scripts/test-crm.mjs`、`.github/workflows/ci.yml`、`tests/helpers/finance-preflight.mjs`、`M/finance_core.ts`、`src/cms/finance/collections.ts`、`src/payload.config.ts`、`S/storage.ts`。测试 `tests/integration/finance-storage.ts`。

**接口**　F02。`financePreflight(): Promise<void>` 在导入 Payload 前执行，`assertFinanceOwner(ctx): Promise<void>` 在事务首尾执行。

- [x] 写失败用例。FIN10「环境标记相同、实际库错误」另测缺目的、错角色／目录、夹具与财务同时打开、直接 CMS／SQL 修改和非空 down。

  ```ts
  assert.equal(wrongOwner.exitCode !== 0, true);
  assert.deepEqual(after, before);
  assert.equal(runOwnedDatabasesRemaining, 0);
  ```

- [x] 运行 `node scripts/test-crm.mjs finance-storage`，确认上述断言失败，记录实际差异。
- [x] 实现。仿 delivery 注册 finance、finance-storage 和独立 CI 作业，保留现有七项。随机库实际身份和独立财务归属绑定同一次 run；共用报价／交付基础标记，资金读源独占。建受限事实事件、签名回执和唯一主体域＋主体 ID＋键，禁止 UPDATE／DELETE／TRUNCATE。所有后续表继承保护。清理断言比较本批前后的库清单，验证本批遗留为零，不动已有库。先部署关闭写入的结构与读校验，再开放只读投影。未完成 F15 的旧入口拒绝测试前，命令只在专属 runner 内使用。
- [x] 复跑同一命令，要求退出码 0、全部断言通过且只清理本次独占库。
- [x] 按统一检查和交接要求提交 `git commit -m "F03 guard isolated finance storage and runner"`。

### Task 4: F04 财务岗位与原生会话

**文件**　`M/finance_identity.ts`、`src/cms/collections.ts`、`src/cms/access.ts`、`src/cms/staff-guards.ts`、`src/server/crm/access.ts`、`S/identity.ts`、`payload-types.ts`。测试 `tests/integration/finance-identity.ts`。

**接口**　F03。`authenticateFinance(p, headers: Headers): Promise<CrmActor>`、`currentFinanceActor(ctx, u): Promise<CrmActor>`。

- [x] 写失败用例。FIN01「财务独立登录」覆盖主角色、附加角色、仅财务访问 CRM、伪造 actor、停职、登出和换号。

  ```ts
  assert.equal(financeLogin, 200);
  assert.equal(crmAsFinanceOnly, 403);
  assert.equal(staleSession, 401);
  ```

- [x] 运行 `node scripts/test-crm.mjs finance-identity`，确认上述断言失败，记录实际差异。
- [x] 实现。两种 staff 枚举均增 finance，复用 p.auth 和事务内原生会话重验，提取公共会话校验，保留 currentNativeActor 原运营限制。不得将 finance 加入 isOperator 或透传管理员权限。建立私有人事绑定表，未绑定人员不得核实。F05 前只测隔离预置绑定。
- [x] 复跑同一命令，要求退出码 0、全部断言通过且只清理本次独占库。
- [x] 按统一检查和交接要求提交 `git commit -m "F04 isolate native finance identity from CRM"`。

### Task 5: F05 授权、锁序与提交回执

**文件**　`M/finance_grants.ts`、`S/grants.ts`、`S/transaction.ts`、`S/receipts.ts`、`S/commands.ts`、`src/server/customer/access-auth.ts`。测试 `tests/integration/finance-grants.ts`。

**接口**　F02–04。`financeCommand(p,u,raw: unknown): Promise<FinanceReceipt>`、`customerFundsCommand(p,c,raw: unknown): Promise<CustomerReceipt>`、`readFinanceReceipt(p,actor,key: string): Promise<SafeReceipt>`。

- [x] 写失败用例。FIN01／08「两账号同一自然人」测试自授、跨团队、同邮箱、撤权争锁、旧键异文、同键并发、提交响应丢失后独立核对、审计失败。

  ```ts
  assert.equal(selfGrant, 403);
  assert.equal(staleReplay, 404);
  assert.deepEqual(replay, original);
  assert.equal(eventCount, 1);
  ```

- [x] 运行 `node scripts/test-crm.mjs finance-grants`，确认上述断言失败，记录实际差异。
- [x] 实现。授权管理员按独立名册绑定 personID，禁止自绑自授。按团队、主体、case、能力、期限交集核对。客户基础查看外独立授权 view-funds、submit-payment-evidence、authorize-transfer，失去基础授权即失效且不自动复活。统一先验权再读原键，异文 409；新写锁后复核，事件、审计、事实与 HMAC 回执同提交，提交后独立验签，未知只查原键。无已核实名册和授权管理员时拒绝初始化，测试仅用运行器虚构名册。使用 readDeliveryTransaction／deliveryWrite，在原报价事务中调用的子命令只接受现成 ctx，不再嵌套事务。财务授权逐对象绑定人员、团队、收款主体、服务单范围、动作与期限。代核、同人、更换账号和管理员自授都拒绝。
- [x] 复跑同一命令，要求退出码 0、全部断言通过且只清理本次独占库。
- [x] 按统一检查和交接要求提交 `git commit -m "F05 serialize scoped grants and recover finance receipts"`。

### Task 6: F06 报价付款计划冻结、审批与发送

**文件**　`M/finance_terms.ts`、`S/terms.ts`、`src/server/business/quote-v3-{service,create,review,lifecycle}.ts`、`src/lib/quote-v3-protocol.ts`。测试 `tests/integration/finance-terms.ts`。

**接口**　F01–05。`freezeTerms(ctx, quote: QuoteV3Stored, terms: Terms): Promise<string>`、`requireApprovedTerms(ctx, caseID: number, fingerprint: string): Promise<ApprovedTerms>`。

- [x] 写失败用例。FIN03「未双审不能发」覆盖行缺失、主体不匹配、代收受益人置换、分期总额不符、同人审批、重审后沿用旧封套及旧请求绕过。

  ```ts
  assert.equal(sendBeforeApproval, 409);
  assert.equal(reusedApproval, 409);
  assert.equal(originalQuoteDigest, afterDigest);
  ```

- [x] 运行 `node scripts/test-crm.mjs finance-terms`，确认上述断言失败，记录实际差异。
- [x] 实现。冻结行、金额、收款方、受益人、用途、节点、公开退改条款和前序。付款条件由有权且独立的主管或管理员批准，报价审批和付款审批都绑定联合摘要。持久化要求联合签认的标识，不信前端开关。改动重新审批。旧历史保持原协议，未完成后续批次前不开放新签认。新计划标识绑定协议与原指纹，缺必需计划或审批禁止发送。共同签认摘要覆盖协议、case、报价 ID／版本、公开指纹、计划摘要、审批事件、有效期与前序；两次审批先签同一内容摘要，最终封套再绑定两个事件，避免循环摘要。
- [x] 复跑同一命令，要求退出码 0、全部断言通过且只清理本次独占库。
- [x] 按统一检查和交接要求提交 `git commit -m "F06 freeze and approve payment terms before sending"`。

### Task 7: F07 新报价联合确认与历史补签

**文件**　`M/20261220_160000_finance_confirm.ts`、`S/binding.ts`、`S/historical.ts`、`S/supplement.ts`、`S/term-receipts.ts`、`S/sign.ts`、`S/commands.ts`、`src/server/customer/quote-v3-confirm.ts`、`src/server/business/quote-v3-receipts.ts`、`src/lib/quote-v3-protocol.ts`、`src/server/delivery/itemize.ts`。测试 `tests/integration/finance-confirm.ts`。

**接口**　F06 ApprovedTerms。`signTermsInTransaction(ctx, approval: ApprovedTerms, decision: NativeDecision): Promise<TermsBinding>`。NativeDecision 只由原生确认服务在同事务构建。

- [x] 写失败用例。FIN03「第二份证明故障」覆盖旧正文、过期、双标签、补签改价、换身份、已确认无计划建项、补签前后 B15 与旧回执。

  ```ts
  assert.deepEqual(failedDelta, { confirmations: 0, bindings: 0 });
  assert.equal(oldReplay.duplicate, true);
  assert.equal(wonAfterSupplement, wonBefore);
  ```

- [x] 运行 `node scripts/test-crm.mjs finance-confirm`，确认上述断言失败，记录实际差异。
- [x] 实现。扩展 confirmQuoteV3 的原事务，冻结协议分流，客户需明确报价确认权及联合摘要同意。原确认、计划签认与回执关联一起写，旧键先验证历史协议再回放。补签走独立命令，核同一有效合同及主管批准，仅补节点，不改价、不补造原确认。前版在途未签请求需重读，已签旧单继续允许负责人建项。补签须同一有效版本、明确报价确认权。
- [x] 复跑同一命令，要求退出码 0、全部断言通过且只清理本次独占库。
- [x] 按统一检查和交接要求提交 `git commit -m "F07 confirm joint terms and supplement historical quotes"`。

### Task 8: F08 待核入款与独立核实

**文件**　`M/20261220_180000_finance_payments.ts`、`S/payments.ts`、`S/payment-scope.ts`、`S/payment-receipts.ts`、`S/commands.ts`、`L/reference.ts`。测试 `tests/integration/finance-payments.ts`。

**接口**　F05 命令入口、F07 有效归属。`normalizeReference(channel: string, raw: string): string`、`verifyPayment(ctx, cmd: VerifyPayment): Promise<FinanceReceipt>`。

- [x] 写失败用例。FIN01／02「同流水不同键」覆盖客户线索、截图、缺可信参考、跨团队抢录、同人兼任、币种或商户错误、拒绝后补证及审计故障。

  ```ts
  assert.equal(pending.available, 0n);
  assert.equal(samePerson, 403);
  assert.equal(verifiedCount, 1);
  assert.equal(otherCaseDisclosed, false);
  ```

- [x] 运行 `node scripts/test-crm.mjs finance-payments`，确认上述断言失败，记录实际差异。
- [x] 实现。分离线索、唯一交易根、核实事实和生效归属。待核可早于补签，不产生可分配款。授权财务逐笔核对受控引用、金额、时间、方向、付款人与收款主体。按渠道＋商户账户＋方向＋规范参考全历史唯一，规范版本留痕但换版本不得重复入款。首期仅虚构渠道启用明确定义的规范规则，不识别的渠道待核。
- [x] 复跑同一命令，要求退出码 0、全部断言通过且只清理本次独占库。
- [x] 按统一检查和交接要求提交 `git commit -m "F08 verify incoming funds exactly once"`。

### Task 9: F09 分配守恒与分期缺口

**文件**　`M/finance_allocations.ts`、`S/allocations.ts`、`S/balances.ts`、`S/commands.ts`。测试 `tests/integration/finance-allocate.ts`。

**接口**　F01、F07、F08。`allocate(ctx, cmd: Allocate): Promise<FinanceReceipt>`、`readCoverage(ctx, caseID: number, termsID: number): Promise<Coverage[]>`。

- [x] 写失败用例。FIN02／04「两个连接争最后 60」验证一笔 100 已分 40，再各分 60 仅一次，重复来源、错币、错主体、跨单、超付、押金、直收、代收及占额后补款上限。

  ```ts
  assert.deepEqual([assigned, unallocated, wins], [100n, 0n, 1]);
  assert.equal(direct.huaCash, 0n);
  assert.deepEqual([held.topUp, paidBack.topUp], [0n, 30n]);
  ```

- [x] 运行 `node scripts/test-crm.mjs finance-allocate`，确认上述断言失败，记录实际差异。
- [x] 实现。按分期、用途、受益人、行及建项绑定核对，P−ΣA≥0。锁付款父项及目标分期，整组分配一次写完。下游未建项按合同来源保留，建项后仅接受原行真实绑定。超额保留 U，禁止跨项抵扣。已核实未分配单列，按主体及币种派生 unknown／unpaid／partial／paid／overpaid。代收记受益人，直收仅外部事实，押金不计服务价。分配绑定唯一来源明细和批次键，重复明细换操作键也不能二次消费。
- [x] 复跑同一命令，要求退出码 0、全部断言通过且只清理本次独占库。
- [x] 按统一检查和交接要求提交 `git commit -m "F09 allocate verified funds without exceeding principal"`。

### Task 10: F10 入款更正、撤销与错单归属

**文件**　`M/finance_adjustments.ts`、`S/corrections.ts`、`S/allocations.ts`、`S/commands.ts`。测试 `tests/integration/finance-corrections.ts`。

**接口**　F08–09。`correctPayment(ctx, cmd: Correction): Promise<FinanceReceipt>`，区分申请、独立批准、凭证修订、归属更正与事实冲正。

- [x] 写失败用例。FIN02／08「错单两侧权限」覆盖双单反向锁序、撤一侧权限、下游已消耗、旧参考复用、先验审批失效和中间写故障。

  ```ts
  assert.equal(transactionRoots, 1);
  assert.equal(currentOwners, 1);
  assert.equal(oldCoverage, 0n);
  assert.equal(newAssigned, 0n);
  ```

- [x] 运行 `node scripts/test-crm.mjs finance-corrections`，确认上述断言失败，记录实际差异。
- [x] 实现。先冻结差异。仅两侧均有权且账户、主体、币种与凭证相符才可锁两单，撤错分、闭旧归属、开新归属、记双侧脱敏审计同事务。新单重分。真实事实错误才追加反向事件，限制累计冲正不超本金。既有消耗、争议、退款、划付、未知或结算阻止直接改归属。
- [x] 复跑同一命令，要求退出码 0、全部断言通过且只清理本次独占库。
- [x] 按统一检查和交接要求提交 `git commit -m "F10 correct payment ownership without duplicating cash"`。

### Task 11: F11 改约重审与保留部分

**文件**　`M/finance_amendments.ts`、`S/amendment.ts`、`src/server/delivery/{amendments,amendment-material,amendment-review,amendment-confirm,effective-contract}.ts`。测试 `tests/integration/finance-amendment.ts`。

**接口**　F06–10。`bindAmendment(ctx, decision: NativeDecision, approval: ApprovedTerms): Promise<TermsBinding>`，复用 signTermsInTransaction。

- [x] 写失败用例。FIN06「3＋7 小时」原 10×100 元，已做 3 小时，7×120 元 替补；拒绝、撤回、兄弟项并发、旧指纹、37 分钟、占额与未知、联合签认故障。

  ```ts
  assert.deepEqual(
    [retained, pendingReview, replacementDue, assignedToNew],
    [30000n, 70000n, 84000n, 0n],
  );
  assert.equal(total, 114000n);
  ```

- [x] 运行 `node scripts/test-crm.mjs finance-amendment`，确认上述断言失败，记录实际差异。
- [x] 实现。F11、F12、F20 文中按元展示，测试按分断言。重建有效前序，冻结原已做 300 和余款 700，不生成入款或退款。受影响项待签冻结，拒绝时保留原账。批准并签认时同事务写新指纹、计划、行映射和待核对余额，未改行逐字段一致才续用。禁止四舍五入余量。未知占额阻止受影响行生效。
- [x] 复跑同一命令，要求退出码 0、全部断言通过且只清理本次独占库。
- [x] 按统一检查和交接要求提交 `git commit -m "F11 bind amended terms without moving cash"`。

### Task 12: F12 逐笔转用授权与成对调账

**文件**　`M/finance_transfers.ts`、`S/transfer.ts`、`S/commands.ts`、`src/server/delivery/amendment-confirm.ts`。测试 `tests/integration/finance-transfer.ts`。

**接口**　F11、F05。`authorizeTransfer(ctx, cmd: TransferConsent): Promise<CustomerReceipt>`、`applyTransfer(ctx, cmd: Transfer): Promise<FinanceReceipt>`。

- [x] 写失败用例。FIN06「同价换受益人」验证默认未同意、第三方代付、换付款人／收款方／受益人／用途／币种、过期、撤销、版本变化、两笔中一笔失效、双执行及事务中断。

  ```ts
  assert.equal(withoutConsent, 0n);
  assert.deepEqual([moved, gap], [70000n, 14000n]);
  assert.equal(partialGroupWrites, 0);
  ```

- [x] 运行 `node scripts/test-crm.mjs finance-transfer`，确认上述断言失败，记录实际差异。
- [x] 实现。签认改约时可逐笔另选，或事后独立同意。核原付款人证明、基础查看、确认、view-funds 和 authorize-transfer。绑定来源分配与可动余额版本、目标分期、金额、双方、用途、受益人、期限及新摘要。财务按签明细整组原子扣增，一次消费，旧键仅回放。授权失效重取，替补不继承旧款。
- [x] 复跑同一命令，要求退出码 0、全部断言通过且只清理本次独占库。
- [x] 按统一检查和交接要求提交 `git commit -m "F12 authorize and apply exact paired transfers"`。

### Task 13: F13 逐项安排、开工和继续执行

**文件**　`S/gate.ts`、`src/server/delivery/{payment-gate,resources,execution,case-progress,decisions,staff-workspace,amendment-confirm}.ts`。测试 `tests/integration/finance-gate.ts`。

**接口**　F09–12。`fundsGate(ctx, target: PaymentTarget, phase: "schedule" | "start" | "work", now: string): Promise<GateResult>`，结果 payment 为 pending／verified／no-prepayment，附受限证明引用及摘要。

- [x] 写失败用例。FIN04「提前开工」交叉覆盖先到款／先到资源、免预付、过期、争议、跨行多付、撤销后继续执行、旧夹具、错库、两入口待核安排。

  ```ts
  assert.equal(pending.schedule, null);
  assert.equal(scheduleAllowed, true);
  assert.equal(earlyStart, 409);
  assert.equal(afterRevocation.newWork, 0);
  ```

- [x] 运行 `node scripts/test-crm.mjs finance-gate`，确认上述断言失败，记录实际差异。
- [x] 实现。沿原事务按库时核有效指纹、计划、当前行和各到期分配。节点和固定截止取先到者，不信 performedAt 倒推放行。资源已确认仍须 schedule 判定后才能发布或派生 scheduled；收紧 publicSchedule 的 pending 路径。开工重查 start，resumeItem 仍只回待安排并核相应节点，每次记工重查 work、资格及容量。缺证据不得回落夹具，存储异常 503。保留已做、暂停、释放、争议与结案通道。资金凭据按本次判定绑定源行、当前合同、条款版本、相关事件与有效期，返回 pending、verified 或签认明确的 no-prepayment，执行事件保存证明 ID 和摘要。签认零价行无需流水。
- [x] 复跑同一命令，要求退出码 0、全部断言通过且只清理本次独占库。
- [x] 按统一检查和交接要求提交 `git commit -m "F13 gate schedule publication and each execution step"`。

### Task 14: F14 安全投影与每日对账

**文件**　`M/finance_reconciliation.ts`、`S/read.ts`、`S/reconcile.ts`、`S/commands.ts`、`src/server/business/quote-v3-projection.ts`。测试 `tests/integration/finance-read.ts`。

**接口**　F05–13。`readFinance(p,u,query: FinanceQuery): Promise<StaffFundsView>`、`readCustomerFunds(p,c,caseID: number): Promise<CustomerFundsView>`、`reconcile(ctx, cmd: Reconcile): Promise<FinanceReceipt>`。

- [x] 写失败用例。FIN01／07／09 的入款部分。比较跨团队计数、无权行、同额直收、不同币种、补录跨日、迟到撤权、未分配和缺证据。

  ```ts
  assert.equal(peer.total, 0);
  assert.equal(customerHasPrivateFields, false);
  assert.equal(replayedCutoffDigest, firstDigest);
  assert.equal(b15Delta, 0);
  ```

- [x] 运行 `node scripts/test-crm.mjs finance-read`，确认上述断言失败，记录实际差异。
- [x] 实现。权限先于搜索、计数、分页和聚合。客户仅本人明细，普通员工仅行缺口和安全原因，财务按对象核对，单笔凭据显式授权并记审计。按账户、渠道、主体、币种及经营日对照虚构来源，存 UTC、原偏移、发生日、记账日、截止事件和摘要。差异只冻结相关项，保留复核人、期限与新旧批次。输出 P3c 稳定来源键，不算利润。先注册按权限查询的计划、缺口、证据与异常 DTO，输出接口不可返回原始 CMS 行。
- [x] 复跑同一命令，要求退出码 0、全部断言通过且只清理本次独占库。
- [x] 按统一检查和交接要求提交 `git commit -m "F14 project scoped funds and reconcile daily evidence"`。

### Task 15: F15 原生 HTTP 与回执查询

**文件**　`S/http.ts`、`src/app/(frontend)/api/business/{finance,customer/finance}/{route.ts,receipt/route.ts}`、`src/app/(frontend)/api/business/{quotes-v3,customer/quote-v3,customer/delivery/workspace}/route.ts`。测试 `tests/integration/finance-http.ts`。

**接口**　F05、F07、F11–14。`GET(request: Request): Promise<Response>` 读列表、详情或回执；`POST(request: Request): Promise<Response>` 只收意图。

- [x] 写失败用例。FIN01／03／08／10「运行标记正确、数据库归属错误」使用真实 Cookie／员工会话，测试跨站、伪造身份、嵌套受控字段、超长正文、旧版提交、重启回放和凭证直链。

  ```ts
  assert.equal(wrongDatabase.status, 503);
  assert.equal(injected.status, 400);
  assert.equal(changedIntent.status, 409);
  assert.deepEqual(after, before);
  ```

- [x] 运行 `node scripts/test-crm.mjs finance-http`，确认上述断言失败，记录实际差异。
- [x] 实现。同源、动态、禁缓存，复用 limitedJSON 并按协议测试 30 行上界。仅传批准摘要和 ID，禁止回传整个私有合同。分别走员工与客户受信身份。401 身份、403 动作、404 范围、409 版本／余额、503 不可核实。仅提交不明带 commit-unknown；查询键不携带凭证。审计、日志、错误、通知、CSV 与 AI 不泄露私有事实。执行指令不接受客户端传入审批人、可用额度或校验结果；回执只提供 GET。
- [x] 复跑同一命令，要求退出码 0、全部断言通过且只清理本次独占库。
- [x] 按统一检查和交接要求提交 `git commit -m "F15 expose native finance commands and safe receipts"`。

### Task 16: F16 员工条款编辑、审批及授权管理

**文件**　`src/components/business/BusinessDesk.tsx`、`src/components/business/StaffDelivery.tsx`、`src/components/business/quote-v3/{Editor,Review,Send}.tsx`、`src/components/finance/{TermsEditor,TermApproval,GrantDesk}.tsx`。测试 `tests/integration/finance-staff-ui.ts`。

**接口**　F15。`TermsEditor({draft,onChange}: TermsEditorProps)`、`TermApproval({review}: ApprovalProps)`、`GrantDesk({scope}: GrantProps)`，以 F14 投影和 F02 意图为边界。

- [x] 写失败用例。FIN01／03「主管换号后旧详情迟到」覆盖起草、改价重审、未获付款批准不得发送、补签发起、撤权和普通运营不可见原始凭据。

  ```ts
  assert.equal(sentBeforeApproval, 0);
  assert.equal(leakedRows, 0);
  assert.equal(confirmedLineCount, 30);
  ```

- [x] 运行 `node scripts/test-crm.mjs finance-staff-ui`，确认上述断言失败，记录实际差异。
- [x] 实现。逐行编辑用途、收款方、受益人、分期、期限和公开条款，明确零价与免预付。复制报价不复制批准或已签证据。展示双审批结果；独立人员绑定与财务、客户能力授撤受专用权限控制。负责人只提交待核与查看阻塞。失焦作废读请求，重显前重验账号、权限及版本。改约页展示已保留、待核对和新增部分。
- [x] 复跑同一命令，要求退出码 0、全部断言通过且只清理本次独占库。
- [x] 按统一检查和交接要求提交 `git commit -m "F16 edit and independently approve finance terms"`。

### Task 17: F17 财务核款、调账与对账工作台

**文件**　`src/app/(frontend)/finance-center/page.tsx`、`src/components/finance/{FinanceDesk,VerifyPayment,Allocate,Corrections,Reconcile}.tsx`。测试 `tests/integration/finance-desk.ts`。

**接口**　F14–16。`FinanceDesk({actorID,caseID})，按当前员工身份读取受限 DeskView`，复用独立员工登录与 financeCommand。

- [x] 写失败用例。FIN01／02／08「核实成功丢响应」财务单角色经原生登录进入，核款、分配、转用、冲正、错单更正、日结与差异复核，双标签并发、撤权和重启。

  ```ts
  assert.equal(verificationRows, 1);
  assert.equal(repeatedCash, 0n);
  assert.equal(rawEvidenceInStorage, false);
  ```

- [x] 运行 `node scripts/test-crm.mjs finance-desk`，确认上述断言失败，记录实际差异。
- [x] 实现。独立财务页避免借用业务中心运营权限。按待核、待分配、转用、更正及差异组织，展示实际主体和币种，敏感凭证按笔读取。提交前核版本；结果未知锁住该动作，原标签仅保留账号绑定的键及摘要，先查回执，不能凭摘要重造正文。无确证留人工核对，禁自动重发。复用既有 staff 登录会话，提供财务独立入口，不能向纯财务授予后台数据管理能力。
- [x] 复跑同一命令，要求退出码 0、全部断言通过且只清理本次独占库。
- [x] 按统一检查和交接要求提交 `git commit -m "F17 add scoped finance verification workspace"`。

### Task 18: F18 两客户入口明示同意与恢复

**文件**　`src/components/customer/{CustomerPortal,ScopedPortal,CustomerDelivery,CustomerFunds}.tsx`、`src/components/customer/quote-v3/{Confirm,Read,recovery}.tsx`。测试 `tests/integration/finance-customer-ui.ts`。

**接口**　F15。`CustomerFunds({view}: {view: CustomerFundsView})`，联合确认使用 F07，补签、线索和转用使用 F05 客户命令。

- [x] 写失败用例。FIN03／04／06／08「同意后计划变化」覆盖两入口、390／1440 像素、键盘、双标签、丢响应、换号、补签、第三方付款人、撤权以及待核安排。

  ```ts
  assert.deepEqual(statuses.sort(), [200, 409]);
  assert.equal(consentAfterConflict, false);
  assert.equal(staleScheduleVisible, false);
  ```

- [x] 运行 `node scripts/test-crm.mjs finance-customer-ui`，确认上述断言失败，记录实际差异。
- [x] 实现。两入口共用一套组件。核对收款方、分期、已核与缺口。联签与逐笔转用分开，默认不勾；无资金查看权仍可看已授权的报价公开条款。不同键并发仅一个生效，同键重试查原结果。冲突重读并清空旧同意，失焦和换号作废延迟结果。无附件上传或支付跳转。
- [x] 复跑同一命令，要求退出码 0、全部断言通过且只清理本次独占库。
- [x] 按统一检查和交接要求提交 `git commit -m "F18 confirm terms and transfers in both customer portals"`。

### Task 19: F19 存量预览、重复升级和恢复

**文件**　`S/upgrade-preview.ts`、`tests/helpers/finance-restore.ts`、`tests/helpers/finance-restored-read.ts`、`scripts/lib/customer-access-restore.mjs`（仅复用）。测试 `tests/integration/finance-restore.ts`。

**接口**　F03–18。`previewFundsUpgrade(p,u,limit: number,cursor?: unknown): Promise<UpgradePage>`，`verifyFinanceRestore(db: pg.Client): Promise<void>`。

- [x] 写失败用例。FIN10「未消费凭证遇非空目标」覆盖空库、含签认变更的 C11 前版、历史 paid／成本、旧确认、重复迁移、篡改游标、签名、非空 down、恢复后旧键。

  ```ts
  assert.equal(inferredPayments, 0);
  assert.deepEqual(resumed, inventory);
  await assert.rejects(occupiedRestore, /Restore target not empty/);
  assert.deepEqual(afterReplay, beforeReplay);
  ```

- [x] 运行 `node scripts/test-crm.mjs finance-restore`，确认上述断言失败，记录实际差异。
- [x] 实现。只读权限分页，绑定员工、范围、运行批次和上界，保存源摘要；缺证据列待核。PG15 独立空库恢复，先用探针证明不覆盖，再恢复、另验凭证不可重复。新进程重验真实目标、序列、约束、证据引用、签名、守恒、原回执。恢复后默认只读，外部截止点后差异未核清不能解锁。只清自建库。
- [x] 复跑同一命令，要求退出码 0、全部断言通过且只清理本次独占库。
- [x] 按统一检查和交接要求提交 `git commit -m "F19 verify finance upgrade and isolated recovery"`。

### Task 20: F20 组合验收与 P3b 交接

**文件**　`tests/helpers/finance-journey.ts`、`scripts/test-crm.mjs`、`.github/workflows/ci.yml`、`docs/handoffs/shanghai-p3a-acceptance.md`。测试 `tests/integration/finance-acceptance.ts`。

**接口**　F01–19。`runFinanceJourney(p: Payload, db: pg.Client): Promise<void>`，输出 FIN 对照、前后指纹、实际跑过的模式和未验项。

- [x] 写失败用例。FIN01–04、06、08、10「单据到放行」串起历史补签和新单、入款分配、供应商取消、拒绝再签、逐笔授权、余量补足、独立核实、恢复。

  ```ts
  assert.deepEqual(gaps, [84000n, 14000n, 0n]);
  assert.equal(newCaseVerifiedTotal, 114000n);
  assert.equal(wonDelta, 1);
  assert.equal(duplicateAllocations, 0);
  ```

- [x] 运行 `node scripts/test-crm.mjs finance-acceptance`，确认上述断言失败，记录实际差异。
- [x] 实现。仅统计新单相对基线的增量，旧单和兄弟项保持不变。转用 700 不计新入款，补 140 必须另有核实与分配。复测同人、跨主体、旧写、并发锁等待、损坏和审计回滚。登记 P3b 尚欠真实占额、核退、划付和佣金竞争，P3c 尚欠经营报表。
- [x] 复跑同一命令，要求退出码 0、全部断言通过且只清理本次独占库。另完成下方全量验收。
- [x] 按统一检查和交接要求提交 `git commit -m "F20 prove P3a end-to-end and record handoff"`。

## F20 全量验收与移交

所有以下命令均是实施后的验收要求，本次计划 PR 不运行未来新增的模式。按仓库 CI 的管理员、环境、私有 PG15 和本机 HTTP 服务前置分组执行，禁止借用开发库。每条独立记录退出码、提交 SHA 和清理结果。

| 顺序 | 在隔离环境执行                                                                                                                                                                                                                        | 通过条件                                                                                                       |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| 1    | `npm run check`、`node scripts/test-crm.mjs finance`                                                                                                                                                                                  | 两套纯契约随单测执行。finance-storage 至 finance-acceptance 全部子模式均运行，原生 HTTP 与真实 Chromium 不跳过 |
| 2    | `node scripts/test-crm.mjs delivery`、`node scripts/test-crm.mjs quote-snapshot`                                                                                                                                                      | 保留 P2c 虚构模式与 P2b 历史回放，资金模式不可借用旧正例                                                       |
| 3    | `npm run test:crm` → 全新库 `npm run test:modules`                                                                                                                                                                                    | 两个步骤各自成功，不共享测试数据库                                                                             |
| 4    | 独立空库按 CI 执行 `npm run payload -- migrate`、`npm run build`，再按既有用例前置运行 `npm run test:permissions:business`、`npm run test:business`、`npm run test:workflow`、`npm run test:reporting`、`npm run test:reporting:http` | schema push 关闭，迁移与生产构建成功，现有权限、业务、工作流、看板和报表无回归                                 |
| 5    | 核对前版和恢复库指纹、原始操作键、非默认库清单；核实最终分支、PR 及合并后 main CI                                                                                                                                                     | 所有运行器只清本批所有的对象。真实人员、实体设备及生产验收单列，不能由绿色 CI 替代                             |

| 设计验收       | 本期证据归属                                                  | 后续仍须复验                                |
| -------------- | ------------------------------------------------------------- | ------------------------------------------- |
| FIN01 权限     | F04、F05、F08、F14–18，纯财务登录、同人拒绝、撤权锁序、白名单 | T03 私有附件能力未验收前保持关闭            |
| FIN02 收款     | F01、F02、F08–10，交易唯一、分配守恒、错归更正                | 接入实际渠道前另核规范与证据                |
| FIN03 签认     | F06、F07、F16、F18，双审批、补签、旧回执与 B15                | 旧历史始终保留原协议                        |
| FIN04 放行     | F01、F09、F13、F18，节点、时点和资源双门禁                    | P3b 复跑真实退款事件改变覆盖额              |
| FIN05 退款     | F01、F09 只测占额与可补公式                                   | P3b 实施原路退付、并发预留和未知处理        |
| FIN06 改约     | F11–13、F18、F20，拒绝、重签及成对转用                        | P3b 验退款与改约真实争锁                    |
| FIN07 结算     | F01、F09、F14 只验共用余额公式、代收和直收分类                | P3b 复验划付、结算、争议和佣金              |
| FIN08 回放     | F05、F12、F15–18，断网、重启和双标签                          | P3b 另验渠道退付未知                        |
| FIN09 经营指标 | F14、F20 只验来源和现金分类，B15 不漂移                       | P3c 验工时、成本、归因与 900／600／170 算例 |
| FIN10 恢复     | F03、F15、F18–20，错库、入口、恢复和拒绝重放                  | 目标环境由 P4 单独验收                      |

**停止条件。** 同人能核实、客户旧同意能用于新条款、重复本金、占额透支、未核款公开承诺、错库写入或恢复后重放外部动作，均停止本批合并，保留证据并修复。P3a 合入仅证明隔离技术链条，不能据此开通真实收退或对外营业。
