# M05 手机验收交接

2026-12-22 · [中文小结](../mobile-m05-acceptance-summary.md) · [观察表](../acceptance/mobile-m05/index.html) · [人工设备 A06](../planning/restricted-trial-readiness/02-manual-acceptance.md)

## 顺序与隔离

按授权核对 [#289](https://github.com/yaemart/huacompanion-ai/pull/289) 提交 `cf900cf3` 的[分支 #1481](https://github.com/yaemart/huacompanion-ai/actions/runs/50814278387)和[PR #1482](https://github.com/yaemart/huacompanion-ai/actions/runs/50814373546)，两轮各 8/8。锁定核实的提交合并，主线 `7b9f1b6` 文件树与该提交一致。由此建立 `codex/mobile-m05-acceptance`。检查 #290 的 21 个文件后快进至 `88f447b59a8a004516cd116276beeb814e8c01a7`，无同路径修改。

本批只改手机公开样式、验收工具和本批独立文档。未切换其他工作树、改动资金接口或共享索引。公共交接和进度索引由主线整合者后续串行补录。合并前复核最新主线和组合 CI，等待用户决定。

## 环境与证据

- Node 24.22.1，使用锁定依赖。首轮在无外网临时容器上验证合并版本。第二轮在忽略目录内用项目快照、独立 PostgreSQL 15 新库和独立生产构建，仅用虚构员工与内容，迁移完成。未改日常数据库、项目环境变量、依赖、数据结构或生产开关。
- 扫码基线为 `88f447b`。本机回环 3384 为网站，3386 为 Mac 观察台。仅用户确认的私人 Wi-Fi 开放 3385，限两小时，持随机邀请的浏览器可访问中英文公开页面、虚构咨询和文字客服。仅本机观察台有结束按钮。临时免扫码入口限 20 分钟。无公网隧道。不要在此 HTTP 环境输入真实资料或密码。AI、邮件和客户中心关闭，员工后台不转发。修正版仅监听回环 3387，未替换现场页面。
- 现场反馈两部手机最初连接失败，扫码后均可进入。未获得足以判定原因的设备日志。连接与任务完成分别记录。首次使用者由现场观察者记录，未回传的项目不作推断。手机、桌面、模拟和原型结果分列。次日查单、主体隔离、报价过期与失权、员工审核和退出需在获准环境补验。
- 在浏览器直接打开观察表，或由本机观察台进入。按实修改受测提交号、设备、版本、语言、角色、网络及开关。按任务保存，缺少计时留空，未测写原因。按提交、证据、平台、语言和任务分组。原型单列，完成数包含提示后成功，未测不入分母，中位数只取已计时的成功样本。原始材料仅留本机忽略目录 `.local/mobile-m05/`，未上传。导出前勿清除浏览器数据。
- 结束后从观察台关闭本轮入口。独立容器 `hua-m05-lan-pg-88f447b` 停止时会自动删除临时库，应先完成现场复核和归档。临时网关配置、二维码、口令、日志和截图均不进 Git。

## 已执行检查

- 合并版本的 support-http、inquiry-status --http、mobile-support-browser 通过。中英文客服在服务端写入后模拟丢失响应，重载使用同一请求键，仅一条留言，核对撤销和关闭。
- 基线生产构建与修正版构建均生成 50/50 静态页，有编译和副本锁文件位置警告。使用 node --import tsx 依次运行 customer-access-ui-render、customer-access-recovery-render、quote-v3-customer-render、intake-form-feedback、intake-receipt-render、public-navigation-render、staff-mobile-editor-render 七组集成通过。
- 从 Mac 经实际局域网地址模拟手机，检查英转中再回英、虚构咨询回执、双语转人工并刷新核对，均通过。临时代理预检中修正了静态资源路径与咨询防重请求头转发，再核对无邀请、跨来源、客户中心、财务和后台请求均不可用。未改变应用鉴权。此项不计入实机证据。
- 外部已有 Chrome 和 Playwright，按 M01 方式用 NODE_PATH 指向安装目录。在仓库根运行 `node docs/prototypes/m01/check.mjs` 和 `node docs/acceptance/mobile-m05/check.mjs` 均通过。后者离线验证四档宽度、计时、未计时与未测的分母、分组、保存和 JSON 导出。全用临时浏览器，未写入现场记录。
- 上述独立站点具备已发布的双语演示接机、指南和展会，启用咨询与文字客服。运行 `node docs/acceptance/mobile-m05/public-check.mjs --candidate` 验证 3387，省略参数则指向 3384。只允许同源 GET。修正版首页、服务列表和详情、指南、展会、咨询、客服共 56 组通过，含长标题、放大表单控件文字 50%、纠错焦点及按钮可操作性。两次移动版 Lighthouse 13.6.0 的分数见小结，修正版双语首页均无文字对比度告警。
- 首次完整检查发现浏览器断言的三处全局视口引用被 ESLint 拒绝，明确使用 window 后修正。最终 `npm run check` 退出 0。ESLint 零错误、437 条警告，格式、1,734 个源文件行宽、类型检查通过。单测 1,589/1,589，零跳过。
