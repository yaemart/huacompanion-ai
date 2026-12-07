# 订阅集成独立CI作业实施计划

> **For agentic workers:** 使用superpowers:executing-plans内联实施；用户已接受独立CI作业建议，延续同一分支和PR213，不另开依赖PR。

**Goal:** 将完整订阅集成移出接近30分钟上限的迁移构建作业，提供独立PG15与独立时限。

**Architecture:** 新增并行`subscriptions`作业，复制原数据库作业的临时PG15服务、隔离环境、Node安装及锁定依赖步骤，仅移动既有完整`npm run test:subscriptions`命令。runner自身创建随机库并迁移、执行全部原测试、清理数据库，不依赖原作业的构建产物或管理员。

**Tech Stack:** GitHub Actions、PostgreSQL15、Node24.22.1、npm ci；无依赖变更。

**Spec:** [用户已接受的方案与故障证据](../../handoffs/shanghai-p2a-closeout.md#订阅ci作业拆分接续)。

## Global Constraints

- 同一`codex/shanghai-p2a-closeout`／PR213继续，main基线893a980，原工作区干净，已fetch及pull --ff-only。
- 保留原有四作业与全部既有断言，不增加超时、重试、continue-on-error、筛选或跳过；其他数据库步骤顺序保持。
- 新作业不设置needs，使用自己runner的PG15临时服务，不连接本机／托管／生产库；邮件、AI仍关闭。
- 不修改应用、测试runner、产品门禁、迁移、运行时环境变量或业务数据；本批只增加CI作业级配置。

## Review Focus

1. 测试是否仍由完整原命令执行，原作业是否恰好移走该一步。
2. 新服务的端口、角色、库名和环境是否满足现有runner白名单。
3. runner是否自行迁移和准备夹具，避免隐含依赖旧作业产物。
4. 所有原有作业是否仍必跑，失败是否继续使整次CI失败。
5. 增加的检查名称是否需仓库保护规则人工核对，不假定代码已修改远端规则。

## Task 1：移动作业并验证

**Files:** Modify `.github/workflows/ci.yml`、本任务交接和中文小结；Create本计划。

**Interfaces:** 消费既有`npm run test:subscriptions`及其严格CI目标白名单；新增job ID `subscriptions`，名称`Subscription isolated PostgreSQL regression`，无needs、timeout-minutes为30。

- [x] 临时YAML结构检查在旧配置上失败：缺少独立订阅作业；保存在本机临时目录，不新增镜像配置的永久单测。
- [x] 新增独立PG15服务与原有隔离环境、checkout／Node／npm ci，将原订阅步骤移动到新作业。
- [x] 相同结构检查通过：原命令、全部其余步骤、四个原作业和触发／权限／并发设置均保持。
- [x] Node24.22.1运行`npm run check`、YAML／格式／diff检查，一次独立复核；本机不冒充GitHub隔离作业验收。
- [ ] 更新PR213标题／描述、推送，实核最终SHA两套CI的五项作业与订阅步骤终态，确认远端一致及最新main。

本计划随实现提交；最后一项提交之后的五作业CI终态，以PR213精确SHA回执及最终交接消息为准。分支保护读取受连接权限限制，未声称新检查已成为远端必需检查。
