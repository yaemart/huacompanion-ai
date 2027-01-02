# 上海 P3c · 工时、成本归因与经营分析 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让经营者逐单解释华伴实际投入、取得的服务收入和直接贡献，用同一套证据判断哪些服务值得继续做、哪些适合外包、哪些入口真正节省人工。

**Architecture:** 在现有 CRM、交付、资金和报表模块之间增加内部经营记录及按截止点重算的只读视图。财务授权人核对资金来源，经营人员只取获准字段。实际工时、直接费用、分摊和改归因各自留痕，原报价、资金账和历史绩效保持独立。

**Tech Stack:** Node 24.22.1、TypeScript、Next.js App Router、Payload、PostgreSQL 15、现有 node:test 与隔离集成运行器。沿用锁文件。

**Spec:** [P3 设计第 8、9 节](../specs/2026-12-18-shanghai-p3-finance-design.md) · [08 指标字典](../../planning/shanghai-first-orders/08-metrics.md) · [10 验收](../../planning/shanghai-first-orders/10-migration-acceptance.md) · [18 路线图 G3](../../planning/shanghai-first-orders/18-release-roadmap.md)

**2027-01-02 第五批实施。** [P3b 收尾](../../handoffs/shanghai-p3b-closeout-p3c-plan.md)与本计划已随 #318 合并。第 01 批[交接](../../handoffs/shanghai-p3c-01-operating-basis.md)随 #321 合并，主线 #1638 通过。第 02 批[交接](../../handoffs/shanghai-p3c-02-operating-storage.md)随 #322 合并，主线 #1643 通过。第 03 批[交接](../../handoffs/shanghai-p3c-03-operating-access.md)随 #323 合并，主线 #1648 通过。第 04 批[交接](../../handoffs/shanghai-p3c-04-operating-time.md)随 #324 合并，主线 #1653 通过。第 05 批[交接](../../handoffs/shanghai-p3c-05-operating-cost.md)记录费用与包含关系验证。勾选表示本分支已执行，合并与主线验收单独记录。06–15 尚未实施，未批准真实经营。

| 顺序  | 交付物                         | 经营问题与进入下一组的条件                                   |
| ----- | ------------------------------ | ------------------------------------------------------------ |
| 01–03 | 口径、隔离存储、动作权限       | 谁能记录或复核哪一单，历史来源能否重放，撤权后能否及时停止   |
| 04–07 | 工时、成本、分摊、渠道归因     | 一分钟或一笔钱能否追到唯一来源，未成交和未分完的费用去了哪里 |
| 08–11 | 财务核对、贡献、漏斗、供应质量 | 能否分清现金与已履约收入，解释直做、外包和助手入口的差异     |
| 12–14 | 员工补录、报表与导出、界面     | 能否从缺口定位责任人，补证后重算，按相同范围复核导出         |
| 15    | 同单回放、升级恢复、独立验收   | G3 证据是否齐全，哪些真实工作仍留给 P4                       |

## Global Constraints

- 01 从获准后的最新 `origin/main` 开始。第 n 批依赖前一批合并及其主线 CI 全绿。一个任务分支、一个草稿 PR、一名整合者，合并由用户决定。共享索引只串行添加短链接。03 后复估工程日，按[候选日历](../../planning/shanghai-first-orders/18-release-roadmap.md)顺延缺证批次。
- 编码前读 AGENTS、对应交接和本机 `node_modules/next/dist/docs/` 相关指南。用 `nvm use`、`npm ci`。只在独占虚构库验证，运行前核实目标、角色、备份与清理范围。禁止接真实渠道、模型或客户。无资金写入、门户、自动处罚、会员售卖、自动定价或扩城开关。
- CNY、USD、EUR、GBP、AED 分主体分币种展示。单笔正金额 1 至 1,000,000,000 个最小单位，调整另带方向。明细 bigint，汇总 numeric／BigInt，JSON 金额用十进制整数字符串。禁止浮点或跨币加总。算例为元，测试中的 CNY 转分。零成本须有不适用或已核实依据。
- 记录发生时间、原偏移、录入时间、截止事件和规则版本。上海经营日按 Asia/Shanghai 自然日，周一开周，区间左闭右开。咨询创建周、交付月、核实收付的发生日各用自己的分母。补录形成新版本，旧报表可复算。
- 任何必须项缺失、过期、来源变化或权限不足，按授权列已知金额和缺口，隐藏受影响的完整贡献与比率。合计带覆盖数，完整子样本单列。分母为零显示不适用，样本显示 2/5（40%）。禁止把无权读取的记录数当作缺失数。
- [经营手册 B06](../../planning/shanghai-first-orders/12-operating-manual-working.md)仍待负责人确认。正式分钟成本、创始人计价、币种、舍入层级、有效期和批准人，获客分摊基准、归因证据优先级、转化观察期与决策阈值均不预填。可用显式标记的虚构版本测试。90 天复购沿用指标字典。真实演练依 B01–B08 分项批准。

