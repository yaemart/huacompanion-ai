# 上海目录版本受控员工维护实施计划

> **For agentic workers:** 按已批准的P2a设计和总计划内联执行；步骤先测试后实现。所有写操作继续默认关闭，只允许本批明确的runner随机虚构数据库验收。

**Goal:** 为价格／预计成本版本提供经当前员工身份与团队权限保护的维护工作台和HTTP契约。

**Architecture:** 只消费既有`catalogVersionRead`、`catalogVersionCommand`和版本校验器；新API查询本team或管理员显式team。HTTP写默认503，只有识别到本次CRM runner创建的随机虚构数据库及其运行标记时才允许；浏览器不缓存版本数据，并按员工、团队、目标和本地请求代次隔离迟到响应。

**Tech Stack:** Node 24.22.1、Next 16.4.5 Route Handlers、React 19、Payload 3、PostgreSQL 15；不新增依赖或迁移。

**Spec:** [P2a设计](../specs/2026-12-04-shanghai-p2a-design.md)第6–9节及[总计划](2026-12-04-shanghai-p2a.md)Task 5。

## Global Constraints

- 从 PR #211 已合并并经 main CI 验证的`d71b0b40b1ff95aab5c5e25d8f720adee4bf79dd`开始。
- 不修改`customerAccessReleased`、旧报价格式、六方责任快照、真实业务数据、B01–B08决定或产品开关。
- 价格、成本、主体、资格或责任未经业务核实一律只作为草稿／虚构测试，不预填正式金额。
- 仅runner随机数据库可写；生产、托管、普通本地启动和一般测试均默认503；请求必须保持`no-store`。
- 使用Next安装版Route Handler文档；源码最长200字符，不加依赖，测试串行运行。
- 更新本任务独立交接与中文小结；公共handoff/progress按整合顺序更新，不部署、不自动合并。

## Review Focus

1. 冒充runner环境、重放环境变量或连接普通／真实数据库时必须关闭写入，且零写入。
2. 非管理员跨团队、非主管、停职或账号切换不得读取成本／操作版本；关系、搜索、总数和错误也不得泄漏。
3. 原键请求响应丢失后保持同键同文恢复；未知／pending状态不得重发新意图或丢掉用户正文。
4. 团队A→B→A、退出、登录另一账号、切页后，旧请求响应不得覆盖当前页面。
5. “effective”不等于可接单；未来未生效、退役、待审核与历史版本必须准确区分。

## Current Execution Status

2026-12-07更新：PR #212已合并至`893a980872bd205d6adbe30ebdd2f9f2179504b8`，源head `3b8de6042deac40a2c8448c957daa0846c37fd57`。合并提交CI终态及任务3–5现状见[P2a收口交接](../../handoffs/shanghai-p2a-closeout.md)。下段和Task 3中的草稿状态为合并前回执，现以本节为准；不代表部署或产品放行。

本机实施与验收完成。PR前代码复核发现取消草稿修订会在新草稿表单保留旧值，已修复为按草稿对象重建表单，并加入真实Chromium回归断言。后续独立复核发现关闭门禁时Origin／正文校验可能先返回403／400／413，已将环境及运行时数据库身份门禁前置，并加入对应HTTP断言。最终定点`catalog-version-http`、Next生产构建及`npm run check`（1436/1436）通过；完整`npm run test:crm`和`npm run test:modules`在前述表单修复前已通过。验收随机库全部由runner清理。代码修复提交`965529b10996ea42b11303d380f47b009e262fc2`的push与pull_request CI均4/4成功；PR #212保持草稿。实现仍默认关闭写入，不部署、不开放产品开关。最新证据与环境边界见[独立交接](../../handoffs/shanghai-version-maintenance.md)。

## Task 1: 受限HTTP端点与runner门禁

**Files:** Create `src/server/catalog/maintenance-release.ts`、`src/app/(frontend)/api/business/catalog-versions/route.ts`、`tests/integration/catalog-pricing-http.ts`；Modify `scripts/test-crm.mjs`及其CI注册。

