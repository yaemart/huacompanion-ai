# CRM D1d D2b2：严格员工授权HTTP入口

2026-12-01。已核实PR160合并且包含最终c4297e6，从最新origin/main `00b46f2b1ad5fbc30c2d211d0df1761f1cab3b04` 建立 `codex/crm-d1d-access-api`。

新增 `/api/customer/access` GET：grants单目标分页、管理员cutover-preview、imported-link-preview。导入预览可用legacyLinkID，或通过本客户/目标可见的sourceID定位；先当前目标鉴权，验证来源归属，再复核全部历史目标及完整覆盖，同一READ ONLY RC三锁事务内返回预览，不返回其他业务资料。参数严格白名单/单值，对象编号正int32，分页默认25、每页1–100，响应与错误no-store。

POST仅Grant/Cutover/Imported严格联合；同源、流式16KiB、原生员工、预期发起ID和规范化正文后调用既有wrapper。产品授权false，合法写统一503，不在产品环境执行转换/授权/撤销。深层或循环非数字legacyLinkID在递归之前拒绝400，先前栈溢出已真实RED→GREEN；HTTP14KiB深层正文也须400。

真实HTTP缺失路由404应401已RED；新回归覆盖安全字段、合法来源到旧关联预览、参数/动作/未知字段/数字字符串拒绝、未登录/角色/跨范围、同源/体积、关闭写入、全表零写、读取等281时原生logout后401。关闭的POST不领取事务锁，成功写与原键回放沿D2b1隔离PG验证，成功HTTP留D4最终放行验收，不改变产品开关以制造测试。

当前check976/976、lint0错误/434既有警告、1103源码行长无例外；完整CRM（生产build/154页面/实际HTTP）及modules均退出0；业务源码170≤400。独立整批复核与精确提交CI以本批PR最终回执为准，不预填通过。

裁量与误判代价：PR160合并后继续原D2（可能早于预期，仍隔离）；保留legacyLinkID并新增可见sourceID预览（增加一种严格查询形式）；闭门POST只验503/零写、真实等锁用GET（成功HTTP须D4补验）；D3/D4按顺序后置（整阶段未完成）。无依赖/迁移/产品环境变量/.env变化，其他任务文件/旧记录保留，不操作原演示或真实库，无真实发送/费用；不合并、不部署，产品授权false。原始日志仅本机忽略目录.local/crm-d1d-access-api，未上传。

单次独立复核0严重/2重要/2轻微。两重要均真实HTTP RED→GREEN集中修正：范围外/不存在/错客户旧关联404的完整JSON与no-store统一，POST未知及重复query由503改400且零写。完整有效命令仅替换legacyLinkID构造14KiB深层正文400；分页文字更正为默认25、每页1–100，无延期轻微项，无二次复核。修正后check976/976、lint0/434，完整CRM（build154页面/实际HTTP）及modules均退出0。最终业务源码170≤400；精确提交和两套CI/订阅以[PR161](https://github.com/yaemart/huacompanion-ai/pull/161)最终实核回执为准，旧24fd9aa不能作为修正提交证据。
