# P2a任务4B维护读取交接

2026-12-05东京。[小结](../shanghai-version-read-summary.md)、[设计](../superpowers/specs/2026-12-05-shanghai-version-read-design.md)、[计划](../superpowers/plans/2026-12-05-shanghai-version-read.md)。

## 基线及边界

已读AGENTS、handoff入口、PR205独立交接及多电脑规范，status干净，branch-vv本机保存。GitHub实核PR205 merged9e2576f962aae71d415de68f634367f43725490b，源30e1a2da7e441690819ae25cc95aa845ea4eef9e；fetch最新origin/main相同，包含关系实核、工作树与main无内容差。从该main新建codex/shanghai-version-read，复用现有隔离worktree，不清其他任务。main合并CI47465066644首查in_progress，不用PR205源CI充当前main结果。

Node24.22.1，锁未变化依多电脑规范复用已安装依赖，未npm安装运行时。已读安装版Next route guide，无新增路由。用户已指定明确本批后内联，不重复索要已授权执行确认。

先补维护只读而不混批准/经营证据：角色仅当前admin/本team manager，price/cost独立页，SQL先过滤当前team及成本实际FK当前范围，原生身份/共享锁/READ ONLY及显式DTO。operators可用售价选项、批准/退役/资格/区间、UI/HTTP和P2b后续，产品开关关闭；不部署/真实业务服务/用户库/自动合并。

## 实现裁决及代价

1. 先维护读取、批准及运营可用选项后续：经营证据未齐，避免400行内混入多套门禁；代价是本批仍不能供运营直接选价或营业。
2. admin显式team/本team manager读取全部技术状态，绑定expectedActorID，不从创建人或其他身份授权；代价是其他角色没有维护入口，需后续专用投影。
3. cost实际FK迁队在SQL中隐藏并影响可维护总数，未核/暂停可读；无类型旧数值不猜身份，creator/reviewer只历史ID；代价是完整历史需要另设脱敏读取，隐藏数据保留不删。
4. 共享锁/READ COMMITTED/READ ONLY并严格检查分页元数据和规范行，异常503不拼全库或半页；代价是部署适配器必须容纳所请求limit（至多50），坏数据需独立修复。

## 验证与交付

各任务先RED再GREEN；基线check、本批check/CRM/modules/真实PG、一次fresh复核及最终SHA CI按实际结果补，不预记通过。两项PR204旧轻微（拒绝正文独立价格/成本标记、合法退役下旧审核字段SQL单独负控）本批不混入、不宣称解决。

无schema/迁移/类型生成/依赖/业务env变化；数据库只用guarded runner新随机虚构库，生产/托管/普通产品入口保持关闭。公共handoff/progress历史保留，独立交接及PR链接供指定整合分支串行索引。

日志/截图/技能记录仅本机忽略归档，未上传；长期记录以Git文档、PR及精确SHA实核CI为准。