## Review Focus

1. 咨询转单、助手回站或换渠道后仍是同一来源。04、07、10 验分钟只计一次，旧归因保留。
2. 两个连接同时跨月分摊，或已分完才冲回原费用。06 验总量守恒、残额和历史截止点。
3. 原方退出、替补未付、退付未知或部分交付尚无供价。08、09 验应计与实付分列，缺证不报完整贡献。
4. 企业联系人自费、跨企业切换或导出中撤权。03、13、14 验授权先于统计，列表、总计、导出和浏览器一致。
5. 低分被纠正、重复投诉或首付跨周，旧绩效可能漂移。10、11、15 验历史快照、真实负评和 B15 基线。

## 文件分工和共用约定

- 下文 `O/` 代表拟建的 `src/server/operating/`，`L/` 代表拟建的 `src/lib/operating/`。纯计算不连数据库。新增类型由首次产出的同名模块导出。仅传入服务端查到的身份和范围。
- 01 在 `L/types.ts` 定义共用值。Money 为币种与 amountMinor，Source 为 sourceType、event、purpose、version，外层按记账主体隔离。Anchor 为咨询、服务单、履约段或渠道期间的互斥引用。Cut 包含截止时间、各源上界与规则摘要。Result 保存已知值、缺口代码与覆盖数。
- 02 在 `O/store.ts` 定义 Context（Payload 与 CrmActor）、Tx（同一数据库事务）、Receipt（请求键、原文摘要与结果版本）。03 的 Scope 绑定动作、主体、服务范围和权限版本。04–07 的命令均含请求键、来源、锚点、预计版本、发生时间、理由及证据引用。先授权并锁定来源，复查版本，同事务写记录、审计、回执。相同键同文查原结果，异文拒绝，未知只查原键。冲正追加反向事件。
- 08 由财务端读取 `src/server/finance/operating-facts.ts` 的 `readOperatingFacts(p, user, caseID)`。该接口要求公司及涉及供应方的核对授权，覆盖出款和交付。入款、已履约对价与内部工时仍要分别补证。不得为读报表扩大资金权限，禁止存放原始凭证、证件、对话、提示词或联系方式。
- 集成任务首次增加模式时，将对应测试登记到 `scripts/lib/finance-target.mjs`，核对 `scripts/test-crm.mjs`、`tests/helpers/finance-preflight.mjs` 和服务端用途校验。先证明指定测试确实执行，未知模式、目标错误和静默跳过均不能作为红测或通过。保留原 34 组清单。记录聚合耗时，接近 75 分钟时按独立库拆 CI 作业，核对并集、清理与取消探针。
- 每批最后一项都包括运行 `npm run check` 和受影响集成，更新独立中文小结及 `docs/handoffs/shanghai-p3c-NN-主题.md`，记实际命令、退出码、未验项与迁移。最终 fetch 后核对组合、提交、推送并比对远端 SHA，复核 PR 两轮 CI 及意见。下列断言约定为测试内的虚构夹具，测试名与期待值用于验收。01、09–11 单元测试使用 node:test，其他批次用集成模式。

---

