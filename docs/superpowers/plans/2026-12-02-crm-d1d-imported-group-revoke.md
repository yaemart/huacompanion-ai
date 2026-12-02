# D3a2j 整组导入来源撤销实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans，内联逐步实施。

**Goal:** 明确核对整组影响并安全恢复原撤销请求，产品写入继续关闭。
**Architecture:** 现有来源锚点→完整预览→原AccessDraft／恢复槽→精确数组回执，不新增状态机。
**Tech Stack:** Node24.22.1、React、TypeScript、Next16、PG15、Chromium。
**Spec:** docs/superpowers/specs/2026-12-02-crm-d1d-imported-group-revoke-design.md。

## Global Constraints

- BASE14af99d；分支codex/crm-d1d-imported-group-revoke；复用已有独立工作区。
- release literal false，转换disabled，真实503零写；不部署／用户库／真实服务／自动合并。
- 一个恢复槽、原正文原键、48000字符／16KiB限制；源码及runner≤400、单行≤200。

## Review Focus

- 同数量错目标／错版本／重复或缺漏回执不能清原键。
- unknown成功后预览零影响／摘要变化仍只回放原请求，editing不换旧基线。
- 预览迟到、失焦、换客户／来源／页不能恢复旧确认；当前页无导入来源无通用ID入口。
- 页面锚点有权不代表整组有权；跨目标失权404隐藏正文不删原键。
- 缓存损坏、存储失败、并发及后来的槽记录不可被迟到结果覆盖。

## Task 1: 整组预览、草稿与入口

**Files:** Create src/components/customer/imported-revoke.ts、ImportedRevoke.tsx；
Modify access-draft.ts、access-recovery.ts、cutover-draft.ts、grant-input.ts、useAccessRecovery.tsx、AccessManager.tsx；
Modify src/server/customer/access-imported.ts只读预览增加revisions；
Tests tests/customer-imported-revoke.test.ts、tests/helpers/customer-imported-revoke-http.ts、crm-http注册。

**Interfaces:** ImportedPreview严格匹配现有DTO并逐目标增加预计revisions:{view,confirm}。
AccessDraft.imported?:ImportedPreview；beginAccessDraft第8参数及Recovery.start第5参数为快照；
SubmitGrant第5参数传快照，保留所有旧位置。cutoverSeal兼容复用于原始一致性摘要，旧cutover摘要不变。
ImportedRevoke从basis.docs有效legacy-import选择sourceID，先GET带当前目标，不允许自填linkID。

- [x] Step 1 RED：严格解析、跨账户、重复目标／计数、精确回执、原草稿兼容；恢复unknown零影响／editing漂移、404、缓存损坏、并发。Run node --experimental-strip-types --test tests/customer-imported-revoke.test.ts；Expected缺功能失败。
- [x] Step 2 GREEN：实现严格解析／数组回执和原恢复接入，先存再发、摘要绑定、当前范围重核；Expected纯测试通过。
- [x] Step 3 RED→GREEN：真实预览字段和入口默认无选择／确认、级联与保留说明；真实503原文键、恢复、404／403、桌面390和键盘，模拟错回执／丢响应；断言放request回调外。Run node scripts/test-crm.mjs customer-access-http；Expected通过且DB指纹不变。
- [x] Step 4 完整check、test:crm、test:modules，中文小结／handoff／progress，提交推送草稿PR；Expected退出0。
- Step 5（最终提交后与CI回执记录在PR177，避免文档自引用提交循环）： 提交后task-done重建专项；一次fresh整分支复核，重要项单轮RED→GREEN；最终push/fetch及精确SHA两套CI六作业和两个订阅步骤核实。本地订阅未跑则明示。

## 唯一复核及一轮重要修正

0 Critical／4 Important／2 Minor；四重要均有失败回归与GREEN：当前完整快照拒绝过期B替换A键；
来源预览真实404后撤已有恢复正文保键；严格标量kind、单咨询及级联数量双向一致；
实际执行MOCK丢响应并刷新原键恢复，0ms与body就绪竞态改显式等待。
普通编辑态转整组及换客户兼容均补RED→GREEN。最终协议12项、check1072/1072，完整CRM／modules退出0。
轻微延期：editing漂移说明、摘要暂存措辞。来源404复用既有父unavailable，可能暂撤有效页面，刷新重核。
不再追加第二轮复核，提交后重建与精确SHA六作业／双订阅步骤见PR177实际回执。
