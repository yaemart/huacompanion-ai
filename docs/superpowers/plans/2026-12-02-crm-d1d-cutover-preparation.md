# D3a2i1 转换准备实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 管理员严格读取旧轨预检并逐单准备证据，不能执行转换。
**Architecture:** 复用AccessCutover及父级CustomerLink／恢复冻结；纯校验函数验证完整预检，编辑仅组件内存。
**Tech Stack:** Node24.22.1、Next16.4.3、React、TypeScript、node:test、隔离PG15及Chromium。
**Spec:** docs/superpowers/specs/2026-12-02-crm-d1d-cutover-preparation-design.md；2026-12-02用户已确认实施。

## Global Constraints

- 延续PR173同一任务分支codex/crm-d1d-cutover-preparation，已ff-only核对；main基线49d9a9d。
- 产品release保持literal false，应用原生disabled；准备操作转换POST必须0。
- 不生成operationKey、不读写sessionStorage／原恢复槽、不改恢复协议及转换回执。
- 组件内存绑定staffID/customerID/baselineDigest；重读、失焦、换客户与员工清空全部准备。
- 复用父级inert冻结；不新建页面、权限、数据库字段、迁移、依赖或环境变量。
- 业务源码＋runner增删≤400；源码每行≤200字符，不静默豁免。
- 不部署、不调用真实服务、不操作用户库、不自动合并；仅专用本机随机测试库。

## Review Focus

- 同一咨询不同旧来源覆盖相同服务单：允许跨来源重叠，以去重并集算固定查看数；来源内部不许重复。
- 有效时间字符串但来源／消息状态相互矛盾，或阻断却携带部分集合：整次不可用，不保留旧材料。
- 客户切换或同一员工身份失效时迟到200：不能复活资料；测试实际403与失焦后延迟响应。
- 父级原请求unknown与准备操作竞态：沿用inert，不占恢复槽、原键原正文逐字保持。
- 零服务单但有咨询覆盖：仍可准备原因，不暗选确认；重复预检即使同摘要也清空。

## Task 1: 严格预检及零写逐单准备

**Files:**

- Create: src/components/customer/cutover-preview.ts（严格DTO校验与覆盖数量）。
- Modify: src/components/customer/AccessCutover.tsx（读取、失焦清空、准备编辑与摘要）。
- Test: tests/customer-cutover-preview.test.ts（完整集合和畸形DTO）。
- Test: tests/helpers/customer-cutover-preparation.ts（真实HTTP＋隔离浏览器）。
- Modify: tests/integration/crm-http.ts（注册新集成验收）。
- Docs: 中文小结、handoff、progress及本计划。

**Interfaces:**

- Consumes: CutoverPreview类型、validAccessEvidence、既有cutover-preview GET及AccessCutover props不变。
- Produces: parseCutoverPreview(value: unknown, customerID: number): CutoverPreview | undefined；
  cutoverViewCount(preview: CutoverPreview): number，以inquiry和service-case分种类去重。
- DTO字段精确匹配现有类型；links≤100、cases≤200，合法int32 ID、64位小写摘要、有效asOf；
  来源ID唯一，同咨询来源须同caseIDs集合；每case不得属于不同咨询；conversationID可null，
  available必须有conversationID，unavailable允许null或ID；阻断时links/cases/reviewCases全空。
  非阻断reviewCases集合等于cases，cases集合等于links.caseIDs去重并集，列表顺序不作为权限。

- [x] Step 1: 新增单元测试：完整／空预检、重复来源及单来源case、共享覆盖去重、同咨询矛盾、
      跨咨询同case、漏项／额外字段／坏时间／int32溢出／坏摘要／消息矛盾／阻断残留均拒绝。
      Run: node --experimental-strip-types --test tests/customer-cutover-preview.test.ts。
      Expected: 新解析函数尚不存在导致失败；记录RED，然后实现最小纯函数，重跑全绿。
- [x] Step 2: 增加真实集成夹具：管理员有旧客户两单，普通员工预检403，精确DTO及no-store、只读指纹；
      浏览器先复现旧组件没有逐单核验输入，真实GET数据验证。
      Run: node scripts/test-crm.mjs customer-access-http（重建，使用专用随机库）。
      Expected: 准备输入缺失RED，原接口正例／权限保持通过。
- [x] Step 3: AccessCutover复用解析器；有效非阻断时显示默认未选逐单确认及证据、原因，
      选中但证据无效显示待补齐，不显示“已确认权限”；准备摘要随本地输入变化，不设提交按钮。
      重读先清空；失焦／隐藏／离页立即清空＋abort；挂载代次隔离，回焦不自动预检。
      401/403沿父回调；404/503及坏DTO撤下数据；应用按钮disabled。
- [x] Step 4: 浏览器验证有效准备、零默认、证据校验、同摘要重读清空、0单、阻断、坏DTO、
      1440/390截图／键盘、迟到GET失焦后不重显、A→B→A、实际换员工403、父unknown冻结；
      全程记录转换POST为0、原恢复槽字节不变及数据库指纹。人工填入材料不得出现在存储。
      Expected: 新增场景及继承PR170／172恢复回归全绿。
- [x] Step 5: npm run check、完整npm run test:crm、npm run test:modules退出0；
      更新一页中文小结／交接／进度，提交、push至既有草稿PR173；相关源码增删≤400。
- Step 6（提交后及最终回执见PR173）: 提交后task-done运行node scripts/test-crm.mjs customer-access-http，记录BASE..HEAD。
  一次fresh整分支末尾复核，重要问题一轮RED→GREEN修正；不二次重审，轻微项记录延期。
  最终提交push/fetch一致及push／pull_request两套CI、订阅步骤逐项实核，结果写PR最终回执。

## 后续及停止条件

D3a2i2精确恢复元数据与回执不纳入本次；老模拟恢复成功不充当D4真实成功。
涉及release变化、需要用户库、源码预算超过400或无法证明恢复槽保持时先收紧／拆分，不绕门禁。
本地订阅缺demo状态时如实记录未跑；截图／原始日志仅本机忽略归档，未上传不能写远端附件。

## 末尾复核记录

唯一fresh整分支复核0 Critical／3 Important／1 Minor；重要项一轮TDD修正，无第二轮复核。
枚举拒绝JSON数组而非String强转；会话＋咨询状态一致，同会话至多一个可读咨询，
合法的一个可读／其余不可读及全不可读共享保留；asOf按服务端UTC ISO输出往返核对真实日期。
新增3组单元先RED后GREEN，解析器7/7；新增3组MOCK浏览器撤资料场景，总13组。
修正后完整check1040/1040、CRM／modules均通过；业务源码237增删行≤400。
轻微读屏名称重复延期，不在本批再扩范围；最终提交后专项及精确云端结果记录PR173回执。
