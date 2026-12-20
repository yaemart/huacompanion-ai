# P3a F04 财务岗位与原生会话交接

2026-12-20 · `codex/shanghai-p3a-f04-identity` · [一页小结](../shanghai-p3a-f04-identity-summary.md) · [P3a Task 4](../superpowers/plans/2026-12-18-shanghai-p3a-funds.md) · [P3 设计](../superpowers/specs/2026-12-18-shanghai-p3-finance-design.md)

[#271](https://github.com/yaemart/huacompanion-ai/pull/271) 合入 `7ec67c3`，[main CI #1387](https://github.com/yaemart/huacompanion-ai/actions/runs/50554866803) 八项成功。合并提交 `7ec67c3306252e48d0320f085ff2a1e5e8a5bc7d` 与 #271 最终提交的文件树一致。确认 main push 全绿后从该点独立开分支。本分支在 #271 后串行更新计划与公共索引。实际提交、PR 及其两轮 CI 见 GitHub。本批未部署。

## 身份与权限

- [员工角色](../../src/cms/collections.ts)主角色与兼任角色均增加 finance，生成类型已同步。[权限](../../src/cms/access.ts)单独判定财务身份，原 isOperator 及后台登录白名单不扩展。管理员没有隐含财务身份。[员工变更保护](../../src/cms/staff-guards.ts)阻止给自己新增财务岗位，角色或在职状态变更沿用会话清空。
- [原生会话](../../src/server/crm/access.ts)由 Payload 认证，私有 WeakMap 绑定原对象、应用的原生认证函数及配置、请求头副本、员工 ID 与会话 ID。事务内使用原会话和当前请求重新认证，校验会话存在且未过期。currentNativeActor 保留运营岗位限制。旧的内部 currentActor 调用约定保留。
- [财务身份](../../src/server/finance/identity.ts)的 authenticateFinance 只接受明确的在职财务岗位。currentFinanceActor 必须在财务事务内重新认证并核实人员绑定。financePersonID 用于内部核对自然人，员工文档及回执不附带 personID 或名册引用。测试通过 Payload 原生请求处理器登录和退出，未新增对外路由。
- [迁移](../../src/migrations/20261220_100000_finance_identity.ts) 扩展两个 PostgreSQL 枚举，新增 finance_staff_bindings。一个账号只绑定一次，同一人员可对应多个账号。绑定人和被绑定账号不能相同。引用限制删除，沿用 F03 追加保护，[私有集合](../../src/cms/finance/collections.ts)禁止常规 CMS 访问。只使用隔离预置名册。正式绑定授权、跨账号自授防护及回执由 F05 接入。
- 无新环境变量、开关、内容或媒体。禁止 schema push，应用迁移前备份并验证恢复，更新集合后重启开发进程。降级先锁表，任一财务角色或绑定存在即拒绝。全部为空时恢复前版枚举顺序与默认角色。不得为降级删除人员记录。

## 验证

使用 Node 24.22.1 和同仓库专用 PG15，沿用 [F03 的本机隔离方式](shanghai-p3a-f03-storage.md)。在忽略目录内使用本批源码副本及对应测试实例目录，未修改现有认证、端口或真实数据。原始报告仅留本机。

- 首次 `node scripts/test-crm.mjs finance-identity` 命中 FIN01 枚举断言，实际为空，预期主辅两项。原生 Cookie 测试补齐同源请求头，未降低 CSRF 限制。另一次仅将数据库会话设为过期，原实现未拒绝仍有效的 JWT。补充到期校验后，初次认证及锁内重验均拒绝。
- [FIN01](../../tests/integration/finance-identity.ts) 定点及 `node scripts/test-crm.mjs finance` 通过。含原生登录 200、CRM 拒绝 403、旧会话 401、伪造及换号、主辅岗位、无绑定、私有读写拒绝、双账号归并、两种锁等待顺序。旧 FIN10 继续通过。空库、已填充前版升级、重复迁移、非空降级拒绝和备份恢复通过，随机库遗留为零。
- 既有 PG15 专项按 `node scripts/test-crm.mjs <模式>` 运行，覆盖 staff-session-race、session、customer-access-core、quote-snapshot-core、delivery-storage、overview。
- `npm run check` 通过，格式、行宽、类型及 1,583/1,583 单测通过，ESLint 零错误、439 条既有警告。

## 独立评审复核

首轮评审发现，原来按当前有效权限判断岗位增量，会漏掉停用账号时写入的财务岗位。在有第二名在职管理员的隔离库里，原实现确实允许管理员同时自停用和新增财务兼任。改为直接比较主辅岗位。保持在职或同时停用、主岗或兼任四种组合均拒绝，逐次核对全表指纹无变化。此处按同一账号防护，多账号按人员核对仍归 F05。

## 兼容性回归

`033d5cf` 的 [push #1390](https://github.com/yaemart/huacompanion-ai/actions/runs/50558290772) 与 [PR #1391](https://github.com/yaemart/huacompanion-ai/actions/runs/50558295098) 均在全新库 modules 失败。原有目录读取故障测试用代理包装 Payload 对象，整对象检查误报 401，导致本应返回 503 的损坏分页未受测。本机用原 modules 复现。改为绑定 Payload 每实例的原生认证函数与配置，保留原员工、会话 ID 和当前有效期校验。新增对照验证透传代理可通过，替换认证函数的代理在 CRM 与财务两侧均被拒绝。原目录测试及其 503 断言不变。修复后复跑 `npm run check`、财务定点和聚合、上述六个 PG15 专项及完整 `node scripts/test-crm.mjs modules`，全部通过。

## 交接顺序

本批没有实际岗位任命、真实资金操作、生产部署或营业放行。岗位与名册可识别人员，尚无核实授权。F03 已记录的极端清理异常仍待处理。用户决定合并，核对该次 main push CI 全过后再开 F05 授权、锁序与提交回执。F05 后、F06 前按总计划复核企业及混合责任订单。
