# 第 16 章服务商运营与交易保障交接

2026-12-20 · [一页小结](../shanghai-provider-governance-summary.md) · [总计划](../superpowers/plans/2026-12-01-shanghai-first-orders.md) · [第 16 章](../planning/shanghai-first-orders/16-provider-governance.md) · [验收清单](../planning/shanghai-first-orders/10-migration-acceptance.md)

独立文档分支 `codex/shanghai-provider-governance`，从 #273 后的 `33090ba` 建立，随后快进至 #274 合并后的 `0aa2a3d` 并复验。总计划和第 14 章增加入口，第 10 章追加 T21–T32。保留 T01–T20、A01–A05 和原有勾选。保留 F05 合并内容，后续财务批次独立推进。公共索引由财务主线整合者串行维护，本分支仅在 PR 提供交接链接。共享总计划按实际合并顺序复核，优先保留最新财务进度及本章链接。

运营可沿用 B01–B08 准备匿名缺口、试做及异常处理样本。现有机构名称必填与个人入口的差异留给 P5b E 核对。等级、费率、复订和异常提示等另审。本轮没有实施 T21–T32，不改变营业放行、P3a 分批、P5b 先后或现有权限。

## 验证及环境

- Node 24.22.1，按锁文件 npm ci。服务商、交付、财务、报价契约专项 61/61 通过。
- 在 `0aa2a3d` 上加入本次规划后，`npm run check` 退出 0。ESLint 0 错误、439 条警告，Prettier、1,666 个源码文件行宽和类型检查通过，单测 1,583/1,583，零跳过。
- 核对 6 份文档的 74 个相对链接、9 个主题、T01–T32 唯一连续、既有三份文档原文及勾选全部保留。P3a 计划和公共索引未变动。
- 既有 55442、55443 端口有服务，未连接其业务库或停用实例。独立本机 PG15 端口 56416，关闭自动 schema push，空库执行既有迁移并使用虚构账号，串行通过 npm run test:catalog、test:housekeeping、test:business。测试实例已关闭。
- 仅 Markdown。无应用代码、依赖版本、应用环境变量、产品数据库或迁移、开关及部署变化。无外发、招募、资料采集、派工或收付款。本地测试数据与原始日志未上传，云端 CI 以 PR 最新提交为准。
