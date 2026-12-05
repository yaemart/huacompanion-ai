# P2a任务4B维护读取实施计划

> **For agentic workers:** 用户指定内联；使用superpowers:executing-plans逐任务执行，最终一次fresh整批复核和单轮重要修正。

**Goal:** 提供当前授权下独立分页的price/cost维护DTO，为后续员工维护准备只读边界。

**Architecture:** 严格标量查询和规范DTO；currentNativeActor薄包装currentActor/强制原生身份、271→281→272 shared锁和READ ONLY，数据库where先做team及成本实际引用范围，选白名单并校验分页结果。

**Tech Stack:** Node24.22.1、TypeScript、Payload3／PG15，既有Next，无新依赖。

**Spec:** [本批设计](../specs/2026-12-05-shanghai-version-read-design.md)。

## Global Constraints

- 仅管理员/本team主管的内部维护读取；批准/退役、运营选项、资格/区间、UI/HTTP及P2b不实施。
- 产品开关保持关闭，不部署、不调用真实业务服务、不操作用户库、不自动合并。
- src/scripts总增删≤400，Prettier100/行长≤200，无压缩、搬源或检查豁免；不改原写/回执/报价协议。
- 隔离runner实际注册新模式，数据库套件严格顺序，随机虚构PG15且push关闭；无schema/env/依赖变化。
- 独立交接/小结，不抢公共索引；新分支/早期草稿PR，最终fetch和精确SHA两套CI。

## Review Focus

1. 根字段/definition混入另一kind或深层非规范值；Task1纯反例和Task2真实PG坏行/不populate测试。
2. cost引用已迁出但count或页面泄露，或者遗留无类型数字被当provider；Task2 SQL范围、101行和旧稿。
3. 等锁期间logout/角色/team已变化，或账号身份拼接后继续读；Task2真实PG锁等待两序及原生对象。
4. 适配器limit截断、错元数据、非稳定id被包装成成功页；Task2真实依赖降限/截断和错误故障。
5. 只读服务意外产生审计/认证写入，或并发版本写使数量和正文分裂；Task2 READ ONLY25006、全表指纹和读写双连接屏障。

## Task 1: 严格查询及维护DTO

**Files:** Create src/lib/catalog-version-read.ts、tests/catalog-version-read.test.ts；Read既有catalog-pricing/version-storage及fixture。

**Interfaces:** parseVersionRead(input:unknown)返回{expectedActorID,teamID,kind,page,limit}；projectCatalogVersion(kind:VersionKind,row:Record<string,unknown>)返回设计所列字段的规范深复制DTO，服务只消费此接口。

- [x] 写严格标量、非法角色绑定值、未知键/非普通对象、分页默认/边界反例；DTO价格不带成本、旧完整/不完整成本、规范投影错误、历史创建人和嵌套复制反例。
- [x] node --experimental-strip-types --test tests/catalog-version-read.test.ts先缺模块RED，最小实现后GREEN。
- [x] 新旧纯兼容及完整npm run check退出0后提交；task-done用同纯专项，早期草稿PR。

## Task 2: 当前授权、SQL范围与真实只读分页

**Files:** Create src/server/catalog/pricing-read.ts、tests/integration/catalog-version-read.ts及本批helpers；Modify scripts/test-crm.mjs；更新总P2a任务4指针及独立docs。

**Interfaces:** catalogVersionRead(p:Payload,user:CrmActor,input:unknown):Promise<{docs:ReturnType<typeof projectCatalogVersion>[],totalDocs:number,page:number,hasNextPage:boolean}>；kind独立，最大50，稳id升序，无查询或发布原键。

- [x] 先注册guarded catalog-version-read模式并写真实读取断言，预期缺服务RED；后实现READ COMMITTED/READ ONLY/三shared锁、当前身份与manager权限、显式team。
- [x] native PG101/51独立页/空页/超尾页、当前角色/多身份/失权/创建人不授权、成本实际FK过滤与总数、遗留旧稿、白名单和不populate；全表指纹不变。
- [x] 真锁等待角色/team/引用与logout两序、双读并行及写入排队不撕裂；真实SQL意外写25006、依赖分页截断/错页/乱序/坏投影/错误均503，无敏感文案。
- [x] 旧命令catalog-version-commands实际回归；完整check、完整CRM后顺序modules退出0。技术提交后task-done复跑新隔离mode。

## 最终交付门禁

- [x] 一次fresh整批复核，重要反例单轮RED→GREEN并全套GREEN，轻微延期；不派第二次复核。
- [x] 中文小结/独立交接/总计划指针，早期草稿PR206。
- [ ] 最终提交推送/fetch一致、精确SHA push/pull_request CI实核：以PR206最终实际回执核销，Git记录不预填未来成功。
- [ ] 原始日志/技能记录仅本机忽略归档，核哈希后只清本任务工作区，保留兄弟任务和worktree。

## 停止与恢复

发现越范围字段/计数、原生失权仍读、selected坏正文半页或未知连接时修正，不扩开关/跳检查；不写业务数据，不做数据库回滚。新服务无运行入口，恢复可停止调用新函数；历史与原键不动。整个任务4及营业仍需后续资格/批准/读取选项和UI。