### Task 1: P3c-01 · 冻结计算口径与来源标识

**文件**　新建 `L/types.ts`、`L/basis.ts`。新增测试 `tests/operating-basis.test.ts`。

**接口**　依赖 [08 指标字典](../../planning/shanghai-first-orders/08-metrics.md)与资金金额边界。提供 `costOf(minutes: bigint, rate: Rate | null): Result<Money>`。

- [x] 写用例 `rateBoundary`。60 分钟 × 每分钟 25 分得 1500 分。缺单价返回待核，预算零不算偏差率。验费率变更前后、负分钟、超限单项和大额合计不丢位。

- [x] 执行 `node --experimental-strip-types --test tests/operating-basis.test.ts`，确认因缺少 `costOf` 或上述断言失败。

- [x] 实现币种、来源、锚点和金额校验。Rate 保存版本、每分钟有理数价格、舍入规则与生效区间。按批准粒度统一舍入，禁止随意拆行改变成本。总价、折扣、费用、工时与计费单位分列。

- [x] 重跑 `node --experimental-strip-types --test tests/operating-basis.test.ts`，逐条核对断言及退出码 0。

- [x] 完成共用检查与交接，提交主题 `P3c-01 冻结计算口径与来源标识`。

### Task 2: P3c-02 · 经营记录、版本与隔离升级

**文件**　新建 `O/store.ts`、`O/schema.ts`、`O/upgrade.ts`，核对 `src/server/finance/storage.ts` 的版本约束。新增测试 `tests/integration/finance-operating-storage.ts`。

**接口**　依赖 01 的 Source、Anchor、Cut。提供 `withOperatingTx<T>(ctx: Context, run: (tx: Tx) => Promise<T>): Promise<T>`。

- [x] 写用例 `upgradeTwice`。空库和已含 P3b 的库各升两次，旧回执摘要不变。跨主体引用、异文重放和审计失败写入均失败，断点续跑无重复。

- [x] 执行 `node scripts/test-crm.mjs finance-operating-storage`，确认因缺少 `withOperatingTx<T>` 或上述断言失败。

- [x] 使用独立命名空间、迁移账号和只追加事件表。建立主体范围外键、来源唯一约束、回执、审计和截止版本。按主键上界只读盘点旧数据，缺证列缺口。提供升级、只读回退与恢复步骤，避免改动原资金版本。

- [x] 重跑 `node scripts/test-crm.mjs finance-operating-storage`，另跑 `node scripts/test-crm.mjs finance-storage`，逐条核对断言及退出码 0。

- [x] 完成共用检查与交接，提交主题 `P3c-02 经营记录、版本与隔离升级`。

### Task 3: P3c-03 · 补录、复核与查看权限

**文件**　新建 `O/access.ts`，复用 `src/server/crm/access.ts`、`src/server/finance/grants.ts`。新增测试 `tests/integration/finance-operating-access.ts`。

**接口**　依赖 02 的 Context、Tx 和既有 CRM 可见范围。提供 `requireOperatingScope(tx: Tx, ctx: Context, action: Action): Promise<Scope>`。

- [x] 写用例 `selfPayScope`。同一联系人在甲、乙两企业及个人单分别付款。仅甲范围不能读另两单的存在、行数或金额。补录者不能审批本人费率，撤权后旧请求拒绝。

- [x] 执行 `node scripts/test-crm.mjs finance-operating-access`，确认因缺少 `requireOperatingScope` 或上述断言失败。

- [x] 区分本人录时、费用补录、独立批准、财务核对、归因更正、汇总、明细及导出。按服务单与付款主体取权限交集，查询前及返回前重验。客户、伙伴、外部助手无内部入口。

- [x] 重跑 `node scripts/test-crm.mjs finance-operating-access`，另跑 `node scripts/test-crm.mjs finance-grants`，逐条核对断言及退出码 0。

- [x] 完成共用检查与交接，提交主题 `P3c-03 补录、复核与查看权限`。

### Task 4: P3c-04 · 真实内部工时与成本版本

