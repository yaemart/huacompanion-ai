# D4b 旧结构恢复与迁移实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans；用户已确认按原计划内联执行，本批是已确认D4 Step3的关闭状态顺序子批。

**Goal:** 在旧迁移前缀构造的虚构快照上证明配套恢复与全迁移不破坏旧业务、授权、ID和确认历史。
**Architecture:** 新guarded mode复用D4a恢复helper；源执行A1前迁移，目标恢复后由正式Payload迁移API补齐，两个事务故障点和新进程读回验证。
**Tech Stack:** Node24.22.1／PG15／Payload3.92.0／现有Next16.4.5；已读安装包self-hosting指南，无应用部署变化。
**Spec:** docs/superpowers/specs/2026-12-03-crm-d4b-legacy-upgrade-design.md，承接2026-11-29-crm-phase-d1-design.md与D1d计划D4 Step3。

## Global Constraints

- BASE b7a381cf92880a18a60e7551151e4478eeab29ce，含PR187最终a0ba059；新分支codex/crm-d4b-legacy-upgrade，原生worktree、锁定依赖复用。
- release literal false，不部署／真实服务／用户库／资源创建／自动合并；无业务src／依赖／部署env／schema变更。
- 源必须父runner新建且空，不能全迁移后down；仅目标执行升级，源与归档保持原状。src／scripts目标180、硬限400，无压缩豁免。
- 独立交接和PR，公共索引由明确整合者后补；产品转换／初始化／成功HTTP、物理重启／媒体HTTP后置。

## Review Focus

- 有合法随机URL但不属父runner或源已预填：Payload／迁移／fixture之前零写拒绝。
- 迁移边界丢失／重复／顺序错误：不能构建含A1的新结构或静默空快照。
- 目标迁移中途失败：旧数据／ID／媒体与记录一致，单迁移回滚，不误报全套成功或隐式授权。
- 恢复后源／目标混淆、历史指纹只比新增列：必须确认实际目标身份，旧原列全覆盖且源仍旧结构。
- 新进程读回或重复全迁移发生写入／自动native：原键历史、旁观者、旧轨及新私表空态必须保持。

## Task 1: 旧结构快照至新进程兼容证据

**Files:** Modify scripts/lib/customer-access-restore.mjs（共享只读父入口guard与前缀选择）、scripts/test-crm.mjs（mode／登记／跳过默认全迁移）、tests/integration/customer-access-restore.ts（复用guard）；Create tests/customer-access-upgrade.test.ts、tests/integration/customer-access-upgrade.ts、tests/helpers/customer-access-upgrade-child.ts、必要旧SQL夹具helper、docs/crm-d4b-legacy-upgrade-summary.md、docs/handoffs/crm-d4b-legacy-upgrade.md；Update docs/crm-d1-release-evidence.md的本批证据与后续门槛。

**Interfaces:**

- assertRestoreRunner({emptySource?:boolean,target?:boolean}?):Promise<Readonly<{sourceURL:string,runID:string}>>；在Payload前验证当前DATABASE_URL、HUA_CRM_ISOLATED／HUA_CRM_RESTORE_RUN_ID、同PG15集群／crm_owner和数据库comment，冻结返回。D4a与D4b共用，不改capture／restore参数和proof。
- preAccessMigrations<T extends {name:string}>(all:T[]):T[]；只返回唯一A1之前的已登记有序迁移，缺／重复／错序必须抛；不更改输入。正式migrate({migrations:prefix/all})负责事务与记录。
- customer-access-upgrade mode父runner盖章后跳过默认全迁移；integration只在空源构造前缀及夹具，配套恢复目标，child modes fail-a1／fail-notifications／migrate／read；child再次核验父归属和目标名，在固定私有upgrade.json读取虚构ID／指纹，不传口令。

- [x] **Step1 RED**：纯测缺导出、缺／重复边界、错序、外来入口拒绝；新mode未知先失败。旧结构真实集成先断言四新表／通知列不存在，先完整迁移的runner必须失败。Run node --experimental-strip-types --test tests/customer-access-upgrade.test.ts；node scripts/test-crm.mjs customer-access-upgrade。Expected缺入口／错误旧结构真实失败，记录原因。
- [x] **Step2 GREEN**：实现共享guard和prefix选择，runner只为新mode延后迁移。真实旧SQL夹具含两账户、旧授权、报价ID／确认事件、通知与私图；D4a配套恢复后逐表及媒体一致。Expected新表不存在且源／目标为真正前缀结构，错误／缺父标记与预填源拒绝零写。
- [x] **Step3 迁移与失败**：子进程真实A1 up后SQL错误→回滚，110000 up后SQL错误→该迁移回滚且A1可保留；完整正式migrate后旧表原列指纹不变、新私表空、通知新列NULL，重复migrate全表无写。新Payload进程旧轨历史原键重复返回duplicate、旁观者无业务、私图模型/hash，读后零写。Expected专项退出0，原源／归档仍旧，所有临时目标仅由创建者清理。
- [ ] **Step4 组合交付**：check、完整CRM、modules、中文独立交接与小结；提交后task-done运行node scripts/test-crm.mjs customer-access-upgrade。一次fresh整分支复核、重要项单轮RED→GREEN及全套绿；推送草稿PR、fetch一致性与最终精确SHA两套CI逐项实核，用户合并。Expected实际退出0、无新增warning、源码≤400、开关仍false；最终CI回执在PR闭环，不为自引用再改Git SHA。

唯一复核六重要项已同轮RED→GREEN；补父sourceDB／角色绑定、共用父路径、无递归严格probe、磁盘与登记独立核对／目标默认迁移、旧迁移全列、同库行版本／序列。src/scripts当前71行；复核后check1279、完整CRM/modules及最终SHA CI以独立交接和PR189实际回执闭环，不自引用改SHA。
