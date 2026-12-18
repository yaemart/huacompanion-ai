# P3a F02 命令、摘要与回执纯协议交接

[一页小结](../shanghai-p3a-f02-protocol-summary.md) · [分批计划](../superpowers/plans/2026-12-18-shanghai-p3a-funds.md) · [设计 §7](../superpowers/specs/2026-12-18-shanghai-p3-finance-design.md) · [F01](shanghai-p3a-f01-amounts.md)

## 基线与范围

[#262](https://github.com/yaemart/huacompanion-ai/pull/262) 已合入 `fae0667`，[main CI #1346](https://github.com/yaemart/huacompanion-ai/actions/runs/50306381080) 七项通过。按完整合并 SHA `fae0667f3f6710634978a98402c468f39c175a62` 核实 push 终态，合并树与 #262 最终提交一致。之后才从该基线建立 `codex/shanghai-p3a-f02-protocol`。本分支串行维护交接、进度、总计划及实施位置。用户合并并核实新 main 后再开 F03。

## 接口与约束

[protocol.ts](../../src/lib/finance/protocol.ts) 按动作严格解析，[types.ts](../../src/lib/finance/types.ts) 从同一字段表推导判别联合。以下均为输入意图，预期身份、版本、授权、审批、证据和摘要须在事务内重新核对。

| 范围       | 允许的动作                                                                | 绑定和后续核验                                                                                                                                  |
| ---------- | ------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| 人员、授权 | bind-person、grant-staff、revoke-staff、grant-customer、revoke-customer   | 员工绑定与授权只用目标员工、人员 UUID 和授权版本，无虚构服务单。客户能力限定本单。F04–05 复核名册、自然人及期限                                 |
| 条款       | submit-terms、approve-terms、sign-supplement                              | 提交嵌入完整 F01 条款，审核绑定联合摘要，客户补签须带批准事件、封套摘要及明确同意。F06–07 比对合同全集，联合确认仍由报价／变更入口持有          |
| 入款       | register-payment、verify-payment、reject-payment、submit-payment-evidence | 核实和拒绝指向原付款版本及摘要。证据仅含来源类型、受控 UUID 和内容摘要。本人线索无代填付款人字段，F08 按渠道核实参考和凭据                      |
| 分配、更正 | allocate、request-correction、review-correction                           | 分配按原付款及批次绑定明细。更正分凭证修订、跨单归属和事实冲正，审批引用申请摘要。F09–10 检查下游及双方权限                                     |
| 转用       | authorize-transfer、revoke-transfer、transfer                             | 客户本人明示同意，逐笔绑定付款和分配安全标识、余额版本、目标行及分期版本、金额、主体、用途和受益人。F11–12 复核两端、有效期、撤销及整组唯一消费 |
| 对账       | reconcile                                                                 | 携服务单范围、主体、账户、渠道、币种、经营日、截止事件和来源摘要。F14 按授权复算，保留原始渠道时区信息                                          |

- 客户仅接受 sign-supplement、submit-payment-evidence、authorize-transfer、revoke-transfer。员工与客户动作集互斥。对象新建用 `objectID: null` 和 `expectedRevision: 0`，已有对象用正 ID 和版本。授权独立使用 grantRevision。支付渠道参考保留原文，空白拒绝，去重另由 F08 处理。
- [digest.ts](../../src/lib/finance/digest.ts) 先重解析，按字段表固定顺序、UUID 小写、UTC 毫秒、整数最小单位重建新对象，保留明细顺序。SHA-256 输入依次为 UTF-8 域名、单个零字节、规范 JSON。域为 `finance-v1/staff`、`finance-v1/customer`、`finance-terms-v1`、`finance-v1/receipt`。已使用的字段顺序和格式不能无版本迁移地改变。
- 回执摘要按序包含命令摘要、五字段回执及事实摘要，校验动作与原键一致。员工回执最多保留动作、键、对象 ID、版本、结果码，客户移除对象 ID 和版本。摘要不证明授权或到账。事件、签名、原键冲突、独立验签及重放由 F03–05 在服务端实现。
- 保留 F01 存量单边界。签认完成早于付款条款补签时不自动倒推到期，F06–07 需明确处理。未更改现有报价原文、公开指纹或交付入口。

## 本机验证

Node 24.22.1。初始直接复制输入、按原 JSON 求摘要时 8 组业务断言均失败，包含对象换序误变摘要以及混入受控字段未拒绝。随后补充独立计算的员工、客户、回执固定向量，以及通用文本处理误删参考号两端空格的失败用例。修正后结果如下。

- `node --experimental-strip-types --test tests/finance-protocol.test.ts` 通过 10/10。
- 同命令追加 `tests/finance-amounts.test.ts tests/delivery-contract.test.ts tests/quote-v3-contract.test.ts tests/quote-v3-input.test.ts tests/quote-v3-protocol.test.ts`，合计 75/75。
- `npm run check` 通过。ESLint 零错误、440 条既有警告，格式、行宽、类型通过，单测 1,563/1,563，零跳过。

没有数据库、环境变量、CMS、依赖或运行时接线变更。本机未运行数据库、HTTP 或浏览器集成。F03 才新增财务运行器。未处理真实资金或密钥。原始日志留在本机忽略目录 `.local/p3a-f02/`，未上传。远端两轮 CI 按最新 SHA 记录在 PR。
