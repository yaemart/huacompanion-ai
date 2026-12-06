# 上海运营可用价格版本查询

本批按已评审设计实现了服务端内部只读查询：只有当某团队存在唯一覆盖完整服务时段的有效售价，且当前能力、员工/服务商主体、所有人和审核人均满足条件时才返回白名单价格投影；否则返回空或通用不可用错误。

当前工作：`codex/shanghai-version-selection`，最终业务SHA `f72fbbce800a2f948bb9b3029e99c871b32a0908`。Node24 `npm run check`退出0：lint 0错误/440条既有警告、类型和格式通过、1434/1434单测通过；该SHA的push CI run 1071与pull_request CI run 1072均成功，包含CRM与额外核心模块新库集成。随机CRM集成未在本机执行，本机runner缺`.local/crm/pg-password`。详见[独立交接](handoffs/shanghai-catalog-version-options.md)。

无迁移、依赖、环境变量、HTTP/UI、报价接线或产品开关变化；不部署。业务事实、P2b报价接线和Render验收仍未完成。
