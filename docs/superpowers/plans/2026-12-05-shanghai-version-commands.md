# P2a任务4A版本草稿维护实施计划

> **For agentic workers:** 用户已选择核对后内联，使用superpowers:executing-plans逐任务TDD；最终一次fresh整批复核、单轮重要修正。

**Goal:** 提供两类版本的草稿维护当前授权、原子审计和可恢复原键回执。

**Architecture:** 严格三字段意图封装沿用旧parseVersionCommand；currentActor及271→281→272锁内维护，独立隐藏事件＋既有audit-events，COMMIT后独立证据。无批准或读取API。

**Tech Stack:** Node24.22.1、TypeScript、Payload3／PG15、现有Next，无新依赖。

**Spec:** [本批设计](../specs/2026-12-05-shanghai-version-commands-design.md)。

## Global Constraints

- 仅create-draft/revise-draft/submit/reject；approve/retire继续503。安全分页读取、经营批准／资格／区间互斥及Task5/P2b后置，不改原纯接口。
- 产品开关保持关闭；不部署、不调用真实业务服务、不操作用户库、不自动合并；成功只用guarded runner创建的随机虚构PG15。
- src/scripts总增删≤400，生成类型单列；Prettier100／行长≤200，不压缩／搬源码／删检查；超预算先收缩完整边界。
- 保留旧能力／版本／报价1/2／原键；SQL手写保证需要注册迁移且关闭schema push；DB套件顺序。
- 新分支／早期草稿PR，独立中文交接及一页小结；无公共索引整合者不抢写；最终fetch并核对精确SHA两套CI。

## Review Focus

1. 框架转换或缺嵌套键静默产生新意图；任务1深完整键／原始数字／只读字段，任务2真实Payload正反例。
2. ACK跳当前范围或跨kind碰同ID泄成本；任务2当前角色／team／主体改挂、native logout与六字段白名单。
3. 已提交但COMMIT错误被吞或读回丢失产生重复版本；任务2真实SQL延迟约束、跨进程恢复、版本/审计/回执指纹。
4. 版本分配／成本场景补全冲突、范围摘要失配在并发中失守；任务2实际PG双连接和历史版本分配。
5. 假review被当经营批准或新事件FK破坏旧回退／报价；任务2批准／退役503、历史兼容及空依赖顺序。

## Task 1: 严格维护意图与已存记录校验

**Files:** Create `src/lib/catalog-version-command.ts`、`tests/catalog-version-command.test.ts`及测试fixture；Modify `src/lib/catalog-version-storage.ts`的显式read模式；Read现有纯库。

**Interfaces:** `parseCatalogIntent(input:unknown)`返回{expectedActorID,teamID,command:VersionCommand}，`VersionReceipt={operationKey,kind,id,revision,state,replayed}`；read模式校验存储不是新建，集合原调用方式不变。

- [x] 写RED：精确封装／字段／PG ID／每写reason／256KiB、所有深可编辑键、身份team绑定、主体对、等价时区／原键稳定、已存多revision/read不放宽创建。
- [x] 跑`node --experimental-strip-types --test tests/catalog-version-command.test.ts`，Expected缺导出／read模式目标失败，再实现GREEN。
- [x] 新纯＋旧catalog-pricing/version-storage/quote兼容及完整check退出0；提交Task1，早期草稿PR，不称事务完成。

## Task 2: 当前授权、原子维护与事件恢复

**Files:** Create `src/server/catalog/pricing.ts`、`src/cms/catalog-pricing/version-events.ts`、`src/migrations/20261205_110000_catalog_version_events.ts`、`tests/integration/catalog-version-commands.ts`及本任务helpers；Modify `src/payload.config.ts`、迁移注册、`scripts/test-crm.mjs`、旧空表回退／HTTP关闭测试，Generate `payload-types.ts`。

**Interfaces:** `catalogVersionCommand(p:Payload,user:CrmActor,input:unknown):Promise<VersionReceipt>`；四动作、当前范围、成本引用与新scope匹配、服务器基础分组跨场景单调version分配（创建人仅历史元数据）、read校验、按设计签名／独立读回。事件只有一price或cost FK，无正文，audit-events保存私有变更。

- [x] 先注册guarded `catalog-version-commands`模式，DB目标RED为新事件表缺失；注册schema／迁移／实际类型后真实写GREEN。
- [x] 授权／四动作／只读字段／version分配及NULL场景／场景改绑冲突／成本范围／主体匹配；跨角色/机构/team、额外身份、撤权及native身份重查；approve/retire503；授权/输入/冲突拒绝全表不变，提交后证据读失败503为结果未知、可能已提交，保留原正文原键。
- [x] 同原键并发、异正文／跨kind／换账号、后续revision历史ACK、跨进程真实丢响应恢复；审计／事件／延迟COMMIT故障原子回滚；密钥变化与坏ACK闭门；实际锁等待两序覆盖角色/team/引用与原生logout。
- [x] 旧PR204版本／PR203原键及quote1/2指纹、空事件down/up、重复migrate、四RESTRICT FK、SQL不可变／非空down；普通LocalAPI/HTTP继续关闭，新mode顺序挂modules独立库。
- [x] 完整check、完整CRM后顺序modules退出0；技术任务提交后运行task-done，整批复核和精确最终CI按下面交付门禁独立核销。

## 整批交付门禁（技术任务完成后）

- [x] 一次fresh整批复核（0严重/5重要/0轻微，五项反例已RED→GREEN）；重要问题单轮RED→GREEN并全套GREEN，轻微延期留档，不派第二次复核。
- [ ] 中文小结／独立交接／总计划任务4指针、提交／推送／fetch一致、草稿PR及最终SHA push/pull_request CI实核。提交前不预填CI成功，最终核销留PR。

## 停止及恢复

出现成本外泄、越权ACK、无证据可售批准、版本重复、丢键、部分审计或未知连接则修正／收缩，不关闭检查或扩大放行。事件非空不down，保留历史原键；真实站恢复另审。本批不是整个Task4、P2a或营业完成，后续批准／退役及资格／区间、授权读取、UI仍按顺序交付。

## CI交付补充

4bfa295两套CRM作业约25分钟取消，完整CRM已过而模块未全结束，不能放行。仅将CI中CRM作业上限25→30，保持命令、隔离和检查不变；运行本地check并核对应用/测试源码与4bfa295一致，最终新SHA两套CI重新完整验收。不重复派复核，不以旧绿/旧取消冒充新提交。
