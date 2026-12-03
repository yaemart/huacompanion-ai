# D3b2c 旧轨确认与原键恢复实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans，用户已明确内联实施。

**Goal:** 旧轨客户使用版本绑定的显式确认及原正文原键恢复，保留旧三字段与新轨契约。
**Architecture:** 扩展既有严格事务确认的显式legacy适配，草稿／恢复hook复用可选legacy标识；一个旧轨上下文控制器复用既有行控件，父会话代次与业务重读隔离。
**Tech Stack:** Node24.22.1、Next16.4.5／React19、guarded PG15；已读本地use-client指南。
**Spec:** docs/superpowers/specs/2026-12-03-crm-d3b-legacy-recovery-design.md；2026-11-29-crm-phase-d1-design.md第8–10节；PR183的D3b2c拆分。

## Global Constraints

- 基线3874c5065ca20b0ac69501db8cc564aca4ebb74c含PR183最终8437121，独立分支codex/crm-d3b-legacy-recovery，既有linked worktree；baseline check1215/1215、lint0/440，1195源码文件。
- 业务src／runner增删目标350、硬限400，测试／文档不计；不压缩语句、不放宽守卫、不增警告。
- 产品release literal false；不部署／真实服务／用户库／自动合并，不改依赖／env／schema。真实新产品成功验收仍D4独立。
- 三字段legacy服务兼容和五字段v1严格语义保留；legacy适配必须显式六字段，服务端以锁后原生轨道及当前关联决定权限。
- 原身份／目标／版本／正文／键／revision所有权保持；unknown不能弃键，轨道不匹配不改写，known409才可明确重读后重新同意。
- 独立交接docs/handoffs/crm-d3b-legacy-recovery.md及一页小结；本轮公共索引不修改，PR提供链接与待整合安排。

## Review Focus

- legacy标记不能让v1借残留旧关联绕过能力授权；五字段legacy仍拒绝，三字段v1仍拒绝。
- 旧轨已提交后版本更新、同键回放、跨轨切换、槽替换及重复点击不得生成新意图或第二个事件。
- 旧聚合读取异步晚到、原目标改挂／撤关联、A→B→A或同ID重新认证必须隐藏旧资料，保键与退出／其他服务读取不形成刷新循环。
- 损坏／外来／轨道不匹配缓存与静默存储失败闭门；异常匿名200不误清原键，旧v1缓存仍可读。
- 新旧轨报价历史／坏字段／条款缺失／过期／不再最新与显式勾选核验一致；成功模拟不能冒充真实产品成功。

## Task 1: 旧轨适配、共享恢复及父会话接线

**Files:** Modify src/server/customer/business-confirm.ts、src/server/business/service.ts、src/components/customer/quote-confirm-draft.ts、quote-confirm-recovery.ts、QuoteConfirm.tsx、CustomerPortal.tsx；Create src/components/customer/LegacyConfirmation.tsx。Tests新增customer-legacy-confirm.test.ts、helpers/customer-legacy-confirm.ts、helpers/customer-legacy-recovery-http.ts；注册已有confirm／HTTP集成，现有测试只适配明确改变的旧轨UI责任边界。

**Interfaces:**

- AccessConfirmInput增加可选confirmationTrack:"legacy"类型；confirmAccessWithinTransaction内部可选expectedTrack参数默认v1，仅显式适配调用legacy。parse精确白名单，canonical包含标记；旧关联权限在回执前复核，已有事务／记录原子性不变。
- 旧轨publicQuote附updatedAt，不新增其他公共字段。原五字段调用及三字段兼容路径不重写。
- QuoteConfirmTarget可选track:"legacy"；legacy草稿正文含confirmationTrack且binding独立，v1序列化保持；restore双格式精确校验。
- quoteConfirmationRecovery／useQuoteConfirmation可选track:"legacy"，默认v1；legacy身份及原聚合目标适配，其余并发／回执／unknown语义共享。
- LegacyConfirmation以客户／portalStamp为key挂共享控制器，LegacyQuoteConfirm复用QuoteConfirm显式同意。父readLegacyBusiness按原customer／epoch及独立read generation回写，不root刷新循环；明确匿名／换号仍清记录，同客户跨轨只冻结。

