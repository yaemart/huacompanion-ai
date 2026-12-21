# M02 手机公开页面交接

2026-12-20 · [一页小结](../mobile-m02-public-summary.md) · [专项计划](../planning/shanghai-first-orders/17-mobile-design.md) · [M01 原型](../prototypes/m01/README.md)

## 基线和并行范围

按用户指定先核查再顺序合并。规划 [#280](https://github.com/yaemart/huacompanion-ai/pull/280) 的分支与 PR 检查分别为 #1438、#1439，均为 8/8。合入 feb0394 后，主线 #1440 的临时数据库端口冲突任务重跑通过。原型 [#281](https://github.com/yaemart/huacompanion-ai/pull/281) 同步规划后复核，#1441 的备份冻结任务重跑通过，分支与 PR #1442 最终均为 8/8。两次合并的文件树与所核验分支一致。

本批从合并后的 `0440be78d963710ec29af2aad3589766dac672e4` 建立 `codex/mobile-m02-public`。仅改公开前端、手机插画与样式、客户页订单定位锚点、相关测试及本批文档。客户中心仍在认证后的原视图内定位，不改变权限。资金 F10 的远端分支 9157714 与本批未发现同路径改动。公共交接及进度索引留给资金主线整合者串行补录。合并时须复核最新 main 和组合 CI，不自动合并 M02。

## 实现和复验

- 复用已发布内容、当前语言和公开开关。手机首页优先匹配三类上海服务，再用已发布项目或服务补齐。服务类别可识别时传给原咨询表单，项目仍使用原来源校验。未实现原型里的模拟订单或 AI。公开展会链接仅携带城市、行业、月份、关键词、时段和页码。
- 首先验证缺少手机入口、展会返回丢筛选和关闭后仍有咨询按钮。补齐页面及关闭提示后验证可用联系页与无联系页两种情况。单测的独立组件环境需补导航上下文和 DOM 副作用替身，保留全部断言。服务端校验退回时在 React 更新并启用输入框后定位，避免计时器早于输入框挂载。
- Node 24.22.1。临时副本按锁文件离线 npm ci。使用本机独立 PostgreSQL 15 虚构库和独立 Next.js 服务，仅监听回环地址。未连接日常业务库，未使用另一个会话的开发服务，无环境变量、依赖、数据库结构或部署变更。
- 使用 node --import tsx 依次跑 public-navigation-render、exhibition-filters-render、staff-mobile-editor-render、customer-inquiry-entry-render、quote-v3-customer-render、public-company-render、public-footer-render、intake-form-feedback、intake-receipt-render 九组 TSX 集成。
- 浏览器走查用独立 Chrome 配置。中英文首页各测 320、390、430、1440 像素。另测两种语言、四种宽度的服务列表、详情、指南、咨询和展开的展会筛选，共 40 组。用连续长标题与长描述检查换行。修复 320 像素插画和桌面长标题溢出。390 像素从英文首页打开接机，切中文、预选交通、纠正城市、填三人行程、核对、提交到虚构库，检查 HTTP 201 与回执。展会由上海筛选进入详情并返回原列表。
- 截图和原始日志保留在本机忽略目录 `.local/mobile-m02/`，未上传。模拟视口不替代真机。中途整页切换语言仍会重新载入表单，请在填写前选择语言。无真实客户数据、无邮件外发。M03 账户和授权业务、M04 客服及员工操作、M05 真机和首访用户验收待独立推进。

## 最终本机结果

- `npm run check` 退出 0。ESLint 零错误、439 条既有警告，Prettier、1,696 个源码文件行宽与类型检查通过。单测 1,583/1,583，零跳过。
- 隔离副本 `npm run build` 退出 0，50/50 静态页完成。对照副本和工作区逐文件核实本次源码、测试及插画一致。
- 上述九组渲染集成全部通过。`intake-form-browser.ts` 验证中英文漏选类别后定位及纠正、邮箱退回后获得焦点、关闭与不确定结果重试，后者沿用原请求体和幂等键。生产构建的 `exhibition-filters-http.ts` 双语验证通过。
- 最终生产构建的中英文首页 8 组与其余页面 40 组全部无横向溢出。完整咨询、回执和展会返回走查通过。提交前再次 fetch，主线仍为 0440be7。云端 CI 请核对本批最新提交。

## 2026-12-21 合并前复核

原提交的分支 #1448 和 PR #1449 各 6/8。两项失败均因关闭提示提前替代整个页面，导致展会来源信息丢失，受限演练也无法测试真实关闭响应。同步 F10 至 F13 后主线 558b967，保留普通关闭页。展会等来源直链在关闭时只读，受访问保护的试运行演练保留原表单及关闭提示，仍由原接口拒绝保存。没有调整服务端开关、权限或现有验收断言。

新增关闭时来源保留、不可提交和受限测试入口的渲染用例，先确认失败再修复。Node 24.22.1 复跑 npm run check 通过，零错误、439 条既有警告、1,717 个源码文件行宽通过、单测 1,583/1,583。public-navigation-render、exhibition-filters-render、intake-form-feedback、intake-receipt-render、public-footer-render、customer-inquiry-entry-render、quote-v3-customer-render 以及独立 intake-form-browser 全部通过。本轮未操作并行开发使用的数据库，完整 CRM 与迁移集成以最新 GitHub CI 为准。
