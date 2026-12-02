# 独立演练桶兼容实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 隔离副本可以选择唯一演练桶，且无法因配置错配写入原备份桶。
**Architecture:** backupConfig共用默认／演练目标校验；现有store继续使用校验后的bucket，不增加公开触发入口。SDK夹具核对所有实际请求路径，PG15集成验证配套恢复不变。
**Tech Stack:** Node24.22.1、现有AWS S3 SDK、node:test、PG15、Next现有版本。
**Spec:** [设计](../specs/2026-12-03-trial-drill-bucket-design.md)。用户已授权继续实施，沿用会话内执行及一次最终独立复核。

## Global Constraints

- 原站44ad78d、数据库、媒体盘及原桶不操作；不新增依赖或schema。
- 每日调度关闭，不创建Cron；本批源码合并前不创建临时收费资源。
- 默认只接受原桶；演练ID为16位小写十六进制，桶名为huacompanion-trial-drill-加ID，调度必须显式false。
- 24小时／10 USD授权保留；密钥、备份、截图及原始日志不进Git。

## Review Focus

- 默认模式误接受演练桶：配置测试拒绝未带ID的演练桶，原行为保持。
- 演练标识空、类型异常或拼接路径：配置测试只接受严格16位小写十六进制。
- 演练模式误写原桶或另一场演练桶：执行器／检查器对错配均拒绝。
- 检查器绕过调度或秘密隔离：同一目标规则，显式false，保留禁止Web秘密测试。
- SDK正确正文却把latest写回原桶：真实本机签名请求验证PUT／GET／HEAD路径及只读接口。

### Task 1: 严格选择演练桶并验证完整路径

**Files:**

- Modify: scripts/lib/trial-backup-config.mjs、tests/integration/trial-backup.mjs、deploy/render/backup.md。
- Create: tests/trial-backup-drill.test.ts、docs/trial-drill-bucket-summary.md。
- Update: docs/handoff.md、docs/progress.md。

**Interfaces:**

- Consumes: backupConfig(env, check=false)、backupStore(config, readOnly=false)，保持返回接口。
- Produces: 经严格校验的bucket供原store所有操作共同使用；不增加客户端配置或路由。

- [x] **Step 1: 配置测试先行**：覆盖默认、有效演练ID、错误ID／桶、调度非false及检查器秘密；运行新测试，预期有效演练选择和演练保护反例失败。
- [x] **Step 2: 最小实现**：backupConfig对显式ID推导唯一允许桶，演练模式强制显式false；运行新测试预期全部通过。
- [x] **Step 3: 签名路径与集成**：本机HTTP夹具断言PUT／GET／HEAD均访问演练桶、包含签名、只读store不提供写方法；PG15集成改用演练配置并拒绝任何原桶请求。
- [x] **Step 4: 验证**：npm run test:trial:backup、npm run test:trial:backup:integration、npm run check均退出0；相关原始日志仅本机忽略归档。Docker镜像由已有CI专项实核，不冒称本机已运行Docker。
- [ ] **Step 5: 交接提交**：记录实际结果、设计和环境键，提交并推送codex/trial-drill-bucket，建立面向main草稿PR；核对HEAD与远端一致。
- [ ] **Step 6: 一次独立复核**：按影响分级；重要问题单轮RED→GREEN修正，轻微项明确延期；最终SHA的CI以实际结果为准。用户合并后再创建临时隔离副本。
