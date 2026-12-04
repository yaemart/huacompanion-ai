# 价格与预计成本版本隐藏存储实施计划

> **For agentic workers:** 用户已指定核对后内联实施；使用superpowers:executing-plans逐任务TDD，最终一次fresh整批复核及单轮重要修正。

**Goal:** 持久化独立的价格／成本版本，验证隐藏边界和增量兼容，为后续授权事务准备。

**Architecture:** 复用validateVersionDraft和nextVersionState；规范JSON保存完整模型，独立表中的查询投影由服务端派生。仅新增隐藏存储，不接业务维护／原键／UI。

**Tech Stack:** Node24.22.1、TypeScript／Payload3／PG15／现有Next，无新依赖。

**Spec:** [本批设计](../specs/2026-12-05-shanghai-version-storage-design.md)。

## Global Constraints

- 产品开关关闭，无新HTTP成功豁免、经营批准或真实价格；不部署、真实业务服务、用户库或自动合并。
- 只用既有guarded runner新建随机虚构PG15；集成顺序运行；不调用未知DATABASE_URL直连脚本。
- src/scripts增删≤400，生成类型单列；Prettier100、行长≤200，不压缩／搬源码／删检查。
- 保留原能力、回执、报价1/2、目录与URL，不把存储结构当角色或接单授权。
- 独立新分支、尽早草稿PR、中文小结／独立交接，公共索引待整合；最终fetch并核对最终SHA的两套CI。

## Review Focus

1. 缺字段被静默清空、派生摘要／scenario被伪造；任务1测完整键和深比较，任务2测真实写后值。
2. 价格关系／历史／计数泄露成本；任务2独立集合／REST及LocalAPI负控和全表指纹。
3. 审核后正文或旧审核记录被退役覆盖；任务1状态断言，任务2真实SQL与Payload双路径拒绝。
4. schema重复升级或旧能力回退FK依赖破坏历史；任务2有PR203行、空表回退、非空拒绝及旧报价指纹。
5. 未知scenario／0／毫秒在存储后失真或同版本并发重复；任务1规范值，任务2PG往返与NULLS NOT DISTINCT并发。

## Task 1: 严格存储映射

**Files:** Create `src/lib/catalog-version-storage.ts`、`tests/catalog-version-storage.test.ts`、测试fixture helper；只读`src/lib/catalog-pricing.ts`。

**Interfaces:** `normalizeVersionRecord(kind: VersionKind,row: Record<string,unknown>,original?: Record<string,unknown>)`返回规范元数据、definition及上述索引投影；新建draft/revision1，修改沿纯状态且revision+1，禁止身份改绑／自审及只读正文篡改。definition必须完整规范输出，未知明确null；返回不含任意输入字段。

- [x] 写纯RED：price/cost合法输出、未知null／明确0、缺字段／伪造派生／跨kind、PG ID上限、状态／revision／审核／终态及非零毫秒。
- [x] 跑`node --experimental-strip-types --test tests/catalog-version-storage.test.ts`，Expected缺导出目标失败；实现纯映射后同命令GREEN。
- [x] 跑新纯测试＋catalog-pricing/provider-capabilities/旧报价兼容，完整check退出0；提交Task1，尽早推送草稿PR，不声称DB已完成。

## Task 2: 隐藏集合、增量迁移与真实兼容

**Files:** Create `src/cms/catalog-pricing/versions.ts`、`src/migrations/20261205_090000_catalog_versions.ts`、`tests/integration/catalog-version-storage.ts`及本批helpers；Modify `src/payload.config.ts`、`src/migrations/index.ts`、`scripts/test-crm.mjs`、既有能力回退测试及HTTP关闭helper；Generate `payload-types.ts`。

**Interfaces:** 两集合用独立表和模块Symbol，beforeValidate调用任务1，所有普通入口拒绝；元数据／JSON／派生字段与FK按设计。新增runner mode `catalog-version-storage`，modules在独立子库运行该模式，原模块fixture不混用；旧能力回退仅调空依赖次序。

- [x] DB RED：运行专用mode，Expected两表不存在断言失败。注册集合／迁移／实际类型，再验真实创建及完整往返。
- [x] PG GREEN：两个集合CRUD/readVersions全角色拒绝、原生HTTP逐请求501；伪造Symbol／字段、SQL身份／状态／历史／TRUNCATE、FK限制、并发唯一与NULL scenario；每个拒绝全表零写入。
- [x] 空表down/up两次、有PR203能力和回执行及旧quote1/2模拟升级、重复migrate、非空down拒绝；旧表指纹及原回执不变。
- [x] 完整check、完整test:crm后顺序test:modules退出0；一次fresh整批复核，重要项单轮TDD与全套GREEN，轻微延期留档。
- [ ] 中文小结／独立交接／总计划指针、最终fetch／推送／草稿PR，核最终精确SHA push及pull_request CI。不为预记CI成功生成新SHA；最终核销留PR。

## 最终复核与单轮修正

一次fresh复核0 Critical／4 Important／2 Minor。四重要项：合法definition-only修改、原始数字字符串、SQL主键历史、空白理由；各自真实RED→GREEN后重跑全套。Minor延期：HTTP正文缺单独price/cost泄露标记；审核历史SQL负控尚未独立隔离合法退役上下文。无二次复核，后续实际结果见交接与最终SHA PR。

## 停止、恢复及后续

保留未知原键及所有历史，不清表、不改旧迁移／报价格式；新表非空down拒绝。仅在runner虚构库验证恢复，不执行真实站恢复。后续总计划任务4再交当前权限、能力／区间／版本分配、业务批准、审计／原键回执与COMMIT读回；任务5接受控员工UI，P2b才接冻结报价，不把本批当可售价格开放。