**文件**　新建 `O/time.ts`、`O/rates.ts`，比对 `src/server/delivery/execution.ts`。新增测试 `tests/integration/finance-operating-time.ts`。

**接口**　依赖 01 的 costOf、03 的 requireOperatingScope。提供 `recordTime(ctx: Context, input: TimeEntry): Promise<Receipt>`。

- [x] 写用例 `minutesOnce`。未成交 20 分钟保留。另一咨询售前 15 转单并补现场 45 后共 60 分钟。外部报工 180 分钟不自动变为内部人工。跨费率日、重叠、更正与重试逐项验。

- [x] 执行 `node scripts/test-crm.mjs finance-operating-time`，确认因缺少 `recordTime` 或上述断言失败。

- [x] TimeEntry 绑定人员、自然日、咨询或单段、分钟、角色和适用版本。分售前、准备、交通等待、现场、售后，另标协调、创始人和返工子集。按日补录，跨日拆开。转单建立关联，原分钟不复制。锁定历史单价，按段对比预算。

- [x] 重跑 `node scripts/test-crm.mjs finance-operating-time`，另跑 `node scripts/test-crm.mjs delivery`，逐条核对断言及退出码 0。

- [x] 完成共用检查与交接，提交主题 `P3c-04 真实内部工时与成本版本`。

### Task 5: P3c-05 · 实际费用及包含关系

**文件**　新建 `O/cost.ts`、`L/cost-coverage.ts`。新增测试 `tests/integration/finance-operating-cost.ts`。

**接口**　依赖 02 的来源约束、03 的复核权、04 的人工来源。提供 `recordCost(ctx: Context, input: CostEntry): Promise<Receipt>`。

- [x] 写用例 `coveredFee`。供应价中已含交通费不得再扣。一次模型调用重复上报只记一次，实际收费的第二次重试另记。渠道内含佣金、免费调用、人工接管、缺账单和期间固定费分别核对。

- [x] 执行 `node scripts/test-crm.mjs finance-operating-cost`，确认因缺少 `recordCost` 或上述断言失败。

- [x] CostEntry 记录原始票项、承担方、发生日、渠道期间或订单锚点、币种、金额、费用类别及已含子项。来源键防重放，跨类别按同一凭据行及覆盖金额防重复。供应和佣金待 08 对应，手填只作核对依据。模型仅留计费事件、模型版本和可核实用量。

- [x] 重跑 `node scripts/test-crm.mjs finance-operating-cost`，逐条核对断言及退出码 0。

- [x] 完成共用检查与交接，提交主题 `P3c-05 实际费用及包含关系`。

### Task 6: P3c-06 · 未成交成本和跨月分摊

**文件**　新建 `O/allocation.ts`、`L/allocation.ts`。新增测试 `tests/integration/finance-operating-allocation.ts`。

**接口**　依赖 04 的未成交分钟、05 的 CostEntry。提供 `allocateCost(ctx: Context, input: CostAllocation): Promise<Receipt>`。

- [ ] 写用例 `concurrentSplit`。原项 100，两个真实连接跨月竞争 70 和 50，不能同时成功。若先入 70，剩 30，再分 30。冲回 20 后可分 20，旧月仍可复算。验零分母、尾分及转单。

- [ ] 执行 `node scripts/test-crm.mjs finance-operating-allocation`，确认因缺少 `allocateCost` 或上述断言失败。

- [ ] CostAllocation 按同主体、同币种、来源、目标、期间与批准方法版本入账。固定锁序，锁后重读，净分配加未分配等于有效原额。按确定顺序分尾分，缺基准则挂起。原额下调先同事务冲回超分项。未成交人工进入获客池一次，转单先冲原分摊，退款保留获客成本。

- [ ] 重跑 `node scripts/test-crm.mjs finance-operating-allocation`，逐条核对断言及退出码 0。

- [ ] 完成共用检查与交接，提交主题 `P3c-06 未成交成本和跨月分摊`。

### Task 7: P3c-07 · 首触、最终归因与调整

