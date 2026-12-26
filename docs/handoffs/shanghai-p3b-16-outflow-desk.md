# P3b-16 员工处理与财务复核交接

2026-12-26 · `codex/shanghai-p3b-16-outflow-desk` · [一页小结](../shanghai-p3b-16-outflow-desk-summary.md)

## 基线与范围

[#314](https://github.com/yaemart/huacompanion-ai/pull/314) 合入 `720b4ec5cb5aa7a9642de8e4791a0c580856a80f`。[main CI #1609](https://github.com/yaemart/huacompanion-ai/actions/runs/51947718868) 8/8 通过后开本分支。本分支串行更新公共索引、总计划、分批计划及第 13、18 章，现已合并 15/18 批，本批待用户决定。

- 员工服务单和财务工作台共用退款与结算区。授权表增加退付动作，保留原默认值。服务端按当前账号、团队、服务单、收款主体、动作、负责人和实际人员分工生成待办。仅有管理员身份看不到资金明细。
- 原入款工作台没有退付审批所需的当笔授权投影。扩展原生 `GET /api/business/finance/desk?caseID=…&view=outflows`，复用签名历史、分项账本、P3b-14 未结尝试与应付余额。页面只收脱敏依据及操作标识。浏览器提交 `finance-work-v1` 意图，先向原 desk POST 重读版本取摘要，再由原提交入口重建命令、比对摘要并走原有写事务。新意图如已过期须按原键查证，不自动重发。
- 负责人代申请、已签方案审批或驳回、已验收分段应付申请和审批、部分结算、争议与复核、执行登记、开始前撤销、结果未知、凭证补录、核实未执行和独立核实。登记执行不会对外发起转账。浏览器仅暂存动作、原键和摘要。失焦清表，恢复时重读。未知结果先查原键，再查同一次尝试。
- 退款核定、服务验收仍依赖已有可信签认。退付权限清单覆盖原有命令，未增加人工签发核定、上传证明、代收返还或冲正表单。已有协议继续适用。无新增配置、环境变量、依赖、数据库结构或迁移。不接入生产、真实渠道、伙伴、服务商或智能体操作。

## 验证

- Node 24.22.1，独占随机 PG15 虚构库。`node scripts/test-crm.mjs finance-outflow-desk` 首跑退出 1，合法主管查询返回 400。补充授权投影后通过。新增两段供应验收测试先未见应付入口，接入既有分段依据后退出 0。浏览器键盘测试沿用仓库的 Enter 按键文本。
- 真实 Chromium 覆盖负责人、主管、财务、管理员换号、失焦清除、自核拒绝、旧版提交 409、丢响应刷新后查原键与原尝试、渠道未知不重付、补证及核实。375 像素下分开显示已付 3000、争议 500 个最小单位，另申请结算 500。两段供应服务各生成一笔申请，未向浏览器传原验收凭证。
- 首次财务回归在 `finance-staff-ui` 发现新增授权改变表单默认项。改为末尾追加。拆分投影函数时类型检查发现余额状态未收窄，改为仅捕获已知状态。最终 `npm run check` 退出 0，ESLint 0 错误、437 警告，格式、源码行长、类型检查通过，单元 1623/1623。
- 下列 32 组逐项运行 `node scripts/test-crm.mjs <模式>`，最终均退出 0，每组自有库剩余 0。覆盖原权限、撤权、重复提交、签名损坏、恢复及原工作台。未跑 P3b-18 跨模块总验收。日志留本机忽略目录，未上传截图或原始报告。

`finance-staff-ui`、`finance-desk`、`finance-outflow-desk`、`finance-outflow-http`、`finance-http`、`finance-storage`、`finance-identity`、`finance-grants`、`finance-terms`、`finance-confirm`、`finance-payments`、`finance-allocate`、`finance-corrections`、`finance-amendment`、`finance-transfer`、`finance-gate`、`finance-read`、`finance-customer-ui`、`finance-restore`、`finance-acceptance`、`finance-outflow-storage`、`finance-outflow-read`、`finance-outflow-access`、`finance-refund-plan`、`finance-refund-holds`、`finance-refund-attempts`、`finance-refund-reversal`、`finance-supplier-payable`、`finance-remittance`、`finance-commission`、`finance-settlement`、`finance-outflow-day`。

## 分支复核

首版 `fc9cb06` 的 PR CI 8/8，push 财务任务取消，未计为全绿。复核按以下场景补测。

- 同一权益行对应两笔付款。逐笔显示去向并按原权益行列核定费用、完成和剩余量，撤回客户授权后不再展示审批。历史回放中无签认方案的记录仍计入余额，不生成待办。
- 已划代收 80、来源 100 的退款申请 50 显示待返还 30。改约保留对价和原款限额共同约束申请。只放宽需求登记，审批前仍须先返还。
- 应付列原额与净额，列出争议区间和实际冻结额。新争议使旧结算失效或暂停执行时保留撤销入口。审批、执行前沿用写端对应的只读条件。已冲正状态可结束回执查询。
- 新增断言先复现核定信息和待返金额缺失。双付款夹具另复现历史记录缺少可执行方案时工作台不可读。修复后定点复跑通过，包含浏览器模拟返回已冲正状态。原始签认及渠道证明不在前端签发。

## 下一步

推送提交及两轮 CI 以本批 PR 为准。P3b-16 经用户决定合并且相应 main CI 全过，再从最新主线开 P3b-17 两处客户入口与企业自费隔离。G2、B01–B08 和 P4 保持原门槛。
