# D3a2i2 转换原快照与原键恢复实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 转换请求绑定原覆盖与精确回执；旧草稿只读保留，不开放转换。
**Architecture:** 沿既有AccessDraft增加可选cutover元数据；一个纯构建桥进入既有恢复引擎，不新增发送状态机或缓存槽。
**Tech Stack:** Node24.22.1、TypeScript、React、Next、PG15与Chromium。
**Spec:** docs/superpowers/specs/2026-12-02-crm-d1d-cutover-recovery-design.md，用户已确认。

## Global Constraints

- 独立工作区crm-cutover-recovery，BASE cf8d3e4，实施分支codex/crm-d1d-cutover-recovery-impl；原主目录分支与准备文件保留。
- release保持literal false、应用按钮disabled；无可点击新转换入口；成功模拟须明确MOCK，真实HTTP503及零写。
- 原恢复槽、原正文／原键、48,000字符／16KiB限制不变；无schema／迁移／依赖变化。
- 业务源码及runner增删≤400，每行≤200；超限拆独立验收批，不压缩或跳测试。
- 不部署、不访问用户库、不调用真实服务、不自动合并；测试仅隔离随机库。

## Review Focus

- 成功丢响应后track-conflict不是新预检依据；仅已有unknown按原键恢复，不能从空覆盖重建。
- 同数量错ID回执、元数据篡改、同摘要错集合均不能清原键。
- 旧无快照记录可看不等于可重试；401/403精确清理不误删后来记录。
- 账户预检成功不能代替页面锚点核权；锚点404、迟到与换身份应隐藏正文。
- 编辑态换新意图与unknown回放分开；大请求／存储失败零POST，旧grant/revoke不变。

## Task 1: 版本化转换快照及恢复桥

**Files:** Create src/components/customer/cutover-draft.ts；Modify access-draft.ts、access-recovery.ts、useAccessRecovery.tsx（同目录）。
Tests: tests/customer-cutover-recovery.test.ts、tests/customer-access-draft.test.ts；tests/helpers/customer-cutover-recovery-http.ts及crm-http.ts注册。
Docs: 本设计／计划、一页中文小结、handoff、progress。

**Interfaces:**

- CutoverSnapshot={version:1,customerID:number,baselineDigest:string,inquiryIDs:number[],caseIDs:number[],importedViews:number,reviewCases:number[]}。
- AccessDraft增加cutover?:CutoverSnapshot；beginAccessDraft最后增加可选cutover参数（保留expectedReceipt位置）。
- buildCutoverIntent(staffID,customerID,preview,reason,confirmations)返回{input,cutover}，不生成key、不存储。
- Recovery.start保留原三参数，最后增加cutover；内部startCutover(customerID,preview,reason,confirmations)构建桥后调用同一start。
- snapshot增加canRetry:boolean（仅当前已核权且允许重放）；legacy无元数据只读，locked保持true，界面重试原生disabled。
- 转换load先用原grants GET核页面锚点（相同customer/target/actor），再读并完整验证cutover-preview。
  同摘要须精确集合；不同摘要仅unknown允许原键重放；blocked仅单个track-conflict且unknown可重放，其他阻断只读。

- [x] Step 1 RED：纯测试覆盖构建与精确回执、错集合／数量／账户／摘要、无元数据旧记录、超限。
      Run: node --experimental-strip-types --test tests/customer-cutover-recovery.test.ts。
      Expected: 缺模块或新行为不满足；观察RED再最小实现cutover-draft及AccessDraft接入。
- [x] Step 2 RED：恢复内核测试旧记录禁POST、锚点404不露正文、完整预检／坏DTO、同摘要错集合、
      track-conflict原键重放、不同摘要unknown不换文、非unknown拒绝、存储篡改、迟到、损坏及容量。
      Expected: 旧行为暴露；实现current cutover load分支，401/403及原冻结不变。
- [x] Step 3 GREEN：startCutover只接完整无阻断预检，新命令先存body／meta／key再POST；
      普通start的grant/revoke不变，转换无meta新start禁止；retry必须canRetry，界面禁用与内核一致。
      将旧纯测试正例补显式快照；保留无快照restore兼容测试与拒绝弱回执测试。
- [x] Step 4 真实HTTP／浏览器：隔离夹具仅原槽注入原请求（不添产品入口），当前身份／锚点／预检重核，
      真503原body/key／元数据与DB指纹；旧只读原按钮禁用；真实403／404；明确MOCK回执错集合／丢响应后track-conflict；
      桌面1440／390／键盘、同父冻结、页面切换与i1准备不触槽。Run guarded customer-access-http；Expected通过。
- [x] Step 5 完整npm run check／test:crm／test:modules退出0；中文小结与交接，提交推送草稿PR。
- Step 6 提交后task-done运行node scripts/test-crm.mjs customer-access-http；唯一fresh整分支复核，重要项单轮RED→GREEN，轻微延期。
  最终push/fetch一致与精确SHA的push／pull_request六作业及订阅步骤实际核实，回执放PR，不预填。

未运行本地subscriptions则明确未运行，不引用旧CI为本地结果。原始日志／截图仅本机忽略归档。

## 唯一末尾复核及一轮修正

0 Critical／5 Important／2 Minor；无第二轮复核。重要项均有失败复现及GREEN：
状态比较防旧实例unknown降级／reload覆盖；已知冲突新意图绑定当前预检；
SHA256绑定原身份／账户／锚点／键／正文／覆盖，异步独占并检查代次；
track-conflict引用必须同账户；真实HTTP与发送前持久化验收在回调外，故意500实败后去注入。
新协议20项、相关纯套件59项及9组浏览器通过，完整check1060/1060、CRM／modules退出0。
SHA不作为授权签名；缺少摘要的快照闭门保留，不能降为旧无快照可重试格式。
两轻微延期：账户预检404连带撤父页、旧只读通用重试说明不一致。
业务源码337增删行≤400；最终提交后重建、推送一致及精确SHA两套CI见PR175实际回执。