**文件**　新建 `O/attribution.ts`，核对 `src/server/finance/operating-facts.ts` 的佣金来源。新增测试 `tests/integration/finance-operating-attribution.ts`。

**接口**　依赖 03 权限与 06 的分配版本。提供 `reviseAttribution(ctx: Context, input: AttributionChange): Promise<Receipt>`。

- [ ] 写用例 `assistantReturn`。助手转网站、人工接手、重发报价仍一笔需求。首触 A 改最终归因 B 后两版可查。已结佣金未核回差额前显示待核，重复更正无第二笔差额。

- [ ] 执行 `node scripts/test-crm.mjs finance-operating-attribution`，确认因缺少 `reviseAttribution` 或上述断言失败。

- [ ] 分存首触、提交入口、站内 AI 参与、确认角色、交付方式、推荐关系与最终归属。凭已核实的需求关联去重，缺证标未知。独立复核前后值、依据、原因、责任人与生效日。差额交回 P3b-12 原流程，08 按调整事件核销，禁止直接改付款。

- [ ] 重跑 `node scripts/test-crm.mjs finance-operating-attribution`，另跑 `node scripts/test-crm.mjs finance-commission`，逐条核对断言及退出码 0。

- [ ] 完成共用检查与交接，提交主题 `P3c-07 首触、最终归因与调整`。

### Task 8: P3c-08 · 核对收付、已履约对价及供应成本

**文件**　新建 `O/facts.ts`、`O/earned.ts`，复用 `src/server/finance/read.ts`、`operating-facts.ts`、`daily-report.ts`。新增测试 `tests/integration/finance-operating-facts.ts`。

**接口**　依赖 readOperatingFacts、07 的已核归因与 03 的 Scope。提供 `reviewFacts(ctx: Context, caseID: number, cut: Cut): Promise<ReviewedFacts>`。

- [ ] 写用例 `replacementAndRefund`。T18 原方 100、替补 240，部分付款仍应计 340。争议冻结、核退、冲正、跨单转用、代收划付和直收押金分项可追。报工 60 只批 30 时缺 30，未知退款不扣已核实现金。

- [ ] 执行 `node scripts/test-crm.mjs finance-operating-facts`，确认因缺少 `reviewFacts` 或上述断言失败。

- [ ] 有完整核对权者在一致截止点取入款与出款，按原签约版本、服务行、履约验收和退款归属形成已履约对价，缺对价证据待核。按 event、purpose、version 及 sourceType 消费一次，混合方向逐个 portions 核对。应付净额与明细互校，不能同时扣减。复核后只发布最少字段与摘要，来源变化即失效。

- [ ] 重跑 `node scripts/test-crm.mjs finance-operating-facts`，另跑 `node scripts/test-crm.mjs finance-outflow-acceptance`，逐条核对断言及退出码 0。

- [ ] 完成共用检查与交接，提交主题 `P3c-08 核对收付、已履约对价及供应成本`。

### Task 9: P3c-09 · 分币种贡献与完整度

**文件**　新建 `L/contribution.ts`。新增测试 `tests/operating-contribution.test.ts`。

**接口**　依赖 04–06 已归属投入和 08 的 ReviewedFacts。提供 `calculateContribution(input: CaseInputs): Result<Contribution>`。

- [ ] 写用例 `fin09AndT19`。FIN09/T13 收 1000 含代收 300，履约 700 退服务费 100，净流入 900、服务收入 600，扣直接成本 150、人工 200、获客 50、佣金 30 后为 170。T19 另单 800 − 50 − 340 − 100 − 60 = 250。再计模型 8、渠道 12 得 230，渠道已含则 242。

- [ ] 执行 `node --experimental-strip-types --test tests/operating-contribution.test.ts`，确认因缺少 `calculateContribution` 或上述断言失败。

- [ ] 从核实入款扣核实退款，供应实付另列。按履约对价净额扣已发生直接费用、内部人工、获客、佣金与尚未覆盖的模型／渠道支出。并列预算、现金收支与应计贡献，固定费另列。收入非正不算贡献率。再验负贡献、跨币、缺工时、未补供价、T31 旧单与复订各取原版本，优惠只扣一次。

