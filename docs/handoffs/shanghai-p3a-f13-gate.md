# P3a F13 逐项履约资金核验交接

2026-12-21 · `codex/shanghai-p3a-f13-gate` · [中文小结](../shanghai-p3a-f13-gate-summary.md) · [Task 13](../superpowers/plans/2026-12-18-shanghai-p3a-funds.md) · [阶段位置](../planning/shanghai-first-orders/13-implementation-position.md)

## 基线

[#285](https://github.com/yaemart/huacompanion-ai/pull/285) 合并提交 `c631ca225a9cf82b5192d44ba567714402b66ead` 与 F12 已验证分支的文件一致。[main #1460](https://github.com/yaemart/huacompanion-ai/actions/runs/50692901786) 八项通过后，从该提交开独立分支。由本分支串行维护索引，F14 须待用户决定合并并确认新主线 CI 后启动。

## 变更

- [资金核验](../../src/server/finance/gate.ts)在原交付事务内重建签认版本、行、分期和已核分配，核对原报价指纹与有效改约链。首次签入该行的时间锚定相对期限，其他项目改约不会重启计时。用锁后数据库时间取节点和截止的较早者，既不跨行抵扣，也不重复计算同一期。
- [资源与安排](../../src/server/delivery/resources.ts)区分内部资源确认和正式公布。客户、员工已有入口分别走同一状态计算及公开安排筛选。仅当前可公布的确认或执行中安排返回详情。资金条件失效时停止新增动作，保留已发生的执行量和暂停、争议等处理渠道。
- [执行与恢复](../../src/server/delivery/execution.ts)按当前资格、容量及应付分期复查。已开始的项目恢复时按继续执行核验，未开始的按安排核验。恢复只回待安排。签名资源事件保留私有证明引用和摘要，绑定合同、当前计划、原行、分配事件、核验时间和有效期限。原键只回放历史结果。
- [隔离边界](../../src/server/delivery/payment-gate.ts)保留原交付专项的独立虚构数据。资金模式下不回退旧放行凭据。混装旧夹具、错库或缺表按 503 处理。已签认免预付和零价不要求虚构流水。

## 验收

- 首次运行 `node scripts/test-crm.mjs finance-gate` 失败。已确认资源但未核安排前分期时，客户取到了地点、执行人和时段，预期为空。修复后验证客户及员工两端、跨项多付、安排与开工分期、资金先到、资源先到、免预付、零价、固定截止、争议、恢复及缺表。
- 两连接观察 726271 锁等待。先占款时后续记工被拒，先记工时保留 30 分钟，原键可回放，再次登记被拒。用隔离阻断表模拟退款占额与未知结果。真实退款争锁由 P3b 接入后再验。
- 在隔离库故意拖延记工回执写入至预约时段结束，修复前仍成功。现在使用资金证明的安排、开工、执行及恢复在写入后检查有效期，超时回滚，无新增执行量。
- Node 24.22.1、PostgreSQL 15。定点 `node scripts/test-crm.mjs finance-gate` 退出 0。`npm run check` 退出 0，ESLint 0 错误、439 既有警告，格式、1,714 个文件行宽、类型与 1,583 个单测通过，0 跳过。
- `node scripts/test-crm.mjs delivery` 全部 10 个专项通过，含 HTTP、浏览器和恢复。`node scripts/test-crm.mjs finance` 全部 11 个专项通过，逐项清理后本次所属库余量均为零。

## 范围

无数据库迁移、环境变量、依赖或 CMS 配置变化。未部署，未读写真实资金。下一批 F14 负责分权限查询和每日对账。原始日志仅留本机忽略目录，最终提交和 CI 链接见本批 PR。
