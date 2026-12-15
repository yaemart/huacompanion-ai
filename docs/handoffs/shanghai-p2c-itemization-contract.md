# P2c C01 建项纯契约交接

## 合并基线

[PR #248](https://github.com/yaemart/huacompanion-ai/pull/248) 于北京时间 2026-12-15 21:25 合入 main。合并提交 `867024376d6edf75eaae813aa171b2a18b45b174` 与源提交 `c71bc649f93ce59f16feaf34c529f42abccaccc7` 的文件树相同。该提交的 main push CI 终态为 success，六项作业均成功，CRM 主回归与新库 modules 两个步骤均已单独读取核实。[main CI #1284](https://github.com/yaemart/huacompanion-ai/actions/runs/49550575163)

分支 `codex/shanghai-p2c-itemization-contract` 由该基线创建，串行更新公共交接索引。[批准的 C01 范围](../superpowers/plans/2026-12-15-shanghai-p2c-delivery.md) · [阶段小结](../shanghai-p2c-itemization-contract-summary.md)

## 两个纯函数

- `classifyItemization(source, bindings)` 重算原格式 3 冻结合同指纹，并比对服务单当前确认指针及服务端已验签的 confirm 事件标识。仅已接受且未建批次、无原始行绑定时返回 pending；存在完整批次且与所有合同动作逐行一一对应，返回 itemized。数据缺失、局部或错配均返回 needs-review。
- `source` 投影含 caseID、acceptedQuoteID、原存储报价（含 status）和已验签确认的 caseID、quoteID、quoteRevision、contractFingerprint、action、eventID。签名核验与当前身份授权由后续受信服务完成。不能用客户提交的确认摘要调用纯判定后直接写库。
- `bindings` 包含 batch（可空）和 rows（必须提供）；读取端须包含该来源的全部原始绑定及异常孤立记录。批次须指向原确认事件；每条绑定核对其父批次、服务单／报价／版本／指纹及原 lineId、quantity、unit，且 itemID 唯一。检查的行与首次建项一一对应。以后分次执行、当前资源或修订后的余量不混入此原始投影。
- `parseItemizeCommand(raw)` 校验八个且仅八个字段：protocol 固定为 delivery-itemize-v1、caseID、quoteID、quoteRevision、contractFingerprint、expectedCaseRevision、expectedActorID、operationKey。复用报价的正整数、摘要与 UUID 规则，原键规范为小写。服务端负责从原合同取行、数量及责任。

## 实际验证

先以缺失模块观测到失败，再用最小占位观察到 5 项行为断言失败（预期待建项、已建项及有效命令）。实现后专项 11/11 通过，联合原格式 3 冻结合同及协议测试 40/40 通过。在 Node 24.22.1 运行 `npm run check`，1541/1541、零跳过；ESLint 零错误及 440 条既有警告。原始日志留在忽略目录 `.local/p2c-c01/`。

独立复核没有发现实现缺陷，指出原正例仅用了按小时计价的行。临时移除按次绑定支持，原 11 项仍过；新增员工、供应商、专业机构混合三行后，该测试准确失败。恢复原实现后，乱序的按次／按小时混合套餐可识别为已建项，错一行单位返回需核对。最终专项 12/12，联合报价契约 41/41，完整检查 1542/1542、零跳过。验证用的临时改动已撤回，最终业务实现与初版字节一致。

本批无环境变量、数据库、迁移、运行器或现有入口变更。C02 负责存储、写门禁与隔离集成；C03/C04 才将已确认存量单接入实际列表和负责人的建项命令。DLV01 的数据库和真实 HTTP 验收继续由这些批次承担。