- [ ] 重跑 `node --experimental-strip-types --test tests/operating-contribution.test.ts`，逐条核对断言及退出码 0。

- [ ] 完成共用检查与交接，提交主题 `P3c-09 分币种贡献与完整度`。

### Task 10: P3c-10 · 漏斗、首付、企业复订与来源

**文件**　新建 `L/cohort.ts`，复用 `src/lib/reporting.ts` 的 mondayChina。新增测试 `tests/operating-cohort.test.ts`。

**接口**　依赖 07 的需求关系、08 的已核付款及 CRM 主体。提供 `summarizeCohort(rows: Demand[], cut: Cut): CohortReport`。

- [ ] 写用例 `crossWeekAndRepeat`。5 个合格咨询中 2 个确认、1 个核实首付，分别显示 2/5（40%）、1/5（20%）。跨周确认仍回原周。两版报价只算一次。T25 验企业访客个人自费。另验同企业不同联系人、89 天未成熟和第 90 天边界。

- [ ] 执行 `node --experimental-strip-types --test tests/operating-cohort.test.ts`，确认因缺少 `summarizeCohort` 或上述断言失败。

- [ ] 按人工核实可联系且可承接的去重需求建组。报价成交用发过有效报价的服务单作分母。按已核 CRM 主体去重，未归档单列。CAC 用渠道获客月投入含人工除首次付款新客。首次履约完成后满 90 天者才进入复购分母，窗口内另单再付计一次，取消退款注记。核实转介绍与伙伴带客分开，列未成交主因、未知和存量回站。

- [ ] 重跑 `node --experimental-strip-types --test tests/operating-cohort.test.ts`，逐条核对断言及退出码 0。

- [ ] 完成共用检查与交接，提交主题 `P3c-10 漏斗、首付、企业复订与来源`。

### Task 11: P3c-11 · 服务商质量、人工负担与助手效果

**文件**　新建 `L/quality.ts`、`L/channel-comparison.ts`。新增测试 `tests/operating-quality.test.ts`。

**接口**　依赖 04 的分钟、09 的 Contribution、10 的 CohortReport。提供 `summarizeQuality(rows: QualityFact[], cut: Cut): QualityReport`。

- [ ] 写用例 `correctedReview`。同单两次投诉只计一单，工时照实累计。T32 误评复核后重算，原记录和真实负评可追。未知到场结果不进准时率，客户取消不算供应取消。A03 关闭模型后保留接手时间。

- [ ] 执行 `node --experimental-strip-types --test tests/operating-quality.test.ts`，确认因缺少 `summarizeQuality` 或上述断言失败。

- [ ] 按第 08 章分别用邀请、任务、段和服务单去重，计算接受、准时、归责取消、返工投诉、动作完成、目标实现、标准化、主备覆盖和创始人介入率。按城市、动作、交付方式、月份与执行主体同组对比贡献和协调分钟。按语言和复杂度比较自办反馈、客户支出、已解决咨询模型成本、纠错及接管。入口转移单列，不推断增量。无门户时人工核对邀请及主备记录，尚无委托入口的撤权、重复生效、未知结果和处置时长标为未采集。

- [ ] 重跑 `node --experimental-strip-types --test tests/operating-quality.test.ts`，逐条核对断言及退出码 0。

- [ ] 完成共用检查与交接，提交主题 `P3c-11 服务商质量、人工负担与助手效果`。

### Task 12: P3c-12 · 补录、更正、复核与原键查询

**文件**　新建 `O/commands.ts`、`O/observations.ts`、`src/app/(frontend)/api/operating/route.ts`。新增测试 `tests/integration/finance-operating-commands.ts`。

**接口**　依赖 03–08 的命令与 10、11 的人工观察字段。提供 `executeOperating(ctx: Context, input: unknown): Promise<Receipt>`。

- [ ] 写用例 `unknownThenRetry`。补录售前分钟后模拟响应丢失，重启按原键恢复。同键异文、陈旧版本、自批、撤权和审计失败均不新增记录。误评更正须独立证据。

