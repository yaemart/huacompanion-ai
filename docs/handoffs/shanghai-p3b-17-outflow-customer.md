# P3b-17 两处客户入口与企业自费隔离交接

2026-12-27 · `codex/shanghai-p3b-17-outflow-customer` · [一页中文小结](../shanghai-p3b-17-outflow-customer-summary.md)

## 起点与整合顺序

[#315](https://github.com/yaemart/huacompanion-ai/pull/315) 已合并，提交 `83619994c625a9a00cf8a49e2be0204ed5ce0ef2` 的 [main CI #1614](https://github.com/yaemart/huacompanion-ai/actions/runs/52016299961) 8/8 通过后开本分支。此分支串行维护公共索引、整体与分批计划、第 13 和 18 章。16/18 批已合并，本批待用户决定。

## 本批改动

- 两处客户入口复用资金区。历史关联仅可查公开条款。原生授权客户需具备服务单查看、资金查看及对应动作权限。只凭报价确认、验收、企业代表身份或 AI 不能办理。本人付款证明须能匹配当前付款和核实记录。
- 原查询已有退款进度，但没有按当前授权过滤的可申请原款或独立同意入口。补充服务端投影和严格意图解析。客户提交操作标识及申请金额、原因或明确同意。服务端按当次会话、授权、服务单与原款快照还原原有 P3b-15 命令，继续由原事务复核。原路编号仅在服务端关联原款，不接银行或新收款地址。
- 付款分项显示脱敏原款编号、完成量、费用及原路去向。共享权益沿用原有隐藏规则。未勾选不能同意，版本变化清空选择。会话暂存仅有动作与原键。查证失败只保留公开条款，失焦或切换客户清掉明细，不自动重发。
- T25 在隔离库使用单独的个人加项报价与服务单，复用原生联合签认、入款分配、开工门槛和工时登记。未改原合同或增加自动续时逻辑。三名访客、两晚接待和租车是虚构服务场景，复订新单独立核权。未新增企业代表切换或复订产品入口。

## 本地验证

- Node 24.22.1、独占随机 PG15 测试库。首次 `node scripts/test-crm.mjs finance-outflow-customer` 退出 1，已授权原款列表缺失。接入投影后再复现页面无申请表。追加渠道结果未知用例，发现有余款时同一分项仍出现新申请入口，按分项阻止重复后通过。测试中另修正签认表通过条款关联服务单的查询。
- 真实 Chromium 中英文桌面及窄屏，键盘申请与原键查证、断线、双标签、授予及撤销同意权、方案更新、换号、迟到成功、未知、登记凭证、独立核实。验证企业看不到个人款、历史入口无办理权限、第二批复订不继承。个人加时分支分别验证未同意、过期、资金未知以及放行后重试，原单保持不变。同一分配和 120 分钟登记重试结果一致。
- `npm run check` 退出 0，ESLint 0 错误、437 警告，格式、行长、类型检查通过，单元 1623/1623。以下 33 组以 `node scripts/test-crm.mjs <模式>` 逆序逐项运行，均退出 0，每组自有库剩余 0。

`finance-storage`、`finance-identity`、`finance-grants`、`finance-terms`、`finance-confirm`、`finance-payments`、`finance-allocate`、`finance-corrections`、`finance-amendment`、`finance-transfer`、`finance-gate`、`finance-read`、`finance-http`、`finance-staff-ui`、`finance-desk`、`finance-customer-ui`、`finance-restore`、`finance-acceptance`、`finance-outflow-storage`、`finance-outflow-read`、`finance-outflow-access`、`finance-refund-plan`、`finance-refund-holds`、`finance-refund-attempts`、`finance-refund-reversal`、`finance-supplier-payable`、`finance-remittance`、`finance-commission`、`finance-settlement`、`finance-outflow-day`、`finance-outflow-http`、`finance-outflow-desk`、`finance-outflow-customer`。

## 分支复核与回归

独立复核后补测。初次申请与同意成功后，原选项消失，同键同文重放均返回 409。多付款 100 元核退 30 元后申请剩余 70 元也返回 409。复核时还发现核定时金额与已核实进度同屏容易混淆。以上用例先失败，修正后通过。

- 原操作从签名历史中比对客户、操作键、版本、意图及当前会话与授权，复用既有回执核权。原文只返回原精简回执，换金额、原因或选择仍冲突，申请与同意各写入一次。
- 多付款复用付款根已登记的来源键，余额版本仍用于并发校验。明确标注核定时的已退和占用金额不含本笔。
- 在同一笔渠道结果未知的退款上模拟原回执查询断线，失败时隐藏明细，恢复后核对原键并显示渠道待查证，未发新 POST。

## 边界与下一步

无数据库迁移、持久环境配置或依赖变化。仅本机临时链接原 PG15 测试集群，未复制凭据。无真实渠道、真实客户或对外通知，无附件上传。本地日志忽略，未上传截图或原始报告。独立会话负测不代表已上线企业代表切换。未做 P4 真机或外部试点。

最终提交与两轮 CI 见本批草稿 PR。用户决定合并并确认相应主线 CI 全部通过后，再从最新主线开 P3b-18 组合验收、只读恢复与 P3c 交接。G2 尚未通过。
