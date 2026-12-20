# M01 手机原型交接

2026-12-20 · [一页小结](../mobile-m01-prototype-summary.md) · [可点击原型](../prototypes/m01/index.html) · [入口与走查记录](../prototypes/m01/README.md)

分支 `codex/mobile-m01-prototype` 直接从 #279 后的 `8417210f3a007d743fd19951d03148b9a5e38322` 建立。按用户指定与资金开发并行，只新增原型目录和两份独立文档。设计依据为[手机专项规划 #280](https://github.com/yaemart/huacompanion-ai/pull/280)，离线文件没有分支或运行依赖。建议规划在前，原型在后，均由用户决定合并。由资金主线整合者后续串行更新公共索引。本批不改总计划、公共交接、网站路由、共享样式、权限、业务接口或迁移。

原型是单个 HTML 文件，包含自绘上海插画、双语内容与内存状态。打开文件即可体验，不需要服务器、凭据或端口。示例仅在当前页面有效，最近一次咨询按身份及服务展示，刷新后清空。无真实登录、提交、外发或资金动作，无环境变量、数据库、依赖或部署变更。

## 验证与后续

Chrome 使用独立临时浏览器和离线页面。测试依赖来自本机既有 Playwright，项目依赖未变。原始截图与日志仅在本机忽略目录，未上传。另一个会话的业务环境、服务和数据库未使用。真实设备、独立用户、真实鉴权和后台集成均未验收，不在公共计划勾选整阶段完成。

- Node 24.22.1 运行 `npm run check` 退出 0。ESLint 零错误、439 条既有警告，Prettier、1,693 个源码文件行宽、类型检查通过。单元测试 1,583/1,583，零跳过。
- 使用 `node --import tsx` 分别执行 tests/integration 下 public-navigation-render、exhibition-filters-render、staff-mobile-editor-render、customer-inquiry-entry-render、quote-v3-customer-render 五组 TSX 渲染集成，全部通过。
- 原型检查先复现文件缺失、首页按钮占满插画及免签入口缺失。完成修改后，`node docs/prototypes/m01/check.mjs` 在 320、390、430、1440 四种宽度通过，浏览器未报页面错误或发出外部请求。包括中英切换、三类服务、咨询回执、订单报价与改期、个人企业切换、登录提示、关闭功能及重置。核对 10 个本地链接，HTML 与检查脚本单独检查每行不超过 200 字符。
- 基线与资金 F09 合并后主线一致。新增文件与 #280 规划分支无路径重叠，保留独立走查和验收边界。云端 CI 以本批最新提交为准。
