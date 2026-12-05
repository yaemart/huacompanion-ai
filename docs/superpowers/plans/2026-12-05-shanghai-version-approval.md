# 上海服务目录版本批准实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在现有目录版本命令中实现经双人复核的价格／成本批准门禁。

**Architecture:** 复用现有事务、权限、版本状态、审计与原键回执；批准人在当前团队范围内且不得为版本创建人。
批准前锁内复核版本、能力和有效区间；缺少依据时原子拒绝。

**Tech Stack:** Node 24.22.1、TypeScript、Payload、PostgreSQL 15；不新增依赖。

**Spec:** [批准设计](../specs/2026-12-05-shanghai-version-approval-design.md)

## Global Constraints

- 从最新 `origin/main` 的 `482cad4f4d30db528e06f9c39b21bbce855fac53` 起步；实现前再次 fetch 并核对。
- `.nvmrc` 指定 Node 24.22.1；依赖用 `npm ci`，不得用 npm 安装 Node。
- CRM 集成只连 `crm_owner`、`127.0.0.1:55443` 和本机 `.local/crm/pgdata`；仅操作 runner 创建的随机虚构库。
- 锁序沿用 `726271 → 726281 → 726272`；普通 HTTP/API、UI、公开价格、运营选价和 P2b 保持关闭。
- 不部署、不调用真实供应商／邮件／支付，不操作用户库，不自动合并；源码行不超过200字符。
- 新增业务源码与脚本总增删不超过400行；迁移和测试单独记录，不以搬文件、压缩代码或改检查绕过限制。

## Review Focus

1. 创建人或管理员自批、旧账号/角色在等待锁期间失效：真实双连接与身份反例。
2. 缺失或过期的能力依据被当成可批准：资格字段、主体状态和服务区间反例。
3. 有效区间冲突泄露其他团队信息：同 team 冲突、跨 team 隔离及相邻边界。
4. 价格与成本场景混淆：相同价格键、不同成本 `scenarioKey` 与私有字段负控。
5. 事务提交或回执读回不确定：全表回滚、同键恢复、异内容409和零部分写入。

## Preflight

- [x] 从当前最新主线安装锁定依赖：先核对工作区、锁文件及 Node 24.22.1，再运行 `npm ci`。
- [x] 配置并核验独立 PG15 runner；确认 `data_directory` 实际指向本机 `.local/crm/pgdata`，
      不接触已运行的5432集群。
- [x] 阅读安装后 `node_modules/next/dist/docs/` 中与服务端运行/数据库访问相关的当前指南；本批不新增Next路由。

## Task 1: 命令服务批准门禁

**Files:** Modify `src/server/catalog/pricing.ts`；Test `tests/helpers/version-command-review.ts`、
`tests/integration/catalog-version-commands.ts`。

**Interfaces:**

- 保持 `catalogVersionCommand(p: Payload, user: CrmActor, input: unknown): Promise<VersionReceipt>` 不变；
  `approve` 使用既有命令 `reason` 保存批准理由和非敏感依据编号/链接，版本记录继续写既有
  `reviewedBy`、`reviewedAt`、`reviewReason`。
- 批准人使用锁内读取的原生员工身份；仅当前有权本团队主管或明确指定 team 的管理员可批准，且 `actor.id !== before.owner`。
- 生效价格区间按 `team/productKey/actionCode/currency/unit` 检查；成本再按 `scenarioKey` 检查。只查询授权 team，不返回冲突对象详情。
- 价格批准要求至少存在一项匹配当前 team、product、action 的合格能力，其有效期与价格版本期有交集；
  成本如绑定 capability，则须匹配相同 team、product、action、subject，且有效期与成本版本期有交集。
  能力主体状态、核实状态、暂停状态及复核日期按设计校验。
- 本批不开放运营选价；未来选价时必须重新核对具体服务日期是否完全处于能力有效期内。缺少适用能力或资格依据不完整时拒绝批准。

- [x] **Step 1: 写测试并确认 RED。** 在 `versionCommandReview` 增加主管批准他人成功、自批/管理员自批/跨团队拒绝、
      缺依据/暂停/到期/动作不匹配拒绝、冲突/相邻边界及审批人/时间/理由/回执断言；所有拒绝核对全表指纹不变。
      执行 `node scripts/test-crm.mjs catalog-version-commands`，确认旧 `approve` 返回503导致目标断言失败。
- [x] **Step 2: 实现最小事务门禁。** 在同一锁事务中重读当前身份、版本、主体与能力，核对依据、状态及区间；
      批准、审计和签名回执同事务写入并独立读回。新增迁移允许事件动作 `approve`，其 down 在存在批准回执时拒绝；拒绝继续走既有原子回滚路径。
- [x] **Step 3: 验证 GREEN。** 先跑 `node scripts/test-crm.mjs catalog-version-commands`，再运行 `npm run check`、
      `node scripts/test-crm.mjs` 和 `node scripts/test-crm.mjs modules`（按仓库要求顺序）。覆盖撤权/停职与并发退役、
      事务失败、未知结果原键恢复、价格/成本隔离和历史快照不变。
- [x] **Step 4: 审核差异与记录。** 核对业务源码行数、迁移需求、diff 和门禁仍关闭；更新本任务独立交接及一页中文小结。
      若现有字段不能承载约定依据，停止并更新设计，不临时扩schema。

## Completion Gate

- [x] Node24.22.1下完整检查与相关真实随机PG15集成均实际通过；记录原始失败与修正，不把远端CI代称本地验证。
- [x] 一次整批独立只读复核；未发现可操作的严重或重要缺陷。复核未代跑测试。
- [x] 推送任务分支并创建面向main的草稿PR #209；push run `47532741306` 与 pull_request run `47532781316` 对完整SHA `465a99af7a08fd51be47cec233fdb0024fc559ff` 最终均成功（PR集成job首轮到30分钟上限被取消，单job重跑后通过）。本次状态文档提交后的新SHA须再次核验CI。
- [ ] 用户审阅并决定是否合并；不自动合并、部署或启用功能。