- [x] 写RED测试：默认环境读接口只按经理／管理员作用域返回；默认POST对匿名、经理、管理员均503且全表指纹不变。
- [x] 写RED测试：纯环境校验覆盖`APP_ENV=local`、隔离标记、关闭schema push、精确loopback URL、run ID及随机数据库名的错误组合；真实HTTP覆盖默认关闭时503、零写。数据库注释身份与实际data_directory已有运行时校验，不能把纯环境测试当作每个数据库身份分支的HTTP证据。
- [ ] S01补强：环境组合校验通过但实际数据库运行注释不匹配时，真实POST仍503／no-store且全表指纹不变；精确断言、隔离资源和清理要求见[P2a收口交接](../../handoffs/shanghai-p2a-closeout.md)。本次只登记，未新增测试。
- [x] 为真实Next HTTP测试扩展runner：仅本次随机虚构DB写`hua-catalog-maintenance:<runID>`数据库注释，设置专用run环境；注册`catalog-version-http`并纳入modules。不得复用customer-access gate。
- [x] 写RED测试：JWT真实登录后GET白名单分页、成本角色和team隔离；拒绝重复参数、越界分页、跨团队、编辑／审核角色、停职员工、伪造字段；POST完成原命令且提交丢响应后原键回放不重复写。
- [x] 在Route Handler中先检查POST运行环境及数据库身份写门禁，再校验Origin／请求大小并认证员工；GET调用`catalogVersionRead`，POST调用`catalogVersionCommand`；统一`no-store`及既有错误映射。关闭状态下Origin、JSON及大小异常统一返回503。
- [x] 使用真正的Next `start` loopback进程调用route并清理进程；检查随机虚构库前后指纹、响应丢失恢复、普通环境门禁与旧API回归。

## Task 2: 受控员工维护页面

**Files:** Create `src/components/catalog-pricing/VersionEditor.tsx`、`src/app/(frontend)/business-center/catalog-pricing/page.tsx`；Modify `src/components/business/BusinessDesk.tsx`添加导航入口；Test新组件渲染及浏览器验收。

- [x] 先写RED渲染断言：空数据不造正式值；清楚区分草稿、待审核、未来生效、当前生效、退役历史；不得出现“已可接单／已收款／保办成功”。
- [x] 写RED客户端行为：请求generation、actor/team/object key变化或组件卸载后，迟到响应被忽略；pending/unknown保留原草稿与operationKey，同一对象在提交中冻结。
- [x] 实现服务端页面用`supportAuth`限制到业务员工并动态渲染；管理员须显式选择team，经理锁定当前team；API仍独立重载身份与权限。
- [x] 实现价格／成本分开分页、私有成本仅经理／管理员可见、白名单展示。支持填写草稿、修订、送审、批准、退回、退役；不预填金额／资格／责任，不构建客户报价。
- [x] 浏览器以真实随机虚构HTTP服务验证1440/390布局、键盘操作、同一管理员团队A→B→A迟到响应、pending/unknown及原键恢复；取消修订后新草稿表单清空旧值。停职账号拒绝另有HTTP证据，模拟transport不得代替HTTP结论。
- [ ] S02补强：退出／换号／撤权后释放旧响应的独立工作台浏览器断言尚未完成；不得将团队切换或停职HTTP测试计作这些会话场景通过，见[收口交接](../../handoffs/shanghai-p2a-closeout.md)。

## Task 3: 全批验收与交接

- [x] `npm run check`、业务页面渲染、`npm run test:crm catalog-version-http`、完整`npm run test:crm`及最后`npm run test:modules`按runner能力串行执行；目标缺失则记录未运行，不改安全守卫。最终小修后重跑`npm run check`和定点HTTP/Chromium验收。
- [x] Next build通过；检查diff、源码行宽、源码增删预算、路由/API范围与默认关闭行为。
- [x] 记录本机Node、实际runner可用性、已有CI精确SHA及未完成的真人／Render验收；P2b六方责任和报价快照不在本批实施。
- [x] 将关闭门禁HTTP顺序修正、回归测试及交接记录提交并推送至既有Task 5分支；修复SHA`965529b10996ea42b11303d380f47b009e262fc2`的push/PR CI均4/4成功。PR #212保持草稿，由用户决定是否标为ready或合并。运行时数据库身份不匹配分支尚无独立HTTP断言；不阻碍本次修复。
