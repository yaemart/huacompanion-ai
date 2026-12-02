# D3b1 客户身份隔离与只读分页门户实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans，用户已指定内联实施。

**Goal:** 新轨客户可独立分页查看获权业务，退出／换号后不接收旧响应；报价确认恢复留下一顺序PR。
**Architecture:** 复用现有客户认证与新轨投影；资源GET显式绑定expectedCustomerID，客户端生命周期隔离，旧轨保留。
**Tech Stack:** Node24.22.1、Next16、React、PG15、Chromium。
**Spec:** docs/superpowers/specs/2026-11-29-crm-phase-d1-design.md，第4、8、9节及原D1d计划Task D3b。

## Global Constraints

- 基线2e1eb22702d155df2ceee44fa640cbaf699a3dfc，PR177已实核合并，包含ae8acc5。
- 分支codex/crm-d1d-scoped-portal，复用当前隔离worktree；业务源码／runner目标350、硬上限400，超限再拆，不压缩或删守卫。
- release literal false、客户中心全局开关不改，无真实服务／部署／用户库／自动合并。
- 本批只读咨询／服务单／共享消息；新轨通知／报价展示及确认版本／原键／409／未知结果恢复均归D3b2，实际再按400行顺序细分，D4真实成功与放行单独确认。
- 增加GET可选expectedCustomerID，服务端严格解析并与本请求原生客户会话比较，旧无参数接口保留。

## Review Focus

- 客户A→B→A、退出后旧响应、旧401晚到不能撤新会话或显示他人资料。
- 服务单能力不能派生咨询／共享消息，读取失败不能显示为空。
- 各资源分页独立，切目标取消旧页，不依靠总页码通用变量。
- 仅查看能力无报价确认按钮；有确认能力本批明确待接恢复而非假可提交。
- 旧轨兼容和新轨禁止旧confirm路径，所有身份拒绝清理资料，不缓存业务响应。

## Task 1: 客户绑定请求与隔离只读门户

**Files:** Create src/components/customer/ScopedPortal.tsx、portal-session.ts；Modify CustomerPortal.tsx；
Create src/lib/customer-request.ts；Modify customer及business/customer GET route，legacy summary补customerID／track。
Tests: tests/customer-portal-session.test.ts、tests/customer-request.test.ts；SSR和真实HTTP／Chromium在既有guarded customer-access-http中注册。

**Interfaces:** portalEpoch()提供begin/invalidate/current(token)；同源Web Locks串行认证写入、共享身份读取，storage仅发布随机失效信号（不含客户资料）；ScopedPortal({locale,customerID,onExpired})只读；
resource GET带expectedCustomerID，资源参数在会话核对后删除并交既有服务校验；不改变资源投影字段。

- [x] Step1 RED：严格预期客户解析／错身份403、epoch丢弃旧响应，读取失败／独立分页／查看者无确认，旧轨保留。Expected新行为失败。
- [x] Step2 GREEN：最小实现绑定与门户；资源页no-store、AbortController／scope标记，退出先清资料作废请求，新轨不挂旧报价确认。
- [x] Step3 实际guarded HTTP：真实401／403／404、同源拒绝、私表／开关503继承；客户换号及迟到响应、独立分页、1440／390／键盘，DB指纹；Expected零额外业务写。
- [x] Step4 check、完整CRM／modules、中文小结／handoff／progress；提交推送草稿PR。一次fresh末尾复核，重要项单轮RED→GREEN，轻微延期。
- Step5 提交后重建专项与精确SHA两套CI实际核实，最终回执放PR；不引用历史CI或模拟成功为放行。

## 末尾复核后的范围裁量

一次fresh复核发现1严重、5重要、3轻微。严重与重要在单轮修正中逐项RED→GREEN；不再派第二轮审查。
同源Cookie的认证写入须跨页面互斥；认证在途禁止发布身份，落定后可见页面重读，隐藏页面等恢复可见。
404保守撤下整个业务视图，401／403也清理旧轨写入口资料；错误有刷新／验证码重试入口。
正常咨询状态补中英文标签，空阶段不显示失败。新增状态导致的copy基线仅更新customer哈希。
安全修正草稿453>400，再收敛为咨询／服务单／消息，移出新轨通知和报价展示，不删安全守卫。
最终产品源码增删400；ScopedPortal仅在现有client boundary内部引用，去掉重复入口声明符合本地Next指南。
依赖Web Locks及localStorage；不支持／无法协调时认证不发POST，资料读取保守失败并留刷新入口，D4须核验目标浏览器。
轻微延期：新轨预约时间、五种其他语言控件译文、消息详情所属目标标题；后续门户批次补齐。

修正后实际验收：check1086/1086、完整CRM及modules退出0；customer-access-http重建专项退出0，源码400。
最终提交后重建及精确SHA的push／pull_request两套CI仍须在PR实际核实，不能引用前提交结果。

CI就绪修正仅tests：等待表单重挂时null不抛错，新增RED→GREEN，check1087/1087及重建专项退出0。产品src／runner与58bfd45一致。
