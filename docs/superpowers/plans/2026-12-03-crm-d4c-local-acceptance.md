# D4c 受控本地产品写入验收实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans。用户已确认内联及完整范围，先落设计再依序执行，无需重复索要同一边界批准。

**Goal:** 在默认关闭的前提下，受控随机虚构库真实完成转换、初始化、授权、确认及原键恢复和并发验收。
**Architecture:** 异步产品gate复用D4b父入口且核实实际Payload pool；原事务内初始化；独立runner／Next回环HTTP及真实PG故障／锁／丢响应测试。
**Tech Stack:** Node24.22.1／Next16.4.5／Payload3.92.0／PG15。
**Spec:** docs/superpowers/specs/2026-12-03-crm-d4c-local-acceptance-design.md。

## Global Constraints

- BASE a259d6538631c17294b575e8932ee0453db3144e；独立codex/crm-d4c-local-acceptance，保留native worktree及其他任务。
- 不部署／真实服务／用户库／自动合并；普通／trial／production默认拒绝，不按NODE_ENV单独判断。
- 不改schema／依赖／部署配置；src/scripts目标220、硬限400，不压缩／跳测／豁免。最终因拆出19行共用只读身份核验、修复Next私有目录追踪，增删232；超软目标12行，硬限未变，原因及代价记独立交接。
- 同一完整产品内核；原子性、原正文原键、失权与会话隔离不弱化。独立交接，最终SHA CI实核。

## Review Focus

- 有正确环境URL但实际Payload连接错误，或标记被撤：不能继续放行。
- 普通／非local启动误携带单一开启变量：拒绝产品写，native不自动初始化。
- 新账户marker或session失败：挑战与账户不得部分提交；已有空账户不自动native。
- POST已提交但响应丢失、服务重启、同键改正文或换身份：只恢复原意图，无重复写／资料越权。
- 最后view撤销与确认锁竞争、两联系人能力不同、新报价替换：成功／拒绝语义原子一致。

## Task 1: 受控门禁及原事务native初始化

**Files:** Modify src/server/customer/access-release.ts、access-command.ts、access-cutover.ts、access-imported.ts、service.ts、scripts/test-crm.mjs；Create src/server/customer/access-native.ts、tests/customer-access-release.test.ts、tests/integration/customer-access-acceptance.ts、tests/helpers/customer-acceptance-*.ts/mjs。
**Interfaces:** customerAccessReleased(p?:Payload,req?:TxReq):Promise<boolean>不缓存、异常false；initializeNativeAccess(p:Payload,customerID:number,req:TxReq):Promise<void>仅新建账户事务调用；runner mode customer-access-acceptance生成本轮runID/原库绑定，正式迁移／构建后运行实际HTTP测试。

- [x] **Step1 RED**：默认关闭与非local纯负例，真实guard上下文positive先因原false失败；错pool/标记反例须有正控；runner未知mode先失败。Run node --experimental-strip-types --test tests/customer-access-release.test.ts；node scripts/test-crm.mjs customer-access-acceptance。Expected缺新入口或false拒绝正例。
- [x] **Step2 GREEN**：异步gate及三wrapper await实际p，模式白名单／runID绑定；真实PG验证负例，ordinary closed gate不导入恢复helper／不连接DB。Expected受控正例true，所有负例false且全表无写。
- [x] **Step3 RED→GREEN**：HTTP verify新账户期望native先失败；原事务create分支调用native helper，固定空源digest，追加272锁。customerAvailable仅受控验收允许预种challenge验证；真实SQL marker/session注入失败验证全事务，旧账户仍legacy。Expected账户/marker/session/挑战一致，失败503或500且无部分写。
- [x] **Step4 Commit**：完整check退出0后提交受控gate与测试；测试原普通模式仍503。Expected无新增warning/schema/env部署变化。

## Task 2: 产品HTTP恢复及并发闭环

**Files:** tests/integration/customer-access-acceptance.ts、tests/helpers/customer-acceptance-{http,fixtures,recovery,races,transport}.*；必要最小产品修复仍计同一400上限；docs/crm-d4c-local-acceptance-summary.md、docs/handoffs/crm-d4c-local-acceptance.md、docs/crm-d1-release-evidence.md。
**Interfaces:** Task1 gate依赖实际p和runner本轮归属；原生登录headers、真实fetch与已提交200丢失注入；原请求文本与key由测试持有，不由响应重新生成。

- [x] **Step1 RED→GREEN**：HTTP预检／apply／grant／confirm、各已提交丢响应；apply／confirm重启Next后同body/key恢复，grant同进程原键恢复，对比全表；注入只丢真实成功response，不返回MOCK成功。Expected各仅一次效果，改body/换身份被拒绝；grant跨重启专项为明确延期轻微项。
- [x] **Step2 并发与范围**：企业两联系人、跨客户／团队拒绝；真实锁等待最后view撤销胜及确认胜，换版本409、退出401，原有legacy/独立来源回归。Expected各结果对应已提交顺序，失败无部分业务写。
- [x] **Step3 关闭恢复**：停Next清验收上下文后重启同库，grant/apply为503；marker撤销运行时失败；环境trial/production携带标志仍拒绝。Expected业务表指纹不变，已提交记录保留。
- [x] **Step4 本地组合交付**：check1284/1284、lint0／439、type／1237行宽通过；修正后完整CRM→modules串行退出0；一次fresh整分支复核，6重要单轮RED→GREEN、两轻微延期；中文记录及早期草稿PR191已建。
- [ ] **最终提交门禁**：修正提交后运行node scripts/test-crm.mjs customer-access-acceptance，推送并fetch核对远端一致；最终SHA两套CI／全部8作业／两个订阅步骤／Docker结果实际核实。回执由PR191记录并闭合本项，不为预写自身SHA的未来CI循环提交文档；未完成不得宣称交付通过，不自动合并。
