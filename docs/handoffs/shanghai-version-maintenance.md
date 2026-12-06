# 上海目录版本受控维护交接

状态：进行中；未提交、未推送、未建PR、未部署。

## 起点与分支

- 基线：`d71b0b40b1ff95aab5c5e25d8f720adee4bf79dd`（PR #211合并后的main）。
- 本地任务分支：`codex/shanghai-version-maintenance`。
- 本轮通过GitHub官方ref API复核`main`仍指向同一SHA；本地`git fetch origin`未能写入外部共享worktree的`.git/.../FETCH_HEAD`（权限拒绝），因此未改写本地remote-tracking ref。
- 本次没有新迁移、依赖或运行时环境变量；只为专用集成runner增加`HUA_CATALOG_MAINTENANCE_*`测试环境。

## 已完成的实现片段

- 新增维护写入门禁：要求精确CRM runner随机库名、`crm_owner`、PG15、数据库注释运行标记、loopback目标及真实数据目录匹配。
- 新增`/api/business/catalog-versions` GET/POST路由；默认写请求503、`no-store`，启用写入前再次核对目标库身份；读取与命令分别复用既有目录版本核心服务。
- 新增仅经理/管理员可进入的维护页；管理员须手输团队ID，经理使用所属团队；页面支持分页读取、价格/成本结构化草稿创建和修订、送审、退回、批准与退役。未核实信息可保持空白，完整校验及批准资格仍由服务端执行。
- 新增工作台导航链接及专用CRM runner模式；runner覆盖匿名/经理/管理员默认关闭写入与数据库指纹、团队和角色隔离、草稿修订、未完整草稿不得送审、服务端提交后丢响应的同键回放，以及1440/390 Chromium、Tab/Enter和原键正文不变。
- 目录枚举从包含Node crypto的服务端校验模块拆分到浏览器安全选项模块。

## 验证

- Node：使用`.nvmrc`指定的24.22.1。
- 新机独立测试环境：本worktree内忽略目录`.local/crm/pgdata`，PostgreSQL 15.15、`crm_owner`、`127.0.0.1:55443`；密码仅在权限为0600的忽略文件`.local/crm/pg-password`。验收后随机`hua_crm_test_*`库数量为0。隔离PG保持运行供后续本地验收；没有Web/worker运行。
- `node scripts/test-crm.mjs catalog-version-http`：退出0；空库迁移、默认关闭写入/权限和数据库指纹、经理/管理员团队范围、草稿修订、丢响应后的同键回放、停职令牌拒绝及真实HTTP均通过。Chromium桌面1440与手机390、键盘操作、原正文/键恢复及A→B→A迟到响应隔离通过。命令内Next生产构建退出0，包含`/api/business/catalog-versions`和维护页。
- `npm run check`：退出0；lint、格式、源码风格、类型检查通过；单元测试1436/1436通过。lint保留既有警告，没有错误。
- `npm run test:crm`：完整串行套件退出0，末尾为`CRM test completed; only run-owned database removed.`
- `npm run test:modules`：完整串行套件退出0，末尾为`CRM modules completed; only run-owned database removed.`
- PR前复核发现取消修订后表单的非受控字段会留在新草稿中；通过真实Chromium断言先复现，再用草稿ID作为表单key修复。最终`node scripts/test-crm.mjs catalog-version-http`及Next构建退出0，浏览器验证金额、币种和说明均清空，并继续通过1440/390、键盘、原键恢复和A→B→A迟到响应检查。
- 表单复核修复后再次运行`npm run check`退出0：440条既有lint警告、0错误，格式、1346个源码文件行长、类型检查通过，单测1436/1436。完整CRM/modules套件是在该单点UI修复之前通过；最终修复由对应HTTP/Chromium集成覆盖。
- 修复并回归验证了本任务发现的runner/fixture问题：渲染测试路径、Node preload相对导入、Fetch需消费响应体才观察到断连、版本类型控件的可访问名称、管理员页面水合后输入、Next子进程退出事件竞态、临时验收项目复制未跟踪源码，以及Payload测试进程保留pool句柄。
- 每个CRM runner只写入并删除本次自建随机虚构库；没有触碰其他库、订阅demo、真实资料、个人Postgres或托管服务。
- GitHub CI尚未运行：任务分支未推送，不能把本机绿色替代最终SHA的云端结果。此前`git fetch origin`不能写外部共享worktree的`FETCH_HEAD`，该限制仍须在有权限的整合环境核对。

## 未完成与恢复边界

- 本批本地定点和全套CRM/modules验收已经完成；尚需独立代码复核，检查最终diff及远程main是否前进，再按仓库流程提交、推送并创建面向main的草稿PR。最终SHA的push/PR CI需另行实核。
- PR合并仍由用户决定。Render验收站不部署、不覆盖；产品维护写开关仍默认关闭，非隔离环境POST继续503。
- 未完成真人业务审批/真实经营依据核实，不把演示值转成正式价格、成本、责任或资格；P2b六方责任和报价快照不在本批。
- 未知写入结果必须保留原始正文和`operationKey`，按同键回放；不得清理审计或退役历史。
- 不部署、不合并、不开放产品开关；任务4整体及Task 5仍未因本地技术验收而视为业务放行。