- [ ] 执行 `node scripts/test-crm.mjs finance-operating-commands`，确认因缺少 `executeOperating` 或上述断言失败。

- [ ] 执行白名单分派和原请求查询。覆盖费率与分摊批准、时间、成本、归因、财务核对、购买与未成交原因、邀请结果、目标、投诉与纠错。伙伴首期仅作人工账单核对。自动事件和补录分别标来源，金额或主体不得由浏览器推定。复用现有站内鉴权与请求校验，仅返回范围内的回执和待办。

- [ ] 重跑 `node scripts/test-crm.mjs finance-operating-commands`，逐条核对断言及退出码 0。

- [ ] 完成共用检查与交接，提交主题 `P3c-12 补录、更正、复核与原键查询`。

### Task 13: P3c-13 · 经营报表、只读权限与 CSV

**文件**　新建 `src/server/reporting/operating.ts`，扩展同目录 `service.ts` 与 `src/app/(frontend)/api/reporting/route.ts`，复用 `csv-audit.ts`。新增测试 `tests/integration/finance-operating-reports.ts`。

**接口**　依赖 03 的 Scope、08 的核对版本、09–11 指标及 reportingRead、reportingExport。提供 `operatingReport(ctx: Context, query: ReportQuery): Promise<OperatingReport>`。

- [ ] 写用例 `exportRevoked`。同一范围下行、合计、CSV 数字一致。跨企业筛选、翻页间来源变化、撤权、审计失败及公式样式文本分别验。旧 B15、quoteV3ReportingMetrics 与月绩效导出样本不变。

- [ ] 执行 `node scripts/test-crm.mjs finance-operating-reports`，确认因缺少 `operatingReport` 或上述断言失败。

- [ ] 按授权范围先过滤再聚合。咨询周、交付月、现金日期分表，核对条数完整度和余额。保留主体、服务、渠道、交付方式、币种和质量维度。绑定截止摘要分页，变化重查。按权限显选字段、审计成功后导出，不共享缓存。保持原默认报表与 `src/server/performance/monthly-export.ts` 口径。

- [ ] 重跑 `node scripts/test-crm.mjs finance-operating-reports`，另跑 `npm run test:reporting` 和 `npm run test:reporting:http`，逐条核对断言及退出码 0。

- [ ] 完成共用检查与交接，提交主题 `P3c-13 经营报表、只读权限与 CSV`。

### Task 14: P3c-14 · 员工录入、财务核对与经营者视图

**文件**　新建 `src/components/reporting/OperatingEntry.tsx`、`OperatingReport.tsx`，接入同目录 `OperationsOverview.tsx` 及员工入口 `src/app/(frontend)/crm-center/page.tsx`。新增测试 `tests/integration/finance-operating-desk.ts`。

**接口**　依赖 12 的回执、13 的 OperatingReport。提供 `OperatingReportView(props: ReportProps): ReactElement`。

- [ ] 写用例 `switchSubject`。窄屏补录、重复提交、断线恢复、切换个人和企业、撤权后返回、键盘操作、导出拒绝逐项验证。成本缺失显示责任项且不展示完整贡献，收入非正的比例显示不适用。

- [ ] 执行 `node scripts/test-crm.mjs finance-operating-desk`，确认因缺少 `OperatingReportView` 或上述断言失败。

- [ ] 按能力展示本人录时、独立复核与报表区。录时人无需报表权限。显示样本、截止、版本、完整度、原值和更正原因。切换主体清空旧数据及进行中请求。提供授权范围内的补证入口。附人工复核路径，浏览器模拟与 M05 真机分记。

- [ ] 重跑 `node scripts/test-crm.mjs finance-operating-desk`，另跑 `npm run test:reporting:http`，逐条核对断言及退出码 0。

- [ ] 完成共用检查与交接，提交主题 `P3c-14 员工录入、财务核对与经营者视图`。

### Task 15: P3c-15 · G3 整单组合、恢复与交接

