# P2c C03 授权待建项列表交接

[PR #250](https://github.com/yaemart/huacompanion-ai/pull/250) 的 main 合并提交为 `de0b4ded154a50e5f3eca674e76a202f172c7060`，文件树与源提交 `866f4f7` 相同。main push CI 七项成功，已单独核对 CRM 主回归、新库 modules 和交付 PG15。分支 `codex/shanghai-p2c-delivery-pending` 从该基线创建，并串行更新交接索引。[main CI #1294](https://github.com/yaemart/huacompanion-ai/actions/runs/49658606189) · [阶段小结](../shanghai-p2c-delivery-pending-summary.md)

## 员工 GET 接口

- `GET /api/business/delivery` 默认按服务单 ID 升序返回待建项清单。可指定 `state=pending|needs-review|legacy-review|itemized|all`、`sort=asc|desc`、`limit=1…100`（默认 25）及 `cursor`（上页最后一条 ID）。原生员工会话按现行团队和负责范围读取。响应含 `rows`、`total`、`nextCursor`。总数覆盖完整筛选结果，末页游标为空。
- `GET /api/business/delivery?caseID=<ID>` 返回本单 ID、标题、服务单版本和状态。列表及详情共用判定。仅发送的报价可在有权详情得到 `unconfirmed`，各列表均排除该状态。未登录返回 401，无业务权限返回 403，越权和不存在的服务单均返回相同 404。重复或无效查询参数返回 400。所有 GET 响应均标记 `no-store`。
- 按当前服务单归属筛选后，读取本单已接受的报价、对应的客户签名、原批次和行。先验证签名，再按 C01 规则核对指针、原合同指纹、原确认事件及全部行的数量和单位。完整批次还要验证交付回执。未写入待建项标志，点击、排序、翻页及重放确认均保留原经营数据与历史。
- 复用 C02 独占 PG15 的实际库归属门禁；新增 `delivery-pending` 专项并纳入已有 `delivery` 聚合。此批无新环境变量或迁移。C04 的建项命令须在独立写事务中重新核验当前负责人和合同。

## 验证记录

- 基线第一次运行报告未知专项模式；注册运行器后，实际 Next 服务对缺失接口返回 404，匿名读取期望 401。实现后通过真实员工登录和客户确认 API 验证。
- 历史格式 3 确认经填充前版迁移后可直接查到；新报价在首次客户确认前后呈现不同状态。覆盖旧格式、错误密钥签名、缺少确认回执、已有完整批次、服务单转交、跨团队同名询盘、物理库用途错误及全表指纹零写。
- 独立复核指出同页错误指针会把另一服务单的报价误计入候选。PG 反例复现后，改为按报价自身的父单和 accepted 状态取候选，再核对每一单自己的 acceptedQuote。验收包括超过 64 个服务单的内部扫描及客户端正反序分页。
- 使用 Node 24.22.1 和 PostgreSQL 15。定点命令为 `node scripts/test-crm.mjs delivery-pending`，聚合为 `node scripts/test-crm.mjs delivery`。两项命令实测通过，两个随机库均已由运行器清理。最终 `npm run check` 通过 1542/1542，零跳过，ESLint 零错误及 440 条既有警告。1595 个候选源码文件的哈希与实际隔离环境一致。本机原始日志保存在忽略目录 `.local/p2c-pending/`，最终提交与云端 CI 链接见 PR。
