# 能力维护命令实施计划

> **For agentic workers:** 用户已指定按计划内联，使用executing-plans，任务内TDD，最终一次fresh复核及单轮重要修正。

**Goal:** 在关闭普通入口的前提下，交付能力维护当前授权、原子事务和原键回执。

**Architecture:** 先解析稳定意图，再复用normalizeCapability、currentActor和271→281→272锁；能力与audit-events及新隐藏回执同事务保存。只新增回执存储，不增加业务路由或另一套权限。

**Tech Stack:** Node24.22.1／TypeScript／Payload3／PG15／现有Next；无新依赖。

**Spec:** [本批设计](../specs/2026-12-04-shanghai-capability-commands-design.md)。

## Global Constraints

- 不部署、不调用真实业务服务、不操作用户库，产品开关保持关闭，无普通HTTP写入口／UI／价格成本持久化。
- 只用既有runner证明归属的新随机虚构PG15库；schema push false，集成按顺序，不运行未知DATABASE_URL的直连脚本。
- Node24.22.1；src/scripts总增删≤400，源码最长200／Prettier100，生成类型单列，不搬源码／删检查／提高上限规避。
- 保留原授权、报价、家政、目录及所有旧行；receipt／审计／能力失败整体回滚，不删未知原键或能力历史。
- 独立新分支／交接、尽早草稿PR；公共索引无整合者不改；最终fetch并核对最终精确SHA两套CI，不自动合并。

## Review Focus

1. 回放跳过当前权限或错账号返回旧回执；任务2测撤权、切team、原生logout、同原正文换身份及跨team404。
2. 一连接事务在锁后读旧身份或自核自身，或271／281逆序；任务2测真实PG双连接屏障、串行可用状态和自核拒绝。
3. 原键遇后续修订被替换成新版本、丢响应重复写或损坏回执漏出正文；任务1测稳定解析，任务2测重启旧revision、HMAC／坏形状及指纹零写入。
4. 失败只回滚能力而遗留审计／回执，通用LocalAPI或SQL能覆写历史；任务2测故障注入、数据库不可变及非空down、普通HTTP继续关闭。
5. 关系对象／服务端字段伪造、同主体假替补、非零毫秒丢失或改绑旧身份；任务1字段负控，任务2测当前关系与时间往返、旧报价及旧表指纹。

## Task 1: 严格命令与稳定意图

**Files:** Create `src/lib/capability-command.ts`、`tests/capability-command.test.ts`；文档并入本任务。

**Interfaces:** 消费既有capabilityFields／normalizeCapability；产出`parseCapabilityCommand(input: unknown): CapabilityCommand`、`CapabilityReceipt`。action=create/revise/verify/reject/pause，operationKey小写UUID，expectedActorID/teamID为PG正整数，expectedRevision创建0其余正安全整数；reason非空≤2000；仅create/revise有draft，非create有id，其他字段不收。draft仅可编辑字段，固定team和draft/paused及空核实字段。32KiB上限，关系只数字／null。

- [x] 写RED：合法五动作、等价时区／键序／UUID大小写相同；非法动作／ID／版本、未知或服务端字段／关系对象、无reason／大正文／稀疏语言均拒绝。
- [x] Run `node --experimental-strip-types --test tests/capability-command.test.ts`；Expected：缺模块／函数的目标RED，再实现接口，全部GREEN。
- [x] Run 新专项＋provider-capabilities／catalog-pricing／catalog／quote-lines／quote-templates兼容，完整`npm run check`；Expected：退出0，无普通挂载。提交纯契约及文档，尽早草稿PR，不提前声明服务或CI完成。

## Task 2: 隐藏回执与锁内原子维护

**Files:** Create `src/cms/catalog-pricing/operations.ts`、`src/migrations/20261204_150000_capability_operations.ts`、`src/server/catalog/capabilities.ts`、`tests/integration/capability-commands.ts`及本任务测试helper；Modify `src/payload.config.ts`、`src/migrations/index.ts`、`scripts/test-crm.mjs`、既有capability HTTP拒绝helper（回执拒绝挂载）；Generate `payload-types.ts`。

**Interfaces:** 产出`providerCapabilityCommand(p: Payload,user: CrmActor,input: unknown): Promise<CapabilityReceipt>`，按设计五动作／不可改绑字段、当前最小staff/provider投影、scope与原回执顺序。新增capability-operations字段／HMAC／不可变SQL／增量迁移均依设计。复用既有Symbol，不修改其他回执或产品开关。新增runner mode `capability-commands`，先独立随机库运行再进入modules，不把fixture带给原模块。

- [x] 先写DB RED：receipt表不存在；角色／范围／默认写拒绝，create→revise→verify→pause及reject，副本当前资料与返回回执白名单断言。Expected：新表缺失的目标失败，不以端口／依赖问题当业务RED。
- [x] 注册隐藏回执／迁移／类型，再实现锁内服务；同一req穿透重认证、引用查找、能力、审计、回执。create1，其余递增；verify自身拒绝、核实人／时间服务端派生，未来有效期不代表资源确认。Expected：真实PG正反例通过。
- [x] 同键并发一次写、异正文409、跨身份原正文403、跨team已知／未知404；编辑后旧键返回原revision且全表不变；另进程读回原键模拟提交后响应丢失。Expected：回执有界，不回传依据／资料。
- [x] 审计／回执末步注入失败全表回滚；原生认证换号／logout、锁内停用／角色／team变更、provider暂停及资格核实竞争；SQL不可变、坏回执503、secret epoch变化409。Expected：无越权、无重复／半笔记录。
- [x] 空表down/up、有PR202旧行模拟升级、重复migrate及旧表／旧quote1/2指纹；真实HTTP capability及receipt关闭；正向偏移非零毫秒读回。Expected：完整兼容，非空down拒绝，只处理本次随机库。
- [x] Run guarded `capability-commands`、完整check、顺序test:crm／test:modules；Expected：退出0；一次fresh整批复核，重要问题单轮RED→GREEN及全套GREEN，轻微延期留档。
- [ ] 中文一页小结／独立交接、最终fetch／推送／草稿PR，精确SHA的push及pull_request CI逐项核实；提交前CI未出结果时只在PR补回执，不在Git预打勾。不开下一批、不合并。

## 最终复核修正

一次fresh整批复核记录四项Important（完整draft、COMMIT持久化证据、写后depth0、TRUNCATE保护）；每项均补真实RED→GREEN，同一轮修正后重跑全套，不再二次复核。Minor：beginTransaction初始化异常尚未转通用503，本批无HTTP调用者，保留另批处理；不扩大本轮范围。

## 恢复与停止

普通入口始终未开放，停止新内部调用保留历史；已有回执不删除、不清键猜失败。新回执非空不得down；空表回退只在runner虚构库验。出现范围旁路／失权回放／回执正文泄露、锁逆序、旧行改变、未知连接或超过400行预算时先修正／拆清边界，不静默扩大范围。新schema不在用户库执行，无真实备份恢复。

总计划任务3尚有其他后续范围；价格成本持久化、员工UI／HTTP受控成功及P2b另批，B项经营决定继续待各自确认。前批轻微项不冒充本轮全部解决。