**文件**　新建 `tests/helpers/operating-replay.ts`，扩展 `tests/helpers/finance-restore.ts`、`tests/helpers/finance-restored-read.ts` 的恢复比对。新增测试 `tests/integration/finance-operating-acceptance.ts`。

**接口**　依赖 01–14 的同一虚构实例、原资金升级及只读恢复工具。提供 `compareOperatingCut(before: OperatingDigest, restored: OperatingDigest): void`。

- [ ] 写用例 `restoreAndRecompute`。独立恢复前后逐来源、分币种、摘要、版本、余额、未分配和缺口一致。副本拒写，旧回执及 B15 不漂移。独立验证下列四案，禁止把不同分支的金额拼成一单。

- [ ] 执行 `node scripts/test-crm.mjs finance-operating-acceptance`，确认因缺少 `compareOperatingCut` 或上述断言失败。

- [ ] 在同一业务源上从录入到报表跑通，原库与独立恢复库分别复算，覆盖授权、审计失败、重启、双连接和迁移重入。核对聚合实际执行清单与清理，提交 G3 证据和 P4 未决表。

- [ ] 重跑 `node scripts/test-crm.mjs finance-operating-acceptance`，另跑 下文全量回归，逐条核对断言及退出码 0。

- [ ] 完成共用检查与交接，提交主题 `P3c-15 G3 整单组合、恢复与交接`。

## G3 验收与移交

| 独立虚构场景                     | 必须可复算的结果                                                                                                      |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| 直做、代收、部分退服务费         | FIN09/T13 的 900、600、170 各回到原行。供应方实付、押金、未核退付和固定费分列                                         |
| 外包成功替补及另案取消           | T18 乙的 240 中已付 100、争议 60、到期 80。T19 贡献 250，缺工时隐藏。取消案另验资金回转、未结追偿和单独留存的获客成本 |
| 企业团体、个人自费和复订         | T25 自费加时只进个人范围。T31 复订新价与旧约并存。T32 凭证纠错前后两版可查。另一企业、导出和撤权后均无越界            |
| 未成交、助手回站、转单及跨期渠道 | 获客人工不丢，模型与渠道费用一次归属，复算 230／242。区分未到期、未知来源和已核零费用。A03 仅验虚构费用和接管记录     |

**全量回归。** 按 [CI](../../../.github/workflows/ci.yml) 分配独立临时库，先 `npm run check`，再分别执行 `node scripts/test-crm.mjs finance`、`node scripts/test-crm.mjs delivery`、`node scripts/test-crm.mjs quote-snapshot`、`npm run test:crm`、`npm run test:modules`、`node scripts/test-crm.mjs support-handoff`。按上述设计，原 34 组加 11 组新集成，另有 4 组纯计算。逐个核对模式名与实际运行结果，拆分作业时记录等价命令。

另用独立迁移库执行 `npm run payload -- migrate`、`npm run build`、`npm run local:init`、`npm run test:business`、`npm run test:workflow`、`npm run test:reporting`、回环服务下 `npm run test:reporting:http`，权限测试 `npm run test:permissions:business` 最后执行。对照原 B15 样本，记录失败、重跑、恢复摘要和库清理，截图及原始报告不进 Git。

**出口。** 逐项登记已验、缺证、未成熟、待经营批准及责任人。缺实现、金额不守恒、越权、无法重放或旧绩效漂移均阻断 G3。对刻意缺证的测试，正确隐藏贡献并可补证后重算才算通过。最后一批合并且对应主线 CI 通过，再登记隔离验收。P4 另验实际人员、授权渠道、模型、真机、备份和五案，限量营业由负责人另行签认。

**经营复盘。** 首 10 单逐案看价格、协调与返工，按月复核[外包和主备](../../planning/shanghai-first-orders/14-provider-platform.md)、[服务商保障与申诉](../../planning/shanghai-first-orders/16-provider-governance.md)，按季比对[智能体渠道](../../planning/shanghai-first-orders/15-agent-access.md)。记录负责人、改进动作与复查日。没有可比样本或批准阈值时不自动调整等级、扩大投放、开放门户或扩城。
