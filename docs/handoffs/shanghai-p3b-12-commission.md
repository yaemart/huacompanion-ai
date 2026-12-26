# P3b-12 按已核来源计算伙伴佣金调整

2026-12-26 · `codex/shanghai-p3b-12-commission` · [中文小结](../shanghai-p3b-12-commission-summary.md) · [分批计划](../superpowers/plans/2026-12-23-shanghai-p3b-refunds-settlements.md)

## 基线与范围

[#310](https://github.com/yaemart/huacompanion-ai/pull/310) 的 `8ce06be` 两轮 CI 各 8/8，合入 `d9b10f9dd4599f483a049286424f9adbd4043a03`。[main CI #1589](https://github.com/yaemart/huacompanion-ai/actions/runs/51859474574) 8/8 后才从主线开本分支。本批串行维护公共索引、总计划与第 13、18 章。

- `commissionAgreement` 只接收有独立签核的归因、合同和规则快照。旧协议可解析，缺证不可新增应计。签核绑定服务单、条款摘要、受益人、版本、币种、到期日及完整协议。测试材料均虚构。
- `commissionPayable` 复用资金权限、同人隔离、全局写锁、原键回执与逐项签名。申请写入应付来源，审批复核后才计入余额。首版一单一个有效归因，变更须指向当前应付、沿用归因键、递增版本并变更受益人。
- 仅取华伴收取且有足额分配的服务行。按原约签署时间检查合同有效期，按履约记录检查观察期。部分履约、暂停和待核资金不猜分摊。押金、代收、直收及多收款不计入。
- `commissionDelta` 用整数最小单位。比例按基点，固定额按协议选择按剩余对价比例重算或全退才冲回。向下取整或四舍五入仅作用于累计值。历史补证、实时核退和原路冲正按原分配行复算，与已记差额逐项追加。重归因冲回旧应计，不删除实付，不跨伙伴抵销。供应应付保留独立待核来源。
- `commissionStatus` 是内部计算，未增页面或公开接口。实际结算写入留给 P3b-13。已付超额按主体计算的测试使用虚构已付数，未发生真实出款。

## 存储与回退

新增 `20261226_073000_finance_commission`。调整主键纳入触发事件，使一次审批可逐笔补齐多次历史核退。保留原应付、触发事件和规则版本唯一约束，增加佣金决定唯一索引。应付、调整及批准行随原事件签名。有签核历史拒绝降级，须保留账本并前向修复。同步更新版本检查与旧库升级夹具。

仅使用 Node 24.22.1 和本机 PG15 独占隔离测试库，复用本机测试集群。未改环境变量、CMS、真实数据库、营业开关或渠道。无截图，原始日志保存在忽略目录 `.local/p3b12-*.log`，未上传。

## 实测

定点初跑在确认服务 800 元、核退 50 元后因佣金模块缺失退出 1。修正后定点退出 0。虚构 10% 约定只冲回 5 元。再核退 6 分，累计应计 74.99 元。重归因到虚构 20% 规则后新伙伴应计 149.99 元，原伙伴归零。第一笔退款冲正后新伙伴应计 159.99 元。

另验缺证、观察期、尾差、固定额、已付超额、重复来源、并发审批、撤权、丢响应、回执写入失败、签名损坏、调整失败回滚、空库降升、有记录拒绝降级和恢复。

`npm run check` 退出 0，ESLint 0 错误、437 警告，格式、源码约束和类型检查通过，1623/1623 测试通过。用 `node scripts/test-crm.mjs <模式>` 串行运行以下 22 组，全部退出 0，20 组资金测试均报告自有库剩余 0。

`finance-commission`、`finance-remittance`、`finance-supplier-payable`、`finance-outflow-access`、`finance-outflow-read`、`finance-outflow-storage`、`finance-refund-reversal`、`finance-refund-attempts`、`finance-refund-holds`、`finance-refund-plan`、`finance-allocate`、`finance-corrections`、`finance-amendment`、`finance-transfer`、`finance-gate`、`finance-acceptance`、`finance-storage`、`finance-grants`、`delivery-storage`、`quote-snapshot-acceptance`、`finance-payments`、`finance-restore`。

## 独立复核与复测

首轮复核发现三项问题，均先复现再修正。

- 服务款在申请后被标为争议，原审批仍成功。现在按计佣行对应的实际分配核对付款根、争议与未知阻塞，审批返回 409。无关付款的对账冻结不再阻塞本行。
- 只改押金说明也会使审批失效。现按当前条款核权，回查原申请签核，并逐版比较参与计佣的服务行。中途改价再改回也拒绝。此项及无关冻结使用隔离库真实履约数据和内存构造的版本、付款快照测试，未新增完整改约流程用例。
- 同一合同、合同版本与规则版本可换费率。现检查跨订单签核记录，受益人、币种、有效期、观察期、计费、舍入或冲回规则不一致则拒绝。

修正后定点、上述 22 组集成及 `npm run check` 全部重跑，均退出 0。提交及 CI 以修正后的 PR 记录为准。

## 后续

提交及云端检查见本批 PR。P3b 已合并 11/18，本批待合并。由用户决定合并、核实该提交 main CI 全过后才开 P3b-13。G2、真实结算、经营签核及营业放行均未完成。
