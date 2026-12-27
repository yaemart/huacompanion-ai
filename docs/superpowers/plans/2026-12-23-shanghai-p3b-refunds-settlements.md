# 上海 P3b 退款与结算分批实施计划 · Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal**　客户能查明可退金额和退到哪一步，财务能逐笔证明未超退、未重复划付及每段应付、实付和待追回金额，运营能继续处理未结争议。

**Architecture**　沿用 P3a 的原生身份、签认合同、交易根、明细分配、签名回执和同一交付事务。退款权益和应付来源分别累计，退款与代收划付在同一分配上争用余额。先升级读取、回放与放行，再启用隔离写入，最后接入原有员工和客户入口。

**Tech Stack**　Node 24.22.1、TypeScript、Next.js App Router、Payload、PostgreSQL 15、node:test、原生 HTTP 与 Chromium。

**Spec**　[已接受的 P3 设计，重点 §3–10](../specs/2026-12-18-shanghai-p3-finance-design.md) · [总计划](2026-12-01-shanghai-first-orders.md) · [G2 出口](../../planning/shanghai-first-orders/18-release-roadmap.md) · [T 场景](../../planning/shanghai-first-orders/10-migration-acceptance.md) · [F20 来源清单](../../handoffs/shanghai-p3a-acceptance.md)。

