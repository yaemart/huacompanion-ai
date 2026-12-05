# P2a任务4C退役实施计划

> **For agentic workers:** 用户已指定内联并授权明确本批；使用superpowers:executing-plans逐任务执行，一次fresh整批复核，不派实施子agent。

**Goal:** 完成内部显式退役、原子审计/回执和真实原键恢复，保留已有报价历史。

**Architecture:** 复用catalogVersionCommand，retire强制currentNativeActor；原锁序/输入/HMAC/独立读回不变，扩SQL动作CHECK。

**Tech Stack:** Node24.22.1、Payload3、PG15，既有Next16，无新依赖。

**Spec:** [退役设计](../specs/2026-12-05-shanghai-version-retire-design.md)。

## Global Constraints

- 仅retire，不批准价格、不改旧报价、HTTP/UI、产品开关或经营待定项。
- 不部署、不调用真实服务、不操作用户库、不自动合并；DB只用专用runner随机虚构库。
- src/scripts总增删≤400，Prettier100/最长200，不压缩、搬源或放宽检查；迁移增量，禁止破坏性down。
- 新分支来自最新main，尽早草稿PR；独立交接/中文小结，公共索引不抢写，最终精确SHA两套CI。
- 所有DB套件顺序运行；最终CRM后modules。原动作/HMAC/六字段回执兼容，原记录不删。

## Review Focus

1. 退役错误依赖售价/当前资格，导致已暂停或先退售价的成本无法停止；真实PG价格先停/暂停夹具。
2. 新退役泄漏跨队引用、接受员工副本/旧会话或改账号恢复；原生JWT/双连接锁/全表指纹。
3. 回放以当前状态重写原结果，或retired新意图重复审计；重启进程丢响应/同键及异键并发。
4. 退役重写原审核字段、原定义或已发报价，或SQL down丢回执；保存前后独立字段/旧报价摘要及真实down负控。
5. 事件动作CHECK和回执state扩展不一致，旧动作受影响或独立读回失败假成功；SQL失败/真实提交与新旧专项。

## Task 1: 内部退役、增量约束与真实恢复

**Files:** Modify src/server/catalog/pricing.ts、src/migrations/index.ts、scripts/test-crm.mjs、tests/integration/catalog-version-commands.ts；Create src/migrations/20261205_140000_catalog_version_retirement.ts、tests/integration/catalog-version-retire.ts及tests/helpers/version-retire-*；旧version-read fixtures/command queue复用。

**Interfaces:** catalogVersionCommand(p,user,input)的retire返回既有VersionReceipt，state='retired'；不新增输入字段，原生对象仅新动作强制。新增runner模式catalog-version-retire接入modules。新migration up扩动作CHECK、down有退役事件拒绝。

- [x] 注册runner模式/真实原生fixture，旧服务retire仍503的目标RED；迁移先写SQL负控，未扩CHECK必须拒绝retire事件。
- [x] 最小实现原锁内身份/范围/expectedRevision、effective→retired及原审核冻结；skip仅新增资格/非退役售价检查。旧approve继续503，六字段retire回放及审计/事件原子性。
- [x] native PG两类退役与私有scope/角色/当前creator、复本/JSON401、暂停/过期及price先停cost、各状态/原因/坏回执拒绝，完整全表零写负控。
- [x] 真PG双连接：同键一笔/异键一409，撤权/team/logout两序；独立进程真实提交丢响应原键回放；事件/审计/延迟COMMIT整体回滚，独立读回丢失和损坏503。
- [x] 迁移空库/旧虚构事件up及重复runner、down拒绝/触发器不可删/approve SQL拒绝；old commands/read及quote1/2/HTTP501兼容。
- [x] 完整check、CRM后modules退出0，提交；task-done复跑新mode退出0后记完成。

## 最终门禁与恢复

- [x] 一次fresh整批复核，重要单轮TDD修正且全套GREEN，无第二次复核。
- [ ] 中文小结/独立交接/总任务4指针、推送/fetch一致、草稿PR、最终SHA两套CI实核；CI回执在PR核销，不预填未来成功。
- [x] 本机原始日志哈希归档后仅删除本任务SDD，保留其他任务/worktree。

发现范围泄露、原键被替换、历史被改、迁移试图删记录立即修正，不扩业务权限。停止新内部调用可恢复应用行为；有退役回执拒绝down，生产/托管始终关闭。
