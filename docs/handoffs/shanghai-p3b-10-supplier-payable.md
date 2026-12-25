# P3b-10 按服务段核算供应应付

2026-12-25，分支 `codex/shanghai-p3b-10-supplier-payable`。本批独占总计划、第 13、18 章和公共索引，串行整合。[中文小结](../shanghai-p3b-10-supplier-payable-summary.md) · [分批计划](../superpowers/plans/2026-12-23-shanghai-p3b-refunds-settlements.md)。

## 交接基线

[#308](https://github.com/yaemart/huacompanion-ai/pull/308) 合并前两轮检查各 8/8。合入 `1b6204958675dda30d073ad6871d82017ffceca8` 后，[main #1579](https://github.com/yaemart/huacompanion-ai/actions/runs/51791747456) 财务串行作业在末组清理后触及 30 分钟上限，单独重跑该作业，确认同一提交 8/8 后才开本分支。考虑新增整单回归，仅将财务作业时限调到 45 分钟，所有模式仍按原顺序串行运行。

## 业务边界

- 内部 `payableCommand` 复用身份授权、回执与签名账本。运营提交独立签验的协议、供价、实际指派、验收和争议资料。修订指向上一条摘要，原履约记录不改。财务复核并提报，经理独立审批。验收人、补录人、提报人和审批人通过自然人绑定隔离。
- `serviceBasis` 沿签约版本、履约子项、指派和报工逐段核对。用左闭右开的数量区间，小时按分钟折算，不足一分的结果拒绝自动取整。缺项、争议、未报工和无依据的第三方直收不能生成应付。已核提报锁定来源，重复验收、重叠区间和版本内变价不能重复入账。
- 仅有虚构签发夹具。上线前仍需可信验收资料签发、内部操作入口和后续结算复核。本批不执行外部划款，不核销成本，不开放生产。运营补证信息不进入客户回执。

## 数据库与兼容性

新增 `20261225_223000_finance_service_evidence`，先在隔离库升级，再用新程序。新增补证动作、完整性触发器、前序与验收唯一约束。原始绑定表只覆盖初始批次，改约追加的替补项无法写入。服务段复合外键改为履约子项 ID 和服务单 ID，保留跨单约束。已写补证历史后拒绝降级，需保留原记录并前向修复。未改环境变量、依赖、营业开关或生产数据。

## 验证记录

先运行 `node scripts/test-crm.mjs finance-supplier-payable`，重放 F20 后缺少服务证据模块。补齐后发现替补子项查询和外键只覆盖原批次、同版本单价可漂移、换编号能绕过重叠争议，逐项补了回归。复订夹具按团队延续价目版本，退役旧目录价后再建新单，复用既有供应商及其产能。

- 定点通过。F20 保留款 300 元与闲置替补均不生成应付。T18 分两人核算 100、240 元。T31 同供应商复订两段各 55 元，原单 100 元不变。两连接正反顺序争抢重叠区间，仅首笔成功。覆盖同人异号、异文重放、原键找回、撤权、写回执失败及验签失败回滚、空历史降升、带历史拒降和 PG15 备份恢复指纹。
- 回归命令为 `node scripts/test-crm.mjs <模式>`，按以下顺序串行执行。

`finance-supplier-payable`、`finance-outflow-access`、`finance-outflow-read`、`finance-outflow-storage`、`finance-refund-reversal`、`finance-refund-attempts`、`finance-refund-holds`、`finance-refund-plan`、`finance-allocate`、`finance-corrections`、`finance-amendment`、`finance-transfer`、`finance-gate`、`finance-acceptance`、`finance-storage`、`finance-grants`、`delivery-storage`、`quote-snapshot-acceptance`。

Node 24.22.1，`npm run check` 退出 0，单测 1619/1619，格式、行宽、类型通过，ESLint 0 错误、437 警告。上述 18 组均退出 0，16 组财务用例逐组报告自有库剩余 0，另两组报告已回收。部分回归仍有 pg 并发查询弃用警告。日志仅留本机忽略目录，未上传截图或原始报告。

## 独立复核

初版在提报与审批之间遇到客户正常验收时返回 409，追加报工会让原段变为待核。两种情形均先复现。现以签验时的履约版本及其覆盖区间固定提报依据，审批仍重查报工签名、实际指派、有效供价和当前争议。新增客户提出争议后拒批、确认验收后原单可批、追加第二小时报工后第一小时仍可批的回归。修正后重跑上述 18 组均退出 0。类型检查要求先确认数据库返回的版本是数值，补齐后再跑 `npm run check` 退出 0，1619 项全过。

## 接续

提交与分支、PR 两轮 CI 以本批 PR 最终提交记录为准。用户决定合并后核对合并提交的 main CI，全部通过才从最新主线另开 P3b-11，处理代收划付和客户退款共用上限。G2 尚未完成。
