# D4a 放行前证据与隔离恢复实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans；用户已明确按原计划内联实施，不重开执行方式确认。

**Goal:** 证明受控虚构PG15数据库与私有媒体能配套恢复，留下关闭状态下的D1证据与未放行门槛。
**Architecture:** guard adapter复用既有库存／哈希／私有子进程；本轮数据库comment和进程内proof绑定上下文，只有新空目标能恢复；新增runner mode执行真实恢复和新进程读回。
**Tech Stack:** Node24.22.1／PG15／Payload，既有Next16.4.5只跑原检查；已读本地self-hosting指南，不改变应用部署。
**Spec:** docs/superpowers/specs/2026-12-03-crm-d4a-isolated-restore-design.md；绑定已确认2026-11-29-crm-phase-d1-design.md及D1d计划D4 Step1–2。

## Global Constraints

- BASE98b5201a6834246075f16229413bdc869f3bb747含PR186最终4f30688，独立分支codex/crm-d4a-isolated-restore；既有native worktree、锁定依赖复用。
- literal false保持，不部署／真实服务／用户库／资源创建／自动合并；无依赖／实际env／schema变化。
- src／scripts本批增删目标220、硬限400；不压缩语句、不增加检查豁免或lint警告。
- 只用guarded随机库和本轮私有目录；不覆盖源、原演示库、默认上传目录或其他任务目录。
- 旧结构升级／新账户初始化／产品grant/apply/confirm成功及D4最终放行后置，不把服务或模拟成功当产品成功。
- 独立handoff和中文小结，公共索引由明确整合者后补；每项实际验证及最终SHA CI写清。

## Review Focus

- 合法随机URL指向另一任务库、非空目标、同源目标：必须在任何恢复写入前按本轮归属拒绝。
- symlink／文件遗漏／多文件／重算manifest／伪造proof：不能恢复或改变源和目标。
- dump和媒体在不同时间变化：归档库存不一致不能获得有效proof，失败不能返回成功。
- pg_restore中途失败及重入：不能覆盖现有目标／媒体；连接关闭、目标由原创建者finally清理。
- 模块复用、同版本PG客户端及私有argv：不得接R2／默认compose／真实路径，不能把密码写命令或日志。

## Task 1: 受控恢复与证据闭环

**Files:** Create scripts/lib/customer-access-restore.mjs、tests/customer-access-restore.test.ts、tests/integration/customer-access-restore.ts、tests/helpers/customer-access-restored-read.ts、tests/helpers/customer-access-restore-review.ts；Modify scripts/test-crm.mjs（mode与完整CRM注册）、scripts/lib/trial-backup-bundle.mjs（可选受限Buffer输入）；Create docs/crm-d4a-isolated-restore-summary.md、docs/handoffs/crm-d4a-isolated-restore.md、docs/crm-d1-release-evidence.md。

**Interfaces:**

- Input={sourceURL:string,targetURL:string,root:string,runID:string}；sourceURL精确等于guarded DATABASE_URL，两库comment=hua-crm-restore:<runID>；root=resolve(.local/crm-access-restore-<runID>)。
- captureCrmAccessRestore(input):Promise<object>产出冻结manifestHash proof并用模块WeakMap绑定输入；restoreCrmAccess(input,proof):Promise<{inventoryHash:string}>只接受原proof、未变归档和新空目标。归档格式version1包含inventory和dump字节／sha256；文件全私有，媒体UUID.webp沿现有规范。
- 既有canonicalInventory／mediaInventory／privateRead／runPrivate／canonicalHash复用。PG15本机固定bin、CI postgres:15 client容器，私有PG环境和校验后Buffer标准输入；不增加全局env配置。
- customer-access-restore mode先用原runner创建源并迁移；integration创建本轮target、comments、私有root，finally只drop自建target并关闭连接；runner继续只清自建源。完整CRM调用新mode。

- [x] **Step1 RED**：纯测拒绝远端／55442／同库／非本次source／坏root／symlink；集成缺helper或capture失败，真实fixture包括旧轨已确认报价、新轨view-only、旁观客户和私有WebP。Run node --experimental-strip-types --test tests/customer-access-restore.test.ts；Expected缺函数失败，其后真实拒绝断言RED。
- [x] **Step2 GREEN**：实现guard／capture／restore最小适配。集成逐个缺媒体、坏hash、篡改并重算manifest、坏proof、错误归属、非空目标拒绝且全表零写；完整恢复目标库存和源完全一致，新进程读权限／历史／图片及零写，序列大于已有ID。Run node scripts/test-crm.mjs customer-access-restore；Expected退出0，归档仅.local，source不变。
- [x] **Step3 证据与组合验证**：完成P矩阵路径／当前结果／后续门槛，check、完整CRM及modules；不把未本机运行subscriptions写通过，最终精确SHA两套CI订阅／备份步骤由Step4实核。Expected本地全部实际命令退出0，source预算≤400、release仍false；中文小结和独立交接含停止条件／限制。
- [ ] **Step4 交付**：提交推送、早建draft PR；已提交版本task-done运行node scripts/test-crm.mjs customer-access-restore。一次fresh整分支复核，严重／重要单轮TDD修正并整套绿，轻微延期；最终记录提交的精确CI逐项核实，用户决定合并。Expected HEAD=对应远端、main变更评估完、treeclean，保留worktree和其他任务。

本地复核及最终提交的精确CI回执以PR187更新为准；Step4最后一项必须等最终SHA云端实际完成，不为自引用回执再改提交。复核后源增删286，目标220超66用于7重要项保护，硬限400内。
