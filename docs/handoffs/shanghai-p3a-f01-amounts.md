# P3a F01 金额、分期与覆盖纯契约交接

[分批计划](../superpowers/plans/2026-12-18-shanghai-p3a-funds.md) · [设计 §2、§4、§5](../superpowers/specs/2026-12-18-shanghai-p3-finance-design.md) · [一页小结](../shanghai-p3a-f01-amounts-summary.md)

## 基线与范围

[#261](https://github.com/yaemart/huacompanion-ai/pull/261) 已合入 `39d662b`，[main CI #1343](https://github.com/yaemart/huacompanion-ai/actions/runs/50292967056) 七项通过。按完整合并提交 `39d662b622e4544c37a35b6bcb1bcab4822258f1` 核实 push 终态，合并树与 #261 最终提交一致。此后才从该基线建立 `codex/shanghai-p3a-f01-amounts`，本分支串行更新交接、进度、总计划和实施位置。只交付 F01，用户决定合并，核实合并后的 main CI 通过才开始 F02 命令、摘要与回执。

## 给调用方的约定

- [money](../../src/lib/finance/money.ts) 接受 1 至 1,000,000,000 的整数最小单位。冻结价允许正零。解析结果保留可直接写入 JSON 的有界整数，逐项转 BigInt 求和，金额不做隐式转换。
- [parseTerms](../../src/lib/finance/terms.ts) 按 `finance-terms-v1` 严格解析合同根、来源版本、行、收款方向、用途、受益人、取消退款条款版本及说明。公司沿用格式 3 的 company，第三方用 provider ID。币种贯穿计划、行和分期，分期 UUID 全计划唯一。逐行核平后再核总额。押金独立列行，零价不得造分期。仅后付须明示 waived，仍保留正额义务。
- `dueInstallments` 输入已解析行、调用方提供的判定时点与签认时间，输出逐期明细。时间须带时区并规范成 UTC。选择整秒计期限。安排、开工前分期在节点与固定截止或条款签认加期限之间取先到者。执行复查沿用开工要求。完成后款只接受已签认完成事件加期限。
- [coverage](../../src/lib/finance/coverage.ts) 输入同一分期、同币同收款主体的各原分配余额。每桶先验非负及共同上限，再求和。放行缺口扣除退款占额的影响，补款上限只认可实退。划付及其占额只减少可用余额。retained、disputed 表示剩余可用额内互不重叠的保留与争议部分，仅另扣可转额。汇总 free、transferable 不授权扣具体来源。
- F06–07 还须以受信有效合同核对行全集、保留对价、真实主体、条款、批准与客户签认。F09 和 F13 负责按来源、分期归组，使用事务库时和真实证据，缺计划、证据损坏或争议不得仅凭缺口为零放行。P3b 前退付、划付均为虚构算例。

## 本机验证

Node 24.22.1。[专项](../../tests/finance-amounts.test.ts) 先以仅计毛额、直接返回条款和全部分期的临时实现运行，11 组断言均失败。占额 30 的缺口误为 0，代收 100 占用 80 后误报可用 100。替换临时实现后运行下列检查。

- `node --experimental-strip-types --test tests/finance-amounts.test.ts` 通过 11/11。含提前开工、截止边界、完成签认、错币、重复期号、免预付、零价、逐桶超占及补款。
- 同命令追加 `tests/delivery-contract.test.ts tests/quote-v3-contract.test.ts tests/quote-v3-input.test.ts tests/quote-v3-protocol.test.ts`，合计 65/65。
- `npm run check` 通过。ESLint 零错误、440 条既有警告，格式、行宽、类型通过，单测 1,553/1,553，零跳过。

本批未修改运行入口、报价和交付行为、数据库、环境变量或依赖。未在本机运行数据库、HTTP 或浏览器集成，财务隔离运行器从 F03 开始。未执行真实资金操作。原始日志留在本机忽略目录 `.local/p3a-f01/`，未上传。按最终 SHA 的 push 与 pull_request 结果记入 PR。
