# 上海目录版本受控维护交接

## 2026-12-07合并状态更新

[PR212](https://github.com/yaemart/huacompanion-ai/pull/212)已合并，源head为`3b8de6042deac40a2c8448c957daa0846c37fd57`，main合并提交为`893a980872bd205d6adbe30ebdd2f9f2179504b8`，北京时间2026-12-07 20:45:20。合并提交CI终态、任务3–5验收对照与延期统一见[P2a收口交接](shanghai-p2a-closeout.md)。本批收口只更新文档，不部署、不开产品写入。

下文保留合并前实施记录；其中“草稿／未合并／由用户决定”等为当时状态，当前合并事实以上述回执为准。运行环境匹配、实际DB身份不符的独立HTTP反例仍为S01待补强，不因已有门禁代码或CI绿色视为覆盖。

本轮还核对到浏览器证据边界：现有A→B→A测试是同一管理员切团队，退出／换号／撤权后释放旧响应的工作台独立浏览器场景尚未验证，列为收口S02；历史勾选不代表这些场景已覆盖。

## 合并前实施记录

状态：实现已提交并推送；PR #212 保持草稿且未合并；未部署、未开放产品开关。

## 起点与分支

- 基线：`d71b0b40b1ff95aab5c5e25d8f720adee4bf79dd`（PR #211合并后的main）。
- 本地任务分支：`codex/shanghai-version-maintenance`。
- 实现提交：`1a2f7519791146c3c9d7382c1a24ad951fa49e70`；其后已推送文档回执提交`e9987f4526a2a478dbab2fc025ce1d0469dcaedc`。当前分支head与最新SHA、CI以[PR #212](https://github.com/yaemart/huacompanion-ai/pull/212)为准。
- GitHub官方分支API复核`main`仍为`d71b0b40b1ff95aab5c5e25d8f720adee4bf79dd`，与PR基线相同；本地`origin/main`也指向该SHA，基线为最终提交祖先。此前本地fetch未能写入外部共享worktree的`.git/.../FETCH_HEAD`（权限拒绝）。
- 草稿PR：[PR #212](https://github.com/yaemart/huacompanion-ai/pull/212)，面向`main`；仍为open/draft，未合并。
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
- 实现SHA `1a2f7519791146c3c9d7382c1a24ad951fa49e70` 的push CI [run 47706809603](https://github.com/yaemart/huacompanion-ai/actions/runs/47706809603) 与pull_request CI [run 47706852538](https://github.com/yaemart/huacompanion-ai/actions/runs/47706852538)，以及文档回执SHA `e9987f4526a2a478dbab2fc025ce1d0469dcaedc` 的push CI [run 47710148765](https://github.com/yaemart/huacompanion-ai/actions/runs/47710148765) 与pull_request CI [run 47710152823](https://github.com/yaemart/huacompanion-ai/actions/runs/47710152823)，均为attempt 1、completed/success、4/4作业通过。各套包含单测/类型、迁移构建集成、CRM隔离PostgreSQL回归，以及PG15备份和运行镜像检查；订阅凭据检查成功。

## 未完成与恢复边界

- 本批实现、本机验收、推送和独立代码复核均已完成。复核发现的关闭门禁响应顺序问题已修正并推送至提交`965529b10996ea42b11303d380f47b009e262fc2`；其push CI [run 47812959088](https://github.com/yaemart/huacompanion-ai/actions/runs/47812959088) 与pull_request CI [run 47812965772](https://github.com/yaemart/huacompanion-ai/actions/runs/47812965772) 均attempt 1、completed/success、4/4作业通过。若main前进，先评估兼容性并对最终新SHA重跑CI。由用户决定是否将PR标为ready及是否合并。
- PR合并仍由用户决定。Render验收站不部署、不覆盖；产品维护写开关仍默认关闭，非隔离环境POST继续503。
- 独立审查后修正POST顺序：先检查运行环境和运行时数据库身份写门禁，再处理Origin、正文和员工认证，确保关闭时无效Origin／JSON／超限正文均返回503。相关HTTP回归、Next构建和本机`npm run check`（1436/1436）通过；默认沙箱因回环端口权限不足而失败，完整检查改在允许本机runner的环境成功完成。审查者确认此次修正解决问题且未见实质回归；“环境标记匹配但数据库身份不符”的独立HTTP断言仍可补强。
- 未完成真人业务审批/真实经营依据核实，不把演示值转成正式价格、成本、责任或资格；P2b六方责任和报价快照不在本批。
- 未知写入结果必须保留原始正文和`operationKey`，按同键回放；不得清理审计或退役历史。
- 不部署、不合并、不开放产品开关；任务4整体及Task 5仍未因本地技术验收而视为业务放行。
