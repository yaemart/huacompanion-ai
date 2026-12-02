# D3b2a 客户通知与完整报价只读展示实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans。用户已选择按计划内联继续，步骤使用勾选记录。

**Goal:** 获权客户可独立分页阅读通知及所选服务单完整已发报价，保持只读与会话隔离。
**Architecture:** 复用D3b1 Resource／expectedCustomerID／epoch与同源认证锁；报价只消费既有publicQuote白名单，通知只消费已有对象授权过滤。无新写入口。
**Tech Stack:** Node24.22.1、Next16／React19、PostgreSQL15、原生Chromium测试。
**Spec:** docs/superpowers/specs/2026-11-29-crm-phase-d1-design.md 第4、8、9、10节；原D1d计划Task D3b，已批准的上海首单方案保持不变。

## Global Constraints

- PR178已实核合并5665a554e8e83267d0c87a31971f329f653b8c47，包含最终源提交5efd53b；从最新origin/main同提交创建codex/crm-d3b-quote-read。
- 复用现有独立worktree，保留其他任务；产品授权literal false、客户全局开关不改，无部署／真实服务／用户库／自动合并。
- 产品源码及runner增删目标350、硬上限400，超限顺序拆分，禁止压缩或删守卫。测试及迁移按原规范不计。
- 本批只读；无新已读／报价确认按钮、草稿、会员或支付接入。确认版本／原键／unknown／409及旧轨恢复留D3b2b，真实放行留D4。
- 不改API／投影／授权／schema；不凭通知派生业务访问。不重做D3b1认证系统。
- 兼容历史格式1报价与格式2逐项责任方；金额以minor单位格式化，invalid金额／币种保守提示，不展示内部成本或ID。

## Review Focus

- 只查看、过期／撤回／已替换报价仍可阅读历史，任何状态均无本批确认写入口。
- 所选服务单A→B→A及分页后的迟到200／401不能回填旧报价或撤下新目标；404撤父视图，503显示失败而非空。
- 报价、通知、服务单、消息各自分页；详情标题含所属目标，切目标回第1页，父列表翻页不能误认详情。
- 格式1、格式2责任方／收款披露／费用与历史空字段正确；恶意HTML文本须转义，非法金额不能显示NaN或假0。
- 通知只展示本人获权对象，换号／失焦撤下通知与报价；拒绝和模拟成功均不等于D4真实成功。

## Task 1: 通知与报价只读门户

**Files:** Create src/components/customer/QuoteRead.tsx；Modify ScopedPortal.tsx。
Tests: Create tests/customer-quote-read.test.ts、tests/helpers/customer-quote-read-http.ts；复用portal-memory与既有guarded customer-access-http注册。
Docs: 中文小结、handoff、progress及原D1d计划对应关系。

**Interfaces:** QuoteRead({quote:AccessQuoteView,locale:Locale})只渲染白名单，纯展示；Resource继续由ScopedPortal私有复用。
ScopedPortal所选服务单仅保存id／title，消息保存咨询id／reference；quote页GET携caseID及expectedCustomerID，通知页同样绑定原生身份。

- [x] **Step1 RED:** 报价SSR覆盖格式1金额／范围／条款、格式2责任方及披露、poison字段不展示、HTML转义、无表单按钮、非法金额／币种保守错误。运行node --experimental-strip-types --test tests/customer-quote-read.test.ts，Expected缺新组件／行为失败。
- [x] **Step2 GREEN:** 最小报价组件，所有状态只读；ScopedPortal接报价与通知Resource。补已延期的预约时间和详情所属目标，其他语言新增控件仍按已定中英首发并明确延期。Expected纯测试通过。
- [x] **Step3 HTTP／browser:** guarded随机库26报价／26通知、两服务单、不同客户；实际API白名单与200／403／404、UI独立分页／切目标／晚200或401／错误503／撤权404／换号、1440与390无溢出、原生键盘；采集DB前后指纹。Expected零额外业务写，所有断言通过。认证成功不模拟成D4通过。
- [x] **Step4 验收与交付:** npm run check、完整test:crm与test:modules、源码行长／400行统计；更新中文记录，提交推送并尽早草稿PR。一次fresh整分支复核，重要项单轮RED→GREEN，轻微延期。Expected全部退出0。
- [ ] **Step5 精确验收:** 提交后task-done运行node scripts/test-crm.mjs customer-access-http；fetch核对HEAD／远端；实核该SHA两套CI及订阅步骤，回执放PR。Expected实际全部success，不自动合并。

## 独立复核后的修正

复核0严重／2重要／3轻微，长合法文本溢出由执行方升为重要，3项单轮修正。
quoteCurrencies与quoteAmounts从原validateQuote内部抽出供读写共用；写入规则和顺序不变。
UI只接受原五币种、非空1至30项合法费用与一致总额；错误报价金额待核，保留零元／过期历史阅读。
正常夹具补全费用项，新增真实publicQuote→QuoteRead金额反例10项RED→GREEN；长文本浏览器宽度真实RED再加换行。
两轻微延期为通知目标标识及预约时间测试的精确日期定位；非中英译文保持原延期。源码177≤400。

单轮修正后本地最终check1110/1110、完整CRM及modules均退出0；源码177。最终提交后task-done与两套CI仍以PR180实核回执为准。

CI测试就绪修正：只等503headers不足以证明unknown，增加持久化状态等待及正文受控延迟回归。check1111/1111和重建专项退出0；产品src／runner与b8dd622一致。
