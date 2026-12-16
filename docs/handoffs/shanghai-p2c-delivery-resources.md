# C05 资源、容量与开工条件

[#252](https://github.com/yaemart/huacompanion-ai/pull/252) 已合入 `e39d1a4275929d576d6b5052a792dd24cb6bc858`，与 PR 源提交 `097453e` 的文件树一致。[main CI #1300](https://github.com/yaemart/huacompanion-ai/actions/runs/49796548347) 七项通过，单独核实了 CRM、全新库 modules 和交付回归。分支 `codex/shanghai-p2c-delivery-resources` 从该基线开始，串行整合公共索引。[一页小结](../shanghai-p2c-delivery-resources-summary.md) · [计划](../superpowers/plans/2026-12-15-shanghai-p2c-delivery.md)

## 实施与交接

- `registerCapacity` 由管理员或资源归属团队主管登记具名资源池、容量时段和依据。人员以 staff ID 唯一、容量为一，机构以 provider ID 唯一。多个能力可要求同一实体，跨团队关联由管理员登记。必需资源来自服务端，不能由预留请求删减。UTC 半开窗口按同时占用峰值核算，计费数量不占用额外席位。
- `reserveResources`、`confirmArrangement`、`releaseResources` 由服务单范围内的主管或管理员操作，`startItem` 限本单当前负责人。在既有四把事务锁后取目录共享锁，按服务单、子项、资源池和时段加锁。按数据库时间复核合同、签名、版本、执行主体、资格、替补、地点和配合条件。已落实的安排保留确认来源、有效期和执行人，开工必须在预约窗口内。
- `readArrangement` 仅返回当前版本、状态、资源安排状态和核款状态。C04 建项行保留初始事实，后续状态从安排历史派生，C06 需沿用此版本与证据。资格失效时只读结果提示暂停和重新安排，显式释放才追加释放记录。已发生的占用留存，未落实的预留不生成历史服务时长。
- `payment-gate.ts` 仅在核实归属的专属虚构库读取测试夹具创建的签名依据，绑定运行标记、单、项、合同版本、行和条款指纹。最新一笔过期、撤销、错绑或不可核验时均不放行。没有新增环境变量。未接 P3 真实资金、生产写入、真实对外派工或 C10 页面。
- 新迁移 `20261216_210000_delivery_resources` 在 C04 后增加六张仅限服务端的表及占用视图。使用已有隔离库门禁，直接更新、删除及清空受保护，历史非空时拒绝降级。应用迁移并重启服务，保持 `HUA_DEMO_SCHEMA_PUSH=false`。操作、安排与签名回执同事务提交，未知结果须保留同一正文和原键，回放重核当前权限。

## 实测记录

- 首轮定点命令报告未知模式，注册后在真实 PG15 观察到缺少资源池表。随后复现资格暂停仍显示进行中、过期预留迟释放产生两条占用、执行人被改动仍显示就绪。修正后复测，资格及替补版本变化阻止沿用旧安排，未落实释放的有效区间为空，签名覆盖安排、执行人、来源和占用窗口。
- 本地使用 Node 24.22.1、无宿主端口的专属 PostgreSQL 15。原始日志保存在本机忽略目录 `.local/p2c-resources/`，未上传。云端结果及提交编号见对应 PR。
- `node scripts/test-crm.mjs delivery-resources` 六组通过。PG 等待与阻塞进程证明两个团队争最后一席、资格暂停及转交与开工各自两种锁序。相邻时段、两席资源池峰值、预留过期后换单、迟释放、审计失败全滚、跨团队不可读、原键回放、同键改文冲突均已验证。
- 真实供应商类型的虚构合同拒绝口头接受、错误来源和有效期不足的证明，书面落实后在开工前取消无占位。已开工释放保留实际经过区间。整单标志、截图、过期、错合同及撤销均不能放行；两种签名放行只在测试库演练。执行人被篡改时读取与开工均拒绝。直接删除和非空降级均拒绝。
- `node scripts/test-crm.mjs delivery` 的存储、列表、建项、资源四个独立库通过，`node scripts/test-crm.mjs quote-snapshot-acceptance` 通过。1,609 个候选源码文件与独立执行环境 SHA-256 一致。
- `npm run check` 通过，1,542 项测试全部成功，零跳过，ESLint 零错误及 440 条既有警告，格式、行宽和类型检查通过。
- 已核实本批专属 PG15 无残留测试库，并按容器 ID 清理本批两个容器。

## #253 首轮 CI 复核

- `99daf15` 的 [push #1301](https://github.com/yaemart/huacompanion-ai/actions/runs/49804776443) 和 [PR #1302](https://github.com/yaemart/huacompanion-ai/actions/runs/49804804950) 均为 6/7。CRM 主回归通过，随后全新库 `test:modules` 的能力表前版重建失败。在专属 PG15 复现了资源需求、安排两张表的能力外键阻止删除 `provider_capabilities`。
- 仅调整 `tests/integration/provider-capabilities.ts` 重建顺序。先正常降级空的资源表，恢复依赖后再升级资源表，沿用全库原有数据指纹比对。保留外键和非空拒绝降级，不使用级联删除。
- 修正后完整 `npm run test:modules` 在独立 PG15 退出码为 0，共 50 条 PASS。再次核实 1,609 个源码文件哈希一致、无残留测试库，已清理复测容器。`npm run check` 再次通过，1,542 项成功，零跳过，ESLint 零错误及 440 条既有警告。
