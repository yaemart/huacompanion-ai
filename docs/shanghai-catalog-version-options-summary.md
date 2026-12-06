# 上海运营可用价格版本查询

本批按已评审设计实现了服务端内部只读查询：只有当某团队存在唯一覆盖完整服务时段的有效售价，且当前能力、员工/服务商主体、所有人和审核人均满足条件时才返回白名单价格投影；否则返回空或通用不可用错误。

当前工作：`codex/shanghai-version-selection`。CI依次暴露fixture版本冲突、review scope缺项、负责人自批和批准理由缺依据标识四项夹具问题；现由另一虚构管理员以`pricing=fixture-only`理由批准。Node24 `npm run check`退出0：lint 0错误/440条既有警告、类型和格式通过、1434/1434单测通过。随机CRM集成未在本机执行，本机runner缺`.local/crm/pg-password`；最新修正SHA的CI仍待核验。详见[独立交接](handoffs/shanghai-catalog-version-options.md)。

无迁移、依赖、环境变量、HTTP/UI、报价接线或产品开关变化；不部署。业务事实、P2b报价接线和Render验收仍未完成。
