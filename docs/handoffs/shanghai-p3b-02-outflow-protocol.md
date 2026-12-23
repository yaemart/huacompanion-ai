# P3b-02 · 退付命令与安全回执协议

2026-12-23 · [一页小结](../shanghai-p3b-02-outflow-protocol-summary.md) · [分批计划](../superpowers/plans/2026-12-23-shanghai-p3b-refunds-settlements.md) · [设计 §3–7](../superpowers/specs/2026-12-18-shanghai-p3-finance-design.md)

## 基线与集成

#299 的 [分支 #1530](https://github.com/yaemart/huacompanion-ai/actions/runs/51328519014) 与 [PR #1531](https://github.com/yaemart/huacompanion-ai/actions/runs/51328589859) 均为 `dd71f4a` 的 8/8。按用户决定合并，[#299](https://github.com/yaemart/huacompanion-ai/pull/299) 合入 `636dedf`，[main CI #1534](https://github.com/yaemart/huacompanion-ai/actions/runs/51334564858) 8/8 通过。合并树与分支一致，确认后从最新主线开 `codex/shanghai-p3b-02-outflow-protocol`。本分支串行更新公共索引、总计划、分批检查表和第 13／18 章。提交、草稿 PR 与最终 CI 见 PR。

## 供后续接入

- [新协议](../../src/lib/finance/outflow-protocol.ts) 使用独立的 `finance-outflow-v1`。客户只有 request-refund、agree-refund。员工申请使用 request-refund-for-case，另有提案、审批、争议、调整、尝试、核实、返还和冲正。共 23 个动作。[现有协议](../../src/lib/finance/protocol.ts)仅共享字段读法和按动作解析工具，未扩展线上命令表。命令与回执类型由[同一组字段](../../src/lib/finance/types.ts)推导。
- 每次绑定操作键、预期身份、服务单和对象版本、有效合同指纹及付款条款。申请时引用售后依据，方案阶段才产生版本和有效期；同意时须传当前方案摘要和明确同意，批准另带同意摘要。来源明细保序，按规范分配键或应付 ID 去重。分期未建项时两项绑定一起为空，专用溢款桶不得填入分期。退款去向为受控引用。具体归属、原路、到期、供价、人员隔离和金额上限留待库内复核。
- 出款尝试绑定占额与批准来源。退款按每笔原路，结算按受益人和应付分配版本。登记和核实时金额、币种须与占额一致。未知与失败分开，失败必须有受控证据。证据由来源类型、UUID 和内容摘要组成。外部交易参考保留原值。实际不符的事实需后续进入差异核对，不得用本协议当成功凭证。
- [摘要](../../src/lib/finance/digest.ts)重新解析规范字段，区分客户／员工、动作和回执。证明输入绑定命令摘要、内部结果与事实摘要。同键异文的 409 由后续事务实现。客户投影只含动作、操作键和结果码。摘要本身不能证明身份或执行成功。旧 F02 和格式 3 走原有路径。
- 本批无存储、迁移、环境、依赖、API 分派、UI、部署或资金动作。未在本机运行数据库及浏览器集成。用户决定合并且该提交 main CI 成功后，再从最新主线开 P3b-03，不提前开放写入。

## 验证

- [定点测试](../../tests/finance-outflow-protocol.test.ts) 首次缺模块失败（退出 1），初版 9 项通过。追加专用溢款和未建项分期，复现两项失败（退出 1），分开来源类型并校验成对绑定后通过。补独立编码的固定摘要及逐字段变异检查。原始日志留本机忽略目录，未上传截图或报告。
- Node 24.22.1 下 `node --experimental-strip-types --test tests/finance-outflow-protocol.test.ts` 13/13。再合跑 finance-protocol、finance-settlement-math、quote-v3-protocol 三份测试，共 51/51。`npm run check` 通过，完整单测 1,619 项，0 失败、0 跳过。以上退出码均为 0。ESLint 0 错误、437 条既有警告，Prettier、1,778 个源码文件行宽和类型通过。校验本轮 40 处本地链接及 18 批检查表。
