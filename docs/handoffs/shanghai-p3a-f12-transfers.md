# P3a F12 逐笔转用授权与成对调账交接

2026-12-21 · `codex/shanghai-p3a-f12-transfers` · [一页小结](../shanghai-p3a-f12-transfers-summary.md) · [Task 12](../superpowers/plans/2026-12-18-shanghai-p3a-funds.md) · [阶段位置](../planning/shanghai-first-orders/13-implementation-position.md)

## 基线和范围

[#284](https://github.com/yaemart/huacompanion-ai/pull/284) 合入 `3a7032725004c737131022b5080469ef0d3ca6bb`。[main #1455](https://github.com/yaemart/huacompanion-ai/actions/runs/50680514301) 八项全部成功后，从该提交独立开 F12。此分支串行维护公共索引。F13 须等用户决定合并 F12，并核实合并提交自己的主线 CI。

- [改约确认](../../src/server/delivery/amendment-confirm.ts)只在客户另附完整 `transferConsent` 时同事务签入独立授权。漏选不扣款。拒绝改约不能夹带授权。事后可按 F02 协议另签，客户回执只含动作、原键、结果。
- [命令](../../src/server/finance/transfer.ts)在客户鉴权、权限来源和财务人员范围下处理签认、撤销、执行与回放。执行绑定原授权摘要和整组有序明细。到期以数据库写回执时刻判定。执行或撤销共用唯一后继。
- [分项核对](../../src/server/finance/transfer-balance.ts)按 F11 封存的各笔来源先保留已履约金额。同一笔内按原批次和明细顺序保留，后来补足的款项不进入可转范围。只允许转到签认映射中的替补分期，不抵其他项。每对扣增共享一个金额，按组推进付款、行和分期版本。
- [回放](../../src/server/finance/transfer-events.ts)核对原付款证明、签名、消费关系和成对明细。余额按事件顺序重建，不改 F11 的历史签名或渠道入款。缺表、未知账本及证据损坏时拒绝使用。
- [迁移](../../src/migrations/20261221_080000_finance_transfers.ts)增加 `finance_payer_proofs`、`finance_transfer_events`、`finance_transfer_pairs` 三张私有只追加表。非空拒降级。测试以已核入款、交易根、付款人引用和证据事件注入独立虚构证明，客户端不能签发。无生产证明来源时不能转用。恢复须保留同一签名密钥和完整账本，按隔离验收流程核对指纹。

## 验证记录

- Node 24.22.1，隔离 PostgreSQL 15。初次 `node scripts/test-crm.mjs finance-transfer` 对缺原付款人证明返回 503，预期 403。修复后通过。验证未勾选、缺权限、同时签认失败回滚、事后同意、过期、撤销、改主体及版本、调账中断、旧键回放、二次执行和明细篡改。仅换受益人的对照使用实际账本投影的内存副本。退款占额用隔离阻断记录模拟。
- 两连接实测 726271 等待。先撤销与先执行均只有先提交者生效。第二笔写入故障后成对记录为零。正常执行两笔后原项保留 30,000 分，新项已分配 70,000 分，缺 14,000 分。覆盖已填充 F11 库升级、重复迁移、备份恢复及非空降级保护。
- `node scripts/test-crm.mjs delivery-storage`、`delivery-amendment-confirm`、`quote-snapshot-acceptance` 均退出 0。
- `npm run check` 退出 0。ESLint 0 错误、439 既有警告，格式、1,711 个文件行宽及类型通过，1,583 个单测通过，0 失败、0 跳过。
- `node scripts/test-crm.mjs finance` 十个专项全部通过，逐项清理后本次所属库余量均为零。验证转用后可另核 14,000 分补足目标缺口，已执行的原键不重复扣增。

## 未开放事项

未变更环境变量、依赖、CMS 集合或生产数据库。未部署，无真实凭证、支付、退款、对外接口或页面。F13 负责履约放行，后续查询与客户界面需提供安全明细和未预选的逐笔选择。P3b 接真实占额读源后须复验争锁。原始日志仅本机忽略归档，云端证据见任务 PR。