- [x] **Step1 RED:** 新纯测覆盖六字段草稿、篡改track、v1旧格式及跨轨拒绝；PG helper覆盖显式legacy版本读取／真实确认回执、锁后当前关联、同键不同体、原键恢复、跨轨拒绝与三／五字段原契约。Expected 新六字段草稿／服务接口失败；旧五字段拒绝测试保留通过。
- [x] **Step2 GREEN:** 复用既有校验／事务／回执和恢复核心，实现最小适配与单控制器UI。Expected 纯测与customer-access-confirm实际退出0；记录源码预算。
- [x] **Step3 HTTP与竞态:** guarded随机虚构库、真实GET／拒绝／零写，所有新增UI确认POST默认MOCK503；模拟严格成功／丢响应重载原键、known409与unknown409、晚401／200 A-B-A、同账号再认证、原目标失权反复刷新仍可读其他服务／退出、损坏存储与跨轨冻结。桌面1440／390、原生键盘；真实DB屏障验证关联／退出后等待提交拒绝，完整指纹不变。Expected 重建customer-access-http及服务契约退出0。
- [x] **Step4 完整交付:** check、完整test:crm／test:modules；源码400门槛；一页中文小结、独立交接、提交推送、早建草稿PR。一次fresh末尾复核；重要问题单轮RED→GREEN并整套绿，轻微延期。Expected 全部命令实际退出0，未跑项目明确记录。
- **Step5 提交后:** task-done对已提交版本重建HTTP；fetch核对最新main及HEAD=远端；实核精确SHA push／pull_request八作业及两个订阅步骤成功，回执写PR。Expected 草稿保持、不自动合并、不部署，未沿用旧CI。

## 一次末尾复核修正

fresh整分支复核413bb39：1严重、4重要、0新增轻微。单轮补反例并修正：同stamp旧读覆盖新范围；本页shared读时退出未发且丢键；旧轨损坏币种／金额影响展示；新strict服务端缺完整报价核验；父busy未约束恢复面板及捕获回调。
所有反例观察RED后GREEN。范围读取增加独立代次；显式退出native锁排队，匿名证据前保键；复用QuoteRead隔离坏报价；新严格写前validateQuote与revision、既有回执先回放；busy传入共享hook同时禁用并在handler复验。共享夹具改为真实有效明细，原v1及旧三字段测试不删除。
源码增删400（硬限400），不忽略格式差异或加检查豁免。补充旧回调在退出排队中遗留scope hint的RED→GREEN，同一修正轮内完成。完整当前版本验收结果见独立交接；最终SHA、提交后HTTP和精确两套CI回执写PR186。

最终1a26633 push CI暴露既有旧轨尾部用例按文字抢点尚禁用控件。受控暂停nativeidentity使旧用例同错RED，改用已有agree()原生Space／ready辅助GREEN；完整HTTP与check1240/1240退出0，不改业务源码，最终新SHA重新提交后验收及核实CI。不能把该失败SHA称全绿，细节见独立交接。

## main前进后的组合验证

CI期间PR185实际合并到d024088；无冲突merge到本任务，保留其backup配置、独立交接和subscription关停信号验收修正，D3b源码与4002bdb相同。相对最新main的本批源码仍400，原始3874为历史开始基线；不把吸收的已合并上游代码作为本批新增功能，不豁免本批任何文件。check、完整CRM／modules、最终提交后HTTP和新SHA两套CI重新验收，回执写PR186。原拟对4002旧咨询导航空body探针作业补跑的安排由本次必要整合替代，该既有轻微项仍延期，不混入实现修正轮。

最新main组合实际：check1251/1251、lint0／439、类型／1202行宽通过；完整CRM／modules均退出0；5cb6fed提交后task-done重建HTTP退出0。仅补中文结果记录，业务源码不再改动；最终记录提交后HTTP及新SHA两套CI回执写PR186，不以旧组合结果冒充。
