# P2a2 服务能力基础实施计划

> **For agentic workers:** 使用superpowers:executing-plans内联实施，任务内TDD，整批一次fresh复核及单轮重要修正。用户已授权本批，不另问执行方式。

**Goal:** 建立关闭普通入口的服务能力存储及可接新动作的纯判断，衔接原任务3。

**Architecture:** 复用三服务动作映射、staff/providers/teams、隐藏集合、原CRM隔离runner；先统一可往返的时间与资格契约，再注册增量schema及测试。无普通能力命令、价格事务或员工UI。

**Tech Stack:** Node24.22.1、TypeScript、Payload3、PostgreSQL15、现有Next16.4.5；无新增依赖。

**Spec:** [本批详细设计](../specs/2026-12-04-shanghai-p2a2-capabilities-design.md)。

## Global Constraints

- 开关保持关闭，不部署、不调用真实服务、不操作用户库；仅runner新建随机虚构PG15库。
- 不旁建账号／CRM／订单，不以展示许可或标签取得资格／客户资料。
- src/scripts总增删≤400、源码最长200／Prettier100；生成payload-types单列，不手写或搬源码规避。
- 一阶段一分支，用户合并后从最新main继续，草稿PR、不自动合并；独立交接，公共索引待整合者串行补。
- 只完成原任务3基础，不提前勾选整个任务3–5或营业；CI以最终精确SHA实际回执核销。

## Review Focus

1. 日期规范化越界或精度丢失导致存取不同，任务1／2分别测纯往返和数据库往返。
2. 同人／机构标签或公开许可代替能力、主体或负责人状态，任务1正反例及任务2持久化复核覆盖。
3. 缺替补、跨team或备选过期仍可选，任务1覆盖两层候选但不递归派单。
4. admin／overrideAccess／关系／count绕过隐藏入口，任务2覆盖真实LocalAPI与HTTP关闭路径。
5. 升级或down破坏旧报价／能力历史，任务2核指纹和非空down拒绝，不做真实库恢复。

## Task 1: 日期往返与纯资格契约

Files：Modify `src/lib/catalog-pricing.ts`；Create `src/lib/provider-capabilities.ts`；Test `tests/provider-capabilities.test.ts`、`tests/catalog-pricing.test.ts`。

Interfaces：消费serviceProductMap／catalogLanguages和既有日期规范化；输出设计中的normalizeCapability、CapabilityDefinition、CapabilityCandidate、CapabilityRequest、capabilityUsable及命名导出的catalogInstant。无I/O、不读取当前环境或当前时间。

- [x] 写RED：0000／UTC跨9999拒绝、无损毫秒往返；员工／机构正例；状态／team／owner／scope／窗口／复核与所需替补反例；未知字段／语言重复／verified缺项。
- [x] 运行`node --experimental-strip-types --test tests/provider-capabilities.test.ts tests/catalog-pricing.test.ts`确认目标RED，不把环境错误当反例。
- [x] 实现白名单及首个原因码；不改旧quoteTime，不把当前时间藏在函数内。替补仅一层核确切引用及同team。
- [x] GREEN后运行旧catalog／quote-lines／quote-templates兼容与完整check，记录实际结果。
- [x] 提交纯契约与测试，尽早草稿PR；交接说明尚无真实资格或权限查验。

## Task 2: 隐藏记录、迁移与隔离集成

Files：Create `src/cms/catalog-pricing/capabilities.ts`、`src/migrations/20261204_120000_provider_capabilities.ts`、`tests/integration/provider-capabilities.ts`及需要的HTTP测试helper；Modify `src/payload.config.ts`、`src/migrations/index.ts`、`scripts/test-crm.mjs`、现有`tests/integration/crm-http.ts`的测试挂载；Generate `payload-types.ts`。

Interfaces：集合provider-capabilities字段及FK依设计；capabilityWriteToken为不可序列化Symbol，beforeChange必须持有，beforeDelete始终拒绝；可信fixture写入前复用Task1规范化。后续服务必须先锁内授权再使用令牌，本批不提供该服务。

- [x] 用现有runner的专用随机库先RED：新表不存在／未注册；所有角色、匿名、伪令牌及默认overrideLocalAPI拒绝；正常令牌fixture可存读；无普通HTTP入口。
- [x] 注册集合及增量迁移、同步关系RESTRICT元数据、生成类型；不seed、不改旧记录、报价、展示或开关。
- [x] 新模式先全部空库迁移；测试空表down/up及前版结构模拟升级、重复迁移器无重写、非空down拒绝。对staff/provider组合、坏language/日期/revision/自替补等做真实SQL约束负控，事务失败不残留。
- [x] 测试正常LocalAPI read/count/create/update/delete及不同角色／team／旧关系，真实Next HTTP关闭路径；核旧表指纹、旧报价值、字段投影与当前资格结果。
- [x] 运行guarded provider-capabilities、check、完整CRM、modules；新增集成随既有modules进入CI，不增加真实服务或漏掉迁移检查。失败先诊断，不改上限或删检查。
- [x] 一次fresh整批复核，两重要单轮RED→GREEN、三组轻微延期；修正后完整check1402／CRM及顺序modules通过，中文小结／交接、最终fetch完成，草稿PR202已建。
- [ ] 最终提交推送与两套CI逐项核实：提交时尚无该SHA的终态回执，只在[PR202](https://github.com/yaemart/huacompanion-ai/pull/202)回填精确SHA／链接／作业及步骤结果，不为打勾再产生新SHA。Git勾选不代CI证据，不自动合并。

## 兼容、恢复及收尾

修改前阅读安装版Next guide；schema变更后重启任何本任务进程，本轮不复用常驻开发Web。原API/URL、provider公开审核、客户授权和旧lineFormat1/2保持原行为。业务源码将逼近预算时以安全边界拆后续批，不压缩或迁移实现来绕400。

非空能力数据禁止down／删除；关闭普通入口仍保留历史。空表回退仅在本轮自建库测；现有备份、上传、真实库、云资源均不操作。升级测试是虚构模拟，不冒充历史R1或实际营业恢复。

原任务3的授权命令／事务／原键、价格成本版本持久化与任务4／5继续待实施；B01–B08、人员／价格／退款／材料及后续受限站、真实接入仍另审。最终交接给出实际SHA／PR／测试／CI、schema变化与延期，不引用旧CI作为当前结果。
