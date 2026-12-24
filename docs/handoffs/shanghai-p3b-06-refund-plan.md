# P3b-06 · 售后申请、退款方案和客户同意

## 基线与范围

按用户决定复核 #304 的 `26f442e`，分支 #1557、PR #1558 各 8/8。[#304](https://github.com/yaemart/huacompanion-ai/pull/304) 合入 `2d7740a`，[main CI #1559](https://github.com/yaemart/huacompanion-ai/actions/runs/51598745707) 8/8 通过。合并树与分支相同。通过后从 `2d7740a2c4abe1e6441117f72fa9ce479200b3f0` 创建 `codex/shanghai-p3b-06-refund-plan`，由本分支串行更新公共索引、[实施证据](../planning/shanghai-first-orders/13-implementation-position.md)、[排期](../planning/shanghai-first-orders/18-release-roadmap.md)和[分批计划](../superpowers/plans/2026-12-23-shanghai-p3b-refunds-settlements.md)。[业务小结](../shanghai-p3b-06-refund-plan-summary.md)

## 读写约定

- 仅在既有 PG15 随机独占库，使用 `commands.ts` 导出的 `previewRefund` 和 `refundCommand`。前者在当前授权下预览申请或方案的依据摘要，后者按原生会话和严格退付协议分派。拒绝批准、占款、执行和核实。沿用现有交易、验签、锁和提交未知恢复。原键同文重放前再核当前权限，异文拒绝。
- 合同与履约沿用 `effectiveContract`、`workHistory`、`nativeDecisions` 和已签收付回放。建项后用原行 UUID 对应交付项，核对最新安排版本，时长按分钟。记录原付款、分配、负责人、完成及未做量、争议和条款。每个售后只允许首次申请一次。同一原行同一可退事项复用权益，溢款按原付款根。确认与申请均不改变 H、R 或原合同，替换和重开追加版本。
- 财务方案要求服务端对完整命令摘要、原路去向及售后核对结果的独立证明。证明涵盖沟通、未决项、保留额及费用来源，只有测试夹具生成虚构证明。未定义真实扣费政策或生成生产证明。不同付款人的来源分开核对。P3b-07 须在审批事务内重核同意及当前授权、原路证明、争议、累计限额和逐笔余额。
- 不增加表和迁移。沿用账本版本 2，内部 `refundRecord` 作为已有 JSONB 事实的附加快照，随 PG 原始投影一并签名，原始协议及旧签名不变。外部命令不接受该字段。读取先验签再选取公开字段。旧程序不认识新增快照时应拒绝读取，回退前先检查账本。无环境变量、CMS 配置、渠道、HTTP 或页面操作变更。客户摘要增加退款字段，不含私有沟通、凭证或其他付款人身份。

## 验证记录

Node 24.22.1。首次 `node scripts/test-crm.mjs finance-refund-plan` 退出 1，缺预览接口。另一次负测发现申请未核对即显示原路，修为待核对。其余验证按本批独占库日志记录。未上传截图或原始报告。

- 注入回执失败，事件、回执、对象、权益、来源、退款和明细七表计数均未变化。真实提交丢响应、独立复查失败后只用原键恢复一次。双连接观察 PG 等锁，客户及负责人分别先到均只有一笔。撤权后历史回执不可读。
- 取消、迟到、改期、退出、驳回、重开、过期、第三方代付、变更金额／去向／合同指纹／版本及过期同意分别核对。实际交付夹具从 30 分钟增加到 60 分钟后原方案失效，客户通过交付入口提出争议后不能同意。仅验证虚构情形，未签认真实 B02–B05 资料。

- `npm run check` 退出 0，ESLint 0 错误、437 条既有警告，格式、行长、类型通过，单测 1619/1619。
- 按 `node scripts/test-crm.mjs <模式>` 分别执行 finance-refund-plan、finance-outflow-access、finance-outflow-read、finance-grants、finance-customer-ui、finance-acceptance、finance-amendment，复核修正后退出码均为 0，七组各自剩余数据库均为 0。整单验收备份与恢复指纹相同。

## 独立复核

三个场景均先复现再修正。改约签认保留 300、当时实付 100、后补 200 时，按签认保留金额和原分配逐笔核对，不能用后来补缴的 200 提报退款。客户同意后、审批前仍允许独立驳回，原键只回放回执，新键不能再沿用旧同意。相同金额按 A、B、A 三笔交错申请时，客户可按公开合同行和行序号逐笔核对，溢款不公开付款键。

## 后续

待用户决定合并并核实 main CI 后另开 P3b-07。G2 整体验收、真实渠道、客户操作按钮及营业批准均未完成。
