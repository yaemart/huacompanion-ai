# D3b2b1 报价严格确认草稿与原键恢复内核实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans，用户已选择内联按计划继续。

**Goal:** 建立可验证的严格确认与持久化恢复内核，任何重试沿原文原键，迟到响应不覆盖新会话。
**Architecture:** 复用既有原生客户GET及严格五字段POST，客户端只存客户／服务单／报价ID、版本、键和状态。不另建授权或改后端。
**Tech Stack:** Node24.22.1、TypeScript、既有Next／PostgreSQL15 guarded runner。
**Spec:** docs/superpowers/specs/2026-11-29-crm-phase-d1-design.md 第8–10节；原D1d计划Task D3b；上海首单批准方案。

## Global Constraints

- 最新main cd95f4f5ee413a2858bfb9cb04eafd14de1efb1d已包含PR180最终0150ad1及PR179文档；保留双方交接，不操作已部署Render／备份资源。
- 独立分支codex/crm-d3b-confirm-recovery，复用现有隔离worktree；产品／runner目标350、硬上限400，超限再拆，不压缩守卫。
- 本批D3b2b1只做协议与恢复内核；新轨确认UI、父会话接线、409新版重新同意及旧轨适配归D3b2b2。完整D3b未完成。
- 不接UI写入口，release literal false、全局开关不改，不部署／真实服务／用户库／自动合并。真实新业务成功放行仍D4。
- 无数据库／依赖／环境变量变更；真实HTTP新内核只验证403／404／409零写，成功／丢响应用模拟transport，不冒充D4真实成功。

## Review Focus

- 写前必须持久化并核对读回；存储故障、损坏缓存或其他客户的槽均闭门，不能静默新建意图。
- 原键、原文、报价与版本严格绑定；pending重载按unknown恢复，unknown不能因后来409降成可替换意图。
- 每次发送先复核原生客户身份及原目标可见范围，再由POST服务端重查权限／版本；身份拒绝不等待正文，清本实例原槽并通知失效。
- 成功回执逐case／quote核对，重复回执字段严格；对不上或丢响应仍unknown，不能清原键。
- hide／dispose／槽替换／A-B-A及跨实例晚响应不得擦除新槽或调用当前页失效；404撤目标但留原键，409留原文。

## Task 1: 严格协议与持久化恢复内核

**Files:** Create src/components/customer/quote-confirm-draft.ts、quote-confirm-recovery.ts；Tests tests/customer-confirm-draft.test.ts、customer-confirm-recovery.test.ts、helpers/customer-confirm-client-http.ts，注册既有crm-http。
Docs: 本批小结、handoff、progress、原计划对应关系。

**Interfaces:** QuoteConfirmTarget={customerID,caseID,quoteID,expectedQuoteUpdatedAt}；QuoteConfirmDraft=target+key/body/binding/revision/state(pending|unknown|conflict)。
quoteConfirmDraft(target,key)严格生成五字段body；restoreQuoteConfirmDraft(raw)限长／字段／元数据绑定；quoteConfirmReceipt(value,draft)核对case与quote、可选duplicate:true。
quoteConfirmationRecovery({customerID,storage,request,changed?,expired?,unavailable?})提供snapshot/check/start/retry/hide/show/dispose。
start(target,consent:true)仅空槽可创建一次UUID；check读取原生身份并沿现有报价分页核实原目标可见，retry始终原文POST。任何已有槽都不自动替换，409新意图另由后续UI重核设计。
缓存仅标识符，不含费用／条款／联系方式；snapshot正文仅当前身份及原目标核验后可见。foreign或坏槽不自动删除；后续会话接线负责退出／换号清理，dispose(true)仅清自身匹配槽，不误删后来记录。

- [x] **Step1 RED:** 生成／恢复／回执严格字段，金额无关元数据、客户／目标／版本／键错配拒绝；401／404／409／503、丢响应、重载／并发／晚回执／storage错误各有真实状态断言。Expected缺模块／行为失败。
- [x] **Step2 GREEN:** 最小协议和内核，CAS比较完整槽，状态／代次及独立在途锁，unknown单调；所有POST前重新身份复核，成功不依赖当前新版本覆盖原请求。Expected node --experimental-strip-types --test tests/customer-confirm-draft.test.ts tests/customer-confirm-recovery.test.ts 全通过。
- [x] **Step3 HTTP:** 真实随机库原生会话、expectedID403／无确认权404／版本409，原正文原键与DB指纹，继承原接口／开关503测试；不新增真实成功场景。Expected guarded customer-access-http退出0。
- [x] **Step4 交付:** check、完整CRM／modules、源码行宽及400预算；中文记录、提交推送及尽早草稿PR；一次fresh复核，重要单轮RED→GREEN，轻微延期。Expected全部实际退出0。
- [ ] **Step5 最终验收:** 已提交SHA task-done重建customer-access-http，fetch核对远端；实核该SHA两套CI与订阅步骤，PR最终回执，不自动合并。

binding是标识符冗余绑定，仅检查缓存单字段损坏，不是授权签名。所有授权仍由服务端决定。

目标核验分页不使用当前报价版本改写原请求；身份读取、分页读取及最终发布前均核对代次与完整槽。

独立复核后单轮修正：每次retry在身份读取前及后续每次写槽递增revision（非业务幂等键），
防跨实例pending逐字相同的ABA；到达安全整数上限则闭门。异常native200保留原键，仅明确false或401／403清理。
新目标重置核验，snapshot同步核对完整当前槽；报价分页核对实际行数与totalDocs／page一致。
两轻微延期：hide不主动中止悬挂transport；缺少setItem静默失败／读回不符的专用反例（已有守卫）。

本地最终修正：check1144、核心33、完整CRM／modules退出0，源码388；精确最终提交重建及两套CI的最终回执记录于PR182，不能把前一SHA通过当最终通过。

CI继承peer退出就绪修正仅tests：共享读锁未结束不得点击；纯RED→GREEN、check1145及重建HTTP退出0，src388不变，精确最终CI仍另核。