**2026-12-23 已接受。** [#297](https://github.com/yaemart/huacompanion-ai/pull/297) 合入 `a0b5c5ff4142bfad8edbcb27f0301aefb2cf73df`，[main #1526](https://github.com/yaemart/huacompanion-ai/actions/runs/51305248017) 8/8。G1 完成隔离验收。[#298](https://github.com/yaemart/huacompanion-ai/pull/298) 合入 `058de2b`，[main CI #1529](https://github.com/yaemart/huacompanion-ai/actions/runs/51321051914) 8/8 通过。18 批依次实施，[P3b-01](../../handoffs/shanghai-p3b-01-settlement-math.md)随 [#299](https://github.com/yaemart/huacompanion-ai/pull/299) 合入 `636dedf`，[main CI #1534](https://github.com/yaemart/huacompanion-ai/actions/runs/51334564858) 8/8 通过。[P3b-02](../../handoffs/shanghai-p3b-02-outflow-protocol.md)随 [#300](https://github.com/yaemart/huacompanion-ai/pull/300) 合入 `67be5a0`，[main CI #1537](https://github.com/yaemart/huacompanion-ai/actions/runs/51347193428) 8/8 通过。[P3b-03 退付存储](../../handoffs/shanghai-p3b-03-outflow-storage.md)随 [#301](https://github.com/yaemart/huacompanion-ai/pull/301) 合入 `5ecdc49`，[main CI #1544](https://github.com/yaemart/huacompanion-ai/actions/runs/51443722752) 8/8 通过。[P3b-04 退付回放](../../handoffs/shanghai-p3b-04-outflow-read.md)随 [#303](https://github.com/yaemart/huacompanion-ai/pull/303) 合入 `ba349e5`，[main CI #1551](https://github.com/yaemart/huacompanion-ai/actions/runs/51565687216) 8/8 通过。排期复核 [#302](https://github.com/yaemart/huacompanion-ai/pull/302) 合入 `9adf5a1`，[main CI #1554](https://github.com/yaemart/huacompanion-ai/actions/runs/51577218419) 报价快照重跑后 8/8 通过。[P3b-05 逐动作授权](../../handoffs/shanghai-p3b-05-outflow-access.md)随 [#304](https://github.com/yaemart/huacompanion-ai/pull/304) 合入 `2d7740a`，[main CI #1559](https://github.com/yaemart/huacompanion-ai/actions/runs/51598745707) 8/8 通过。[P3b-06 售后申请与同意](../../handoffs/shanghai-p3b-06-refund-plan.md)随 [#305](https://github.com/yaemart/huacompanion-ai/pull/305) 合入 `49e2b1b`，[main CI #1564](https://github.com/yaemart/huacompanion-ai/actions/runs/51652494762) 8/8 通过。[P3b-07 独立审批和逐笔占额](../../handoffs/shanghai-p3b-07-refund-holds.md)随 [#306](https://github.com/yaemart/huacompanion-ai/pull/306) 合入 `76cd2ba`，[main CI #1569](https://github.com/yaemart/huacompanion-ai/actions/runs/51676819222) 8/8 通过。[P3b-08 原路退付尝试与核实](../../handoffs/shanghai-p3b-08-refund-attempts.md)随 [#307](https://github.com/yaemart/huacompanion-ai/pull/307) 合入 `80322a7`，[main CI #1574](https://github.com/yaemart/huacompanion-ai/actions/runs/51776181784) 8/8 通过。[P3b-09 核退后补款与冲正](../../handoffs/shanghai-p3b-09-refund-corrections.md)随 [#308](https://github.com/yaemart/huacompanion-ai/pull/308) 合入 `1b62049`，[main CI #1579](https://github.com/yaemart/huacompanion-ai/actions/runs/51791747456) 财务项重跑后 8/8 通过。[P3b-10 分段供应应付](../../handoffs/shanghai-p3b-10-supplier-payable.md)随 [#309](https://github.com/yaemart/huacompanion-ai/pull/309) 合入 `49b0a06`，[main CI #1584](https://github.com/yaemart/huacompanion-ai/actions/runs/51842019681) 8/8 通过。[P3b-11 代收划付与退款共用上限](../../handoffs/shanghai-p3b-11-remittance.md)随 [#310](https://github.com/yaemart/huacompanion-ai/pull/310) 合入 `d9b10f9`，[main CI #1589](https://github.com/yaemart/huacompanion-ai/actions/runs/51859474574) 8/8 通过。[P3b-12 伙伴佣金调整](../../handoffs/shanghai-p3b-12-commission.md)随 [#311](https://github.com/yaemart/huacompanion-ai/pull/311) 合入 `a24e0af`，[main CI #1594](https://github.com/yaemart/huacompanion-ai/actions/runs/51878185966) 8/8 通过。[P3b-13 到期、部分结算、争议与追偿](../../handoffs/shanghai-p3b-13-settlement.md)随 [#312](https://github.com/yaemart/huacompanion-ai/pull/312) 合入 `17ab3a0`，[main CI #1599](https://github.com/yaemart/huacompanion-ai/actions/runs/51899942805) 8/8 通过。[P3b-14 每日核对和授权查询](../../handoffs/shanghai-p3b-14-outflow-day.md)随 [#313](https://github.com/yaemart/huacompanion-ai/pull/313) 合入 `897e823`，[main CI #1604](https://github.com/yaemart/huacompanion-ai/actions/runs/51924279593) 8/8 通过。[P3b-15 原生接口及提交结果恢复](../../handoffs/shanghai-p3b-15-outflow-http.md)随 [#314](https://github.com/yaemart/huacompanion-ai/pull/314) 合入 `720b4ec`，[main CI #1609](https://github.com/yaemart/huacompanion-ai/actions/runs/51947718868) 8/8 通过。[P3b-16 员工处理与财务复核](../../handoffs/shanghai-p3b-16-outflow-desk.md)随 [#315](https://github.com/yaemart/huacompanion-ai/pull/315) 合入 `8361999`，[main CI #1614](https://github.com/yaemart/huacompanion-ai/actions/runs/52016299961) 8/8 通过。[P3b-17 两处客户入口与企业自费隔离](../../handoffs/shanghai-p3b-17-outflow-customer.md)随 [#316](https://github.com/yaemart/huacompanion-ai/pull/316) 合入 `d1f18f9`，[main CI #1619](https://github.com/yaemart/huacompanion-ai/actions/runs/52036718414) 8/8 通过。[P3b-18 组合验收与只读恢复](../../handoffs/shanghai-p3b-18-outflow-acceptance.md)随 [#317](https://github.com/yaemart/huacompanion-ai/pull/317) 合入 `725e6a0`，[main CI #1624](https://github.com/yaemart/huacompanion-ai/actions/runs/52083731749) 8/8 通过。P3b 18/18 已合并，G2 隔离验收完成。仅限虚构数据。

| 顺序      | 可验收的业务结果                     | 进入下一组前的限制                       |
| --------- | ------------------------------------ | ---------------------------------------- |
| P3b-01–05 | 能复算、回放和鉴权                   | 旧程序读新账必须拒绝。此前不写新业务事实 |
| P3b-06–09 | 客户提出、同意，财务占额、核退和更正 | 退款不能自动平掉应付或关闭售后           |
| P3b-10–13 | 分段应付、代收、佣金与实付分别有来源 | 核实付出与确认成本分开，已付差异保留     |
| P3b-14–17 | 每日对账，三类使用者从原入口核对     | 只读范围与操作能力分别验证，无伙伴门户   |
| P3b-18    | 同单组合、恢复、移交 P3c             | 仅完成隔离验收，经营和生产另审           |

## Global Constraints

- F01–F20、格式 3 原文、补签、B15 统计和旧回执不变。原款转用仍需原付款人逐笔同意及财务核对。退付不改变原合同义务，减免另签。保留客户验收、争议、售后和财务各自状态。
- CNY、USD、EUR、GBP、AED 分实际主体与币种核算。单笔 1 至 1,000,000,000 个最小单位。明细 bigint，合计 numeric／BigInt，跨 JSON 大额合计用十进制整数字符串。正金额加方向、原事件和理由做调整，禁止跨币轧差。下文算例单位为元，CNY 用例乘 100 入库。
- 只用核实用途、目录、角色、物理归属和本轮标记的独占随机 PG15 虚构库。禁用默认 schema push、夹具回退、真实渠道、转账指令、自动重试、外发和凭证上传。不得接通服务商、伙伴或 AI 的资金操作。附件待 T03，P4 另验目标环境。
- 经营方按 [B01–B08](../../planning/shanghai-first-orders/12-operating-manual-working.md) 留名、版本和有效期。B02 确定真实渠道及原路证据，B03–04 在场景定稿前补责任、取消、迟到、改期和部分完成政策，B05 确定独立人员及替补，B06 补合同供价。无资料只做虚构分支和拒绝用例。伙伴费率、垫付、罚款、观察期和舍入规则不得默认。规则变化先评审。
- 沿用 `financeStorage`、`DeliveryContext`、READ COMMITTED 和设计 §7 的共同锁序。先授权根、按 ID 的服务单、报价版本、子项、资源、计划与权益根，再交易根、付款和分配、退款、应付、结算。同类升序，子行不存在先锁父行。预先收齐锁集，锁后重验身份、归属、库时、版本与证明。放行只读，不倒序取写锁，不开第二连接查余额，不在锁内调用渠道。
- 每个命令经 `src/lib/finance/{protocol,types,digest}.ts` 严格解析，`src/server/finance/commands.ts` 分派。原生主体域和 ID 加 operationKey 唯一。当前有权才可重放同文最小回执，异文 409，异键仍查业务来源。事件、占额、审计、签名回执和必要的站内事件原子提交，提交后另行验签。失败注入核对整组快照无半笔写入。每项竞争用两个 PG 连接、屏障和真实锁等待，正反顺序都测。

## Review Focus

1. 同一售后换申请号、拆原付款或补款后再次索退，已处理额度不得复活（07、09）。
2. 旧程序遇到新版未知占额，开工、继续登记、转用和纠错均不得绕过（03、04、07）。
3. 浏览器断线与渠道失联同时发生，先查原键再查该尝试，始终不发第二笔（08、15、17）。
4. 原执行人退出后只剩改约保留款，缺独立验收或供价不能生成可付金额（10、18）。
5. 代收已付、争议与退款重叠时，不能重复扣减客户覆盖、释放未知款或掩盖追偿（11、13）。

## 执行约定与文件分工

每批在上一批经用户决定合并且合并提交 main CI 全绿后，从最新 `origin/main` 新开 `codex/shanghai-p3b-<序号>-<主题>`，由该分支串行维护公共索引。先读 AGENTS、交接、相关 Next 本地指南，执行 `git fetch origin`、`nvm use`，依赖按锁文件 `npm ci`。最终检查前再 fetch，主线变化要重评组合。涉及 CMS 时同步类型与导入映射，重启后验。

以下文件以仓库根为起点，花括号逐一展开。纯计算归 lib，数据库和授权归 server，界面只交意图。新服务在同一事务中接收 `ctx: DeliveryContext` 和已核权的判别命令，复用 `FinancePrincipal`、`FinanceReceipt`、`CustomerReceipt`。下列新增接口和测试模式均为拟定，禁止将尚未注册的命令记为通过。

每批第 2 步运行列明的定点命令。新增 `finance-*` 模式先在 `scripts/lib/finance-target.mjs` 的 financeModes 登记，并建立同名 `tests/integration/<模式>.ts`，沿用 `scripts/test-crm.mjs` 的预检、取消和自有库清理。确认失败来自指定断言或缺失接口，环境错误不算。第 4 步复跑同一命令及所列回归，模式名均用 `node scripts/test-crm.mjs <模式>` 逐项执行。每个写入批重验撤权、丢响应、同键、重复来源、审计失败及签名损坏。

第 5 步统一要求 `npm run check`、相关集成和新增迁移升级／恢复通过，记录实际退出码、差异、清理和未验范围到独立交接与一页中文小结。明确列文件暂存，`git diff --cached --check` 后按给定主题提交，推送并建草稿 PR，fetch 比对远端 SHA 和两轮 CI。未通过不得进入下一批。

## 逐批任务

### Task 1: P3b-01 把可退、可补、可划和可结分开

**文件**　新增 `src/lib/finance/settlement-math.ts`，复用 `src/lib/finance/{coverage,money}.ts`。测试 `tests/finance-settlement-math.test.ts`。

**接口**　`refundLimit(right: Right, parts: readonly Part[]): bigint`、`payableBalance(input: Due): { available: bigint, recovery: bigint }`。

- [x] 1. 写 SIM-02、100 退 30、代收 100 划 80、重叠争议、上限加一、重复费用、负余额和多币混入测试。
- [x] 2. 运行 `node --experimental-strip-types --test tests/finance-settlement-math.test.ts`，确认上述缺口。
- [x] 3. 权益上限取核实归属本金减签认可保留对价、合同允许且确证不可退的唯一费用、累计已退及占额。再逐来源限制，R 已退、H 退款占额、S 净划付、J 划付占额满足 R+H+S+J≤分配毛额 A。应付按到期核准加净调整减已付及占额与冻结的并集。负可结列追偿，负退款转差异。原分配已退本金不回到未分配余额，同一费用凭据不能重复扣减。
- [x] 4. 复跑定点，核对上限 550。义务 D 的缺口为 max(0,D−Σ(A−R−H))，可补为 max(0,D−Σ(A−R))。划付不减少覆盖。复跑 `npm test`。
- [x] 5. 按执行约定检查并提交 `P3b-01 separate refund and payable limits`。

### Task 2: P3b-02 冻结命令与安全回执协议

**文件**　新增 `src/lib/finance/outflow-protocol.ts`，修改 `src/lib/finance/{types,protocol,digest}.ts`。测试 `tests/finance-outflow-protocol.test.ts`。

**接口**　`parseOutflow(raw: unknown): OutflowCommand`，按角色和动作区分申请、方案、同意、审批、尝试、核实、调整、争议和返还。

- [x] 1. 写旧摘要固定值、同键改去向、重复来源、伪造审批人或余额、客户注入员工动作、裸凭证 URL 和非法数值测试。
- [x] 2. 运行 `node --experimental-strip-types --test tests/finance-outflow-protocol.test.ts`，确认上述缺口。
- [x] 3. 按设计 §7 绑定协议、身份域、原键、case 与对象版本、合同指纹、条款、来源数组、明细版本和有效期。签名区分动作与证明域，原生身份由服务端确定。只定义新协议，未接通动作仍拒绝。
- [x] 4. 复跑定点，逐字段变异均拒绝或摘要改变，原 F02 和格式 3 回执不变。
- [x] 5. 按执行约定检查并提交 `P3b-02 bind outflow intents and receipts`。

### Task 3: P3b-03 增量建账并阻止旧程序读新账

**文件**　新增 `src/migrations/20261223_210000_finance_outflows.ts`（实施时核对排序），修改 `src/migrations/index.ts`、`src/server/finance/storage.ts`、`src/cms/finance/collections.ts`、`tests/helpers/finance-storage-fixture.ts`。测试 `tests/integration/finance-outflow-storage.ts`。

**接口**　`assertLedgerVersion(ctx: DeliveryContext): Promise<void>`，与 `assertFinanceOwner` 同验。

- [x] 1. 先测前版程序读取新库、错库、旧夹具、缺表、越权 CMS、改删历史、非空降级和重复升级。
- [x] 2. 运行 `node scripts/test-crm.mjs finance-outflow-storage`，确认上述缺口。
- [x] 3. 按设计 §4 建权益、售后、分项与尝试、分段证据、应付调整、结算分配和待核来源表，复用事件、回执与交易唯一根。复合外键 RESTRICT、正金额约束、唯一前序和延迟完整性检查。升级切换库端版本条件，使旧调用缺版本即拒绝，新调用显式匹配。本批业务写入口关闭。
- [x] 4. 复跑定点，空库与含 F20 回执、争议的旧库各升两次，历史不复制、无自动补账。复跑 `finance-storage`、`finance-restore`，验证旧程序不能按零放行。
- [x] 5. 按执行约定检查并提交 `P3b-03 guard versioned outflow storage`。

### Task 4: P3b-04 在首笔写入前切换所有余额读取

**文件**　新增 `src/server/finance/outflow-history.ts`，修改同目录 `balances.ts`、`transfer-balance.ts`、`amendment.ts`、`corrections.ts`、`gate.ts`、`read.ts`、`daily-report.ts`。测试 `tests/integration/finance-outflow-read.ts`。

**接口**　`readOutflowParts(ctx: DeliveryContext, caseID: number): Promise<ReadonlyMap<string, Part>>`，按来源明细和事件顺序接入 `readBalances` 与 `readCoverage`。

- [x] 1. 构造已签历史而非业务写接口。分配 100，退款占 30 时应缺 30、可补 0。旧逻辑把 R/H/S/J 固定为零。另测坏签名和历史先退后补。
- [x] 2. 运行 `node scripts/test-crm.mjs finance-outflow-read`，确认上述缺口。
- [x] 3. 逐事件重建当时的额度和版本，保留毛额与未分配 U，核退只把 H 转 R。旧分配无后续事件才取零。对接安排、开工、继续履约、改约、转分、更正和受限查询。缺证拒绝，已发生履约、暂停、争议及结案不被改写。
- [x] 4. 复跑定点，核退后原义务可补 30，签减至 70 则为零。逐跑 `finance-allocate`、`finance-corrections`、`finance-amendment`、`finance-transfer`、`finance-gate`、`finance-read`、`finance-acceptance`。任一失败不开放后续写入。
- [x] 5. 按执行约定检查并提交 `P3b-04 replay outgoing facts before enabling writes`。

### Task 5: P3b-05 逐动作授权及复核人隔离

**文件**　修改 `src/server/finance/{grants,identity,transaction,commands,receipts}.ts`，新增 `src/server/finance/outflow-access.ts`，核对 `src/migrations/20261220_120000_finance_grants.ts` 的既有约束，必要时新增迁移而不改历史。测试 `tests/integration/finance-outflow-access.ts`。

**接口**　`authorizeOutflow(ctx, principal: FinancePrincipal, cmd: OutflowCommand): Promise<OutflowScope>`。

- [x] 1. 同一 personID 换账号、自授、过期、转交、双团队、第三方代付、报价确认权冒充退款同意分别负测。
- [x] 2. 运行 `node scripts/test-crm.mjs finance-outflow-access`，确认上述缺口。
- [x] 3. 客户基础查看和对象授权外分别验 `request-refund`、`agree-refund`。员工按团队、服务单、主体、有效期和动作取交集。申请人不可批或核，审批人不可执行，执行人不可核。授权员工可兼申请与执行，独立审批人另有核实权才可兼核实。管理员同样受限，缺合格人员留待办。
- [x] 4. 复跑定点，复跑 `finance-identity`、`finance-grants`，证明撤权先到零写入，后到保留历史但撤销读取，旧键不泄露。
- [x] 5. 按执行约定检查并提交 `P3b-05 enforce independent outflow roles`。

### Task 6: P3b-06 售后申请、方案和客户同意

**文件**　新增 `src/server/finance/refund-plan.ts`，修改 `src/server/finance/{commands,customer-overview}.ts`，读取 `src/server/delivery/{effective-contract,decisions}.ts`。测试 `tests/integration/finance-refund-plan.ts`。

**接口**　`proposeRefund(ctx, scope, cmd): Promise<RefundPlan>` 和 `agreeRefund(ctx, scope, cmd): Promise<CustomerReceipt>`。

- [x] 1. 写客户或负责人提报、部分完成、取消、迟到、改期、服务商退出、原付款人不同、拒绝、过期、改价和旧同意重用测试。
- [x] 2. 运行 `node scripts/test-crm.mjs finance-refund-plan`，确认上述缺口。
- [x] 3. 以原合同来源行及可退事项建稳定权益根。方案列完成／未做数量、争议、条款、履约保留、可退及不可退费用、已退、原分配和逐笔原路去向。记录沟通、负责人、未决项和重开。申请不占额，未解决争议部分不得视为同意。独立勾选签当前摘要，变更即失效。
- [x] 4. 复跑定点，改去向、数量、版本或金额须重签。未证明原付款人或去向时不审批。核实同意前后 H 均为零，公开依据不含供价和他人身份。
- [x] 5. 按执行约定检查并提交 `P3b-06 record refund proposals and explicit consent`。

### Task 7: P3b-07 独立审批和逐笔占额

**文件**　新增 `src/server/finance/refund-holds.ts`，修改 `src/server/finance/{balances,amendment,transfer,corrections}.ts`。测试 `tests/integration/finance-refund-holds.ts`。

**接口**　`reserveRefund(ctx, scope, plan: RefundPlan): Promise<FinanceReceipt>` 复用 01 上限与 04 读源。

- [x] 1. 跑 FIN05／T10。1,000−200−100−150=550，两申请分走不同原付款仍共用权益。并发批 400 与 300，另测第二分项超限和拆单换键。
- [x] 2. 运行 `node scripts/test-crm.mjs finance-refund-holds`，确认上述缺口。
- [x] 3. 锁权益、原付款和全部分配，锁后重算客户同意与可退来源。批准一次写全 H，驳回不占，未执行才允许授权撤销。溢款先将同付款 U 移至专用桶，不给分期放行。与改约签认、转分、换单和冲正互斥。
- [x] 4. 复跑定点，仅一笔获批，400 先占余 150，300 先占余 250。超限全回滚。复跑 04 的七项和 FIN06 的 3+7 小时、非整时余量与换收款方原路退分支。
- [x] 5. 按执行约定检查并提交 `P3b-07 reserve shared refund entitlements atomically`。

### Task 8: P3b-08 逐原路尝试、未知与核实

**文件**　新增 `src/server/finance/{outflow-attempts,refund-verification}.ts`，修改 `src/server/finance/{commands,receipts,outflow-history}.ts`。测试 `tests/integration/finance-refund-attempts.ts`。

**接口**　`startAttempt(ctx, scope, part): Promise<Attempt>`、`resolveAttempt(ctx, scope, evidence): Promise<FinanceReceipt>`，供 13 共用。

- [x] 1. 多笔原路一笔成功一笔未知，丢响应、重启、双标签、重复参考、错误账户、先处理后争议及审批后撤权分别测试。
- [x] 2. 运行 `node scripts/test-crm.mjs finance-refund-attempts`，确认上述缺口。
- [x] 3. 先提交唯一尝试和 processing 才能登记外部事实。渠道 unknown 保留 H，禁止撤销、替代或重发。独立复核时间、原路、主体、金额、参考与私有证据，确证失败才释放，成功把 H 转 R。交易按渠道、商户账户、方向和规范参考全历史去重。核退同事务记收入调整或押金／代收变动及唯一供应应付差异、佣金待核来源。
- [x] 4. 复跑定点，400 未知或核实均余 150，确证未执行才回到 550。最终累计退 700、留 300，U 不增加。提交未知仅查原键，重复核实不重复冲佣或关闭争议。
- [x] 5. 按执行约定检查并提交 `P3b-08 verify refund attempts without double execution`。

### Task 9: P3b-09 核退后的补款、反向更正和改约

**文件**　新增 `src/server/finance/outflow-reversals.ts`，通过 `refund-service.ts` 和退付回放接入，复用分配、更正、改约与放行规则。新增 `20261225_200000_finance_refund_reversals` 迁移。测试 `tests/integration/finance-refund-reversal.ts`。

**接口**　`reverseOutflow(ctx, scope, cmd)`，沿用已解析命令中的原事件、来源、证据和影响摘要，反向事实也走审批与独立核实。

- [x] 1. 测退 30 未决、核退、补足、签减、取消、终止、争议和补足后重提同一售后。已核退未追回、重复冲正必须拒绝。
- [x] 2. 运行 `node scripts/test-crm.mjs finance-refund-reversal`，确认上述缺口。
- [x] 3. 按原事件、唯一反向来源、实追回证据、理由及下游影响追加更正。未追回不恢复可退额度。保持历史本金与原事项累计，继续履约才按原义务分配新款，终止不恢复执行权，不主动催缴。
- [x] 4. 复跑定点，原应付 100 未决不能补，核退后新收可补 30，签减至 70 无缺口。复跑 `finance-corrections`、`finance-transfer`、`finance-gate`、`finance-acceptance`。
- [x] 5. 按执行约定检查并提交 `P3b-09 correct verified refunds and preserve obligations`。

### Task 10: P3b-10 补齐验收证据，按服务段核算供应应付

**文件**　新增 `src/server/finance/{service-evidence,payables}.ts`，读取 `src/server/delivery/{effective-contract,decision-evidence,case-progress}.ts`，扩展 `tests/helpers/finance-journey.ts`。测试 `tests/integration/finance-supplier-payable.ts`。

**接口**　`serviceBasis(ctx, itemID, segmentID): Promise<VerifiedSegment | MissingBasis>`、`proposePayable(ctx, scope, basis): Promise<FinanceReceipt>`。

- [x] 1. 先重放 F20。原服务商报工 180 分钟、取消 420 分钟、保留 300 元，供价未知且缺独立分段验收。替补员工未实际上岗。二者可付均应被阻断。
- [x] 2. 运行 `node scripts/test-crm.mjs finance-supplier-payable`，确认上述缺口。
- [x] 3. 运营补录原协议和供价版本、有效期、实际执行人及指派、数量区间、独立验收和争议证明，财务另人核验并锁定来源。保留原缺项和修订链。按来源、合同版本、受益人、类别和验收段唯一，校验区间不重叠。报价、报工和客户保留款均不能代替供价或独立验收。
- [x] 4. 复跑定点，另建 T18 成功替补样本，甲 1×100、乙 2×120 分别应付 100、240。重复举证和部分重叠不重复记，旧约及复订分别按各版本核对（T31）。
- [x] 5. 按执行约定检查并提交 `P3b-10 derive supplier payables from accepted segments`。

### Task 11: P3b-11 代收划付与客户退款共用上限

**文件**　新增 `src/server/finance/remittances.ts`，修改 `src/server/finance/{payables,refund-holds,outflow-history,transfer-balance}.ts`。测试 `tests/integration/finance-remittance.ts`。

**接口**　`reserveRemittance(ctx, scope, allocationID, amountMinor: bigint): Promise<FinanceReceipt>`，提供给 13 的同事务内核，禁止独立重复占额。

- [x] 1. FIN07 双向竞争，代收 100 同时申请划 80、退 50。另测协议缺失、受益人变化、直收押金与无依据私人收款。
- [x] 2. 运行 `node scripts/test-crm.mjs finance-remittance`，确认上述缺口。
- [x] 3. 代收凭有效条款和受益人建应付，划付与退款均取本项额度及 A−R−H−S−J 的较小值。锁同一分配，S、J 不得转分，未知不能解占。已划须核实受益人原路返还才逐笔减 S，无垫付依据留差异。直收由原机构退并核外部事实。
- [x] 4. 复跑定点，先划剩 20，先退剩 50，对方超额失败。未执行撤销后需重批，已划不减客户覆盖。T27 合规机构直收不计华伴现金、收入或应付，不报绕单，异常私人收款转人工。
- [x] 5. 按执行约定检查并提交 `P3b-11 share remittance and refund capacity`。

### Task 12: P3b-12 按已核来源计算伙伴佣金调整

**文件**　新增 `src/lib/finance/commission.ts`、`src/server/finance/commission-adjustments.ts`，修改 `src/server/finance/{refund-verification,payables}.ts`。测试 `tests/integration/finance-commission.ts`。

**接口**　`commissionDelta(basis: ApprovedBasis, booked: bigint): bigint`，只消费已核归因与规则快照，不在本批决定获客归因。

- [x] 1. 缺归因、合同、观察期、舍入或冲回规则保持待核。覆盖固定额、比例尾差、两次部分退、重归因、重复核退、已付超额与新旧费率。
- [x] 2. 运行 `node scripts/test-crm.mjs finance-commission`，确认上述缺口。
- [x] 3. 仅用华伴已履约服务对价扣对应退款，剔除代收、直收和押金。累计新应计减累计已记，按原应付、触发事件和规则版本唯一追加。接回 08 的待核来源，历史补证和实时核退共用去重。供应应付差异独立复核，不能同比例自动减供应应付。
- [x] 4. 复跑定点，虚构约定 10% 时，服务 800 退 50，已记 80 则只冲 5 一次。已付超额列追偿，旧单不套新率，无依据不生成零佣金。复跑 `finance-refund-attempts`。
- [x] 5. 按执行约定检查并提交 `P3b-12 adjust partner accruals once per source`。

### Task 13: P3b-13 到期、部分结算、争议与追偿

**文件**　新增 `src/server/finance/{settlements,payable-disputes}.ts`，复用 `outflow-attempts.ts`、`outflow-reversals.ts`、`remittances.ts`。测试 `tests/integration/finance-settlement.ts`。

**接口**　`approveSettlement(ctx, scope, allocations): Promise<FinanceReceipt>`，按结算分配版本一次占用并核实。

- [x] 1. 跑 T12、T18、T30。混单、跨受益人、错币、未到期、凭证合计不等、同一出款跨退款和结算、退款与新执行竞争均负测。
- [x] 2. 运行 `node scripts/test-crm.mjs finance-settlement`，确认上述缺口。
- [x] 3. 应付从草拟、批准到到期，按核实实付显示部分或结清。同单同付款方、受益人和币种才可分摊一笔支出。批准即占，代收同事务记 J，核实转 S。争议仅冻结相关区间，不重复冻结在途。退款或争议后暂停受影响的新执行，未知先查，已发生事实入差异。独立复核申诉，解冻不恢复旧任务。
- [x] 4. 复跑定点，乙 240 已付 100、争议 60 后可结 80。另案 500 已付 300 占 120 可结 80，120 确败后冲减 250 得追偿 50、可结零。复跑 `finance-remittance`、`finance-commission`，不自动抵其他款。
- [x] 5. 按执行约定检查并提交 `P3b-13 settle due portions and retain recovery claims`。

### Task 14: P3b-14 每日核对和授权查询

**文件**　修改 `src/server/finance/{read,desk,customer-overview,reconcile,daily-report,day-receipts}.ts`。测试 `tests/integration/finance-outflow-day.ts`。

**接口**　扩展 `readFinance` 与客户白名单，`outflowDay(ctx, scope, cutoff): Promise<DaySummary>` 输出可追溯批次。

- [x] 1. 构造跨日补录、重复参考、遗漏凭证、未核、到期、未知、差异、跨客户搜索计数和角色变化。
- [x] 2. 运行 `node scripts/test-crm.mjs finance-outflow-day`，确认上述缺口。
- [x] 3. 按获批时区、主体、账户、渠道、币种及发生日逐笔核对，保留 UTC、原偏移和入账日。保存截止事件号、范围、摘要与复核人，补录出新版本。先限权再分页计数，敏感读取留痕，差异只冻结相关款并记录负责人、期限。
- [x] 4. 复跑定点，复跑 `finance-read`。服务、押金、代收、直收、供应款和佣金逐笔可追，匿名核对单不带客户资料，原 B15 不变，现金不当利润。
- [x] 5. 按执行约定检查并提交 `P3b-14 reconcile outgoing facts by day and scope`。

### Task 15: P3b-15 原生接口及提交结果恢复

**文件**　修改 `src/server/finance/{commands,http,receipts}.ts` 和 `src/app/(frontend)/api/business/{finance,customer/finance}/{route.ts,receipt/route.ts}`。测试 `tests/integration/finance-outflow-http.ts`。

**接口**　沿用 `financeCommand`、`customerFundsCommand`、`readFinanceReceipt`，不增旁路。

- [x] 1. 真实 HTTP 测跨站、超长、多余字段、旧会话、换人、两客户互查、猜键、撤权、错库、损坏签名及提交成功后断线重启。
- [x] 2. 运行 `node scripts/test-crm.mjs finance-outflow-http`，确认上述缺口。
- [x] 3. 同源原生会话、无缓存、只收意图。400 格式、401 身份、403 动作、404 越界、409 冲突、503 不可核。仅提交结果不明返回 commit-unknown，渠道 unknown 是已提交业务状态。按原键原文查证，找不到可靠回执则人工处理。
- [x] 4. 复跑定点，复跑 `finance-http`。一次提交只产生一次尝试，原生接口、CMS 展开、错误和日志均无凭证、供价及他人信息。
- [x] 5. 按执行约定检查并提交 `P3b-15 recover native outflow requests safely`。

### Task 16: P3b-16 员工处理与财务复核

**文件**　修改 `src/components/finance/{GrantDesk,OwnerFunds,StaffFunds,FinanceDesk}.tsx`，新增同目录 `OutflowDesk.tsx` 与样式。补充 `src/lib/finance/work-actions.ts` 及 `src/server/finance/{outflow-work,outflow-access,outflow-roles,http,refund-basis,refund-holds,outflow-attempts,settlements}.ts`，由服务端投影授权动作并组装命令。测试 `tests/integration/{finance-outflow-desk,finance-remittance}.ts`。

**接口**　复用 14 投影和 15 原键查询，按当笔权限显示申请、补证、批准、执行、核实与异常待办。

- [x] 1. 在真实浏览器测负责人、主管、财务、管理员换号、自核、失焦、并发旧页、未知结果和部分争议。
- [x] 2. 运行 `node scripts/test-crm.mjs finance-outflow-desk`，确认上述缺口。
- [x] 3. 分列可退、占额、已退、可结、实付、争议及追偿。审批前展示分项去向和依据，提交前重读版本。未知只有查证入口。失焦清敏感值，恢复重验。权限不足不把数据下发给浏览器。
- [x] 4. 复跑定点，桌面、窄屏和键盘走完两人复核、分段补证及部分结算，复跑 `finance-staff-ui` 和 `finance-desk`。
- [x] 5. 按执行约定检查并提交 `P3b-16 separate staff and finance outflow queues`。

### Task 17: P3b-17 两处客户入口与企业自费隔离

**文件**　修改 `src/components/customer/{CustomerFunds.tsx,FundsActions.tsx,funds-session.ts,customer-funds.css}`。原生入口和当笔投影涉及 `src/server/finance/{customer-overview,customer-refunds,http,refund-plan}.ts`。测试 `tests/integration/finance-outflow-customer.ts`，扩展 `tests/helpers/{finance-allocate-fixture,finance-gate-fixture,finance-outflow-access}.ts`。

**接口**　共用 15 的客户请求和独立同意动作，不从报价、交付验收、企业代表或 AI 继承权限。

- [x] 1. 两客户入口测三名访客、两晚接待、个人自费租车、加时两小时与第二批复订。拒绝、超时、撤权、未知、双标签和迟到响应分别验证。
- [x] 2. 运行 `node scripts/test-crm.mjs finance-outflow-customer`，确认上述缺口。
- [x] 3. 按本人显示申请、计算依据、同意、处理中、待查证及核实结果。默认不勾选，版本冲突清空旧同意。换主体清旧视图，断线只查原键。T25 个人加项缺确认或资金未知不加时，原约保留，确认后重验且仅记一次。未开放代表切换用独立原生会话负测。
- [x] 4. 复跑定点，复跑 `finance-customer-ui`，窄屏、桌面、键盘均可查原请求，企业看不到个人款，客户看不到内部成本、佣金和他人去向，复订不继承授权。
- [x] 5. 按执行约定检查并提交 `P3b-17 show scoped refund progress in both customer entries`。

### Task 18: P3b-18 组合验收、只读恢复与 P3c 交接

**文件**　新增 `tests/helpers/finance-outflow-journey.ts`，修改 `tests/helpers/{finance-restore,finance-restored-read}.ts`、`src/server/finance/upgrade-preview.ts` 和 `tests/integration/finance-restore.ts`。测试 `tests/integration/finance-outflow-acceptance.ts`。

**接口**　沿用 F19 备份指纹、F20 实际服务链，向 P3c 提供按来源事件、用途和版本去重的授权事实。

- [x] 1. 故意漏一笔未知占额、打乱来源、破坏签名、重复升级、恢复到非空库、错物理库和旧程序回放，验证均能发现。
- [x] 2. 运行 `node scripts/test-crm.mjs finance-outflow-acceptance`，确认上述缺口。
- [x] 3. 按下表跑互斥分支，原单据及回执保留。空库和含 C11、F20 及未决退付的前版／当前库分别验证升级适用性、重复执行与独立空库恢复。按主键上界和源摘要续跑。比对全表指纹、序列、唯一约束、证据引用、密钥版本、余额与原键。关写保留历史，禁止破坏性 down，只做前向修复。
- [x] 4. 复跑定点，执行下方全量表。恢复副本只读，模拟截止后外部未知逐笔补核，未清不解锁、不重发。核查旧库名称及 OID 未变，新增临时库剩余零。
- [x] 5. 按执行约定检查并提交 `P3b-18 prove G2 recovery and hand off to P3c`。

## G2 验收与交接

| 证据                        | 分支与预期                                                                                                                                                                             | 对应批次         |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| FIN01–04、06，T11           | 原 F20 主路径重放。10 小时已核 1,000，保留 300，剩余 7×120=840。拒签不动账，重签逐笔转 700 再补 140，实收 1,140，兄弟项 200 仍欠。另从转用前的同一状态测试退款与转分竞争，不得既转又退 | 04–09、18        |
| FIN05，T10                  | SIM-02 不与 F20 混账。并发、部分成功、未知、释放、补款和更正逐笔验算                                                                                                                   | 01、06–09、12    |
| FIN07，T12、T18             | F20 缺证留待核。独立 T18 成功替补分支分别核算两人，另跑取消、已付调整、代收争用和直收                                                                                                  | 10–14            |
| FIN08、10                   | 原键跨重启、审计回滚、权限变化、三角色和两客户入口、库归属与恢复只读                                                                                                                   | 03–05、08、14–18 |
| T25、T27、T30、T31 适用部分 | 个人加项不串账、直收押金、争议分段和费率版本。另记未验证的人工、门户、质量复训和真机事项                                                                                               | 10–13、16–18     |
| FIN09、T13、T19 移交        | 交付来源、实际供应成本与付款、佣金及调整、缺项和待追回清单。P3c 再做工时、归因、跨月分摊和贡献 900／600／170、T19 的 250，缺成本隐藏贡献                                               | 12–14、18        |

**最终全量命令。** 每项单记退出码及对应 SHA。先 `npm run check`，逐项 `node scripts/test-crm.mjs finance`、`node scripts/test-crm.mjs delivery`、`node scripts/test-crm.mjs quote-snapshot`、`npm run test:crm`，另起新库 `npm run test:modules`，再验 `node scripts/test-crm.mjs support-handoff`。核对 finance 聚合实际执行清单，原 18 组和新增 16 组均不得漏跑，不能把未注册的模式当成功。

按 [CI](../../../.github/workflows/ci.yml) 独立迁移库与安全前置运行 `npm run payload -- migrate`、`npm run build`、`npm run local:init`、`npm run test:business`、`npm run test:workflow`、`npm run test:reporting`、回环服务下 `npm run test:reporting:http`，最后单独 `npm run test:permissions:business`，避免停用夹具管理员影响后续测试。记录失败和复跑，不共用开发库。

**2026-12-27 收尾。** #317 已合并，主线 CI #1624 通过。G2 按虚构数据隔离验收结束，见[收尾交接](../../handoffs/shanghai-p3b-closeout-p3c-plan.md)。下一步评审[P3c 分批评审稿](2026-12-27-shanghai-p3c-operating-metrics.md)。B01–B08、真实渠道与 P4 准入继续单列。
