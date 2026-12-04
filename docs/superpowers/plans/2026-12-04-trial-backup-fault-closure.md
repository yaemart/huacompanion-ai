# 受控故障收尾路径实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans，按任务内联，末尾一次fresh整体复核。

**Goal:** 收尾请求可重复等待同一结果，真实资源未结束时不宣称关闭；以专用随机虚构环境验收中断路径。

**Architecture:** 新增共享收尾协调器，按阻止新派发／维护、取消、等待当前运行、停业务子进程、关网关、关store、撤信号顺序执行。独立观察超时只报告仍在途；接回现有监督器，新增本机虚构PG15及真实子进程验收，平台实际复位仍沿既有B单另批。

**Tech Stack:** Node24.22.1、既有pg／备份库、node:test、PG15工具与本机HTTP；无新依赖或schema迁移。

**Spec:** [B0–B4操作包第4节](../../deployments/2026-12-04-trial-b0-b4-operation-pack.md#4-配置变化与失败复位卡)、[PR197交接下一门槛](../../handoffs/trial-backup-independent-reader.md#经营与下一门槛)，本会话明确确认实施受控故障收尾路径。

## Global Constraints

- 基线origin/main cf43c2728fc1acc46bd4fc393fdb2c4e4cbcee26，PR197源30a33d3与合并树一致；main CI47272895646实际状态另核。
- 新分支codex/trial-backup-fault-closure，复用现有linked worktree；锁定依赖，开关保持关闭，不部署／调用真实服务／操作用户库。
- 不更改调度／重试slot／state schema、客户权限、收款或产品写入开关；不提供任意PID kill、清锁／改state／平台配置命令。
- 既有Next监督器只针对自己子进程的TERM／超时KILL逻辑保留，本批不扩大；观察超时不触发强杀、退出或资源提前释放。
- 专用runner拒用外部DATABASE_URL／PG服务；独占随机目录、新PG15集群／库、回环端口和虚构凭据；不读.env、不复用55438或任何旧集群。原资料和其他任务保留。
- 只证明本机资源生命周期，不把虚构业务HTTP子进程／故障注入dump当真实Next／用户资料／R1恢复／平台30秒验收；10秒仅待收尾日志提示阈值。
- 原始日志与虚构fixture忽略归档；公共handoff/progress未指定整合者，本PR仅提供独立交接。

## Review Focus

1. 同时／重复stop与SIGTERM：必须冻结新派发并返回同一收尾结果，不抢先成功或重复释放（任务1/2）。
2. 运行仍未完成：观察超时只能报告stopping，不关store／释放当前工作或覆盖持久状态；等待任务不丢失（任务1/2）。
3. 某一步报错：继续能安全进行的收尾，结果failed且错误仅阶段名；客户端关闭失败不能被tick吞掉后误报closed（任务1/2）。
4. 启动／恢复时遇停止或业务进程失败：不能在收尾后重新ready或触发新备份；网关health200不能代替收尾证明（任务2）。
5. runner失败／进程超时：仅停止自身新建进程／集群，验证目录及postmaster身份，保留证据；不能碰提供的用户连接或旧PID（任务2）。

## Task 1: 同一意图的收尾协调与只读观察

**Files:** Create scripts/lib/trial-backup-shutdown.mjs、tests/trial-backup-shutdown.test.ts；Create独立小结／交接记录阶段结果。

**Interfaces:** backupShutdown({quiesce,abort,waitRun,stopNext,closeGateway,closeStore,removeSignals})返回stop()（同一Promise）、snapshot()（复制／冻结的阶段名与失败列表）、observe(timeoutMs)（1–60000ms，只读，不自动stop）。阶段名固定，不输出异常正文；停止结束无错误才closed，否则failed并拒绝固定错误。挂起时stop保持等待，观察返回stopping。

- [x] Step 1: RED：新协调器不存在；并发stop同Promise、waitRun未完成不能执行后续；observe不启动任何动作。
- [x] Step 2: 实现上述协调器，首次调用即执行quiesce；一次资源关闭，失败保留阶段、继续安全后续，任何失败不得closed；观察timer及时清理。
- [x] Step 3: RED→GREEN补失败传播、并发／重复、坏timeout及不可变快照；备份专项及完整check退出0，提交并尽早草稿PR。

## Task 2: 接回监督器并验收本机真实故障路径

**Files:** Modify scripts/trial-backup-runtime.mjs；Create tests/integration/trial-backup-fault.mjs、tests/helpers/trial-backup-fault-process.mjs（真实业务／capture子进程fixture）；按职责另存runner资源辅助文件；Modify .github/workflows/ci.yml仅在既有backup-test镜像增加本runner步骤，保留全部检查。更新docs/trial-backup-fault-closure-summary.md、docs/handoffs/trial-backup-fault-closure.md、docs/deployments/2026-12-04-trial-backup-fault-closure.md。

**Interfaces:** main仍默认原启动配置；选项可指定测试internalPort，生产默认不变。stop委托协调器；新增shutdownStatus／observeShutdown程序接口，无HTTP管理入口。SIGTERM／SIGINT重复加入同一收尾，10秒仍未结束只记去敏pending；终态输出closed或failed，非预期失败退出非零。运行清理失败须传到收尾结果，不因backupTick捕获而误判。

- [x] Step 1: RED：原stop在并发调用时提前返回；编写原生runner捕获中断／上传中断／不合作的挂起传输，以及信号重复测试，先观察旧接口／回执缺失失败。
- [x] Step 2: 接入协调器、信号回执及只读观察；显式防止closing后ready／新派发，保持原键／批次与最后成功指针，不手工改state。
- [x] Step 3: runner新建独占随机PG15最小虚构schema，实际事务／advisory锁、pg_dump或受控capture子进程、真实业务HTTP子进程；上传依赖仅本机／内存故障夹具。中断后核实进程、网关、PG锁／连接、旧成功回执未替换及虚构内容不变；不扩大为客户写入回滚证明。挂起先取得pending证明，再只清理自身fixture，不能把强制测试清理当正常收尾。
- [x] Step 4: 本地runner、完整备份专项、npm run check退出0；CI新步骤复用既有镜像虚构环境，不新增站点。中文操作卡列正常终态／failed／pending及后续F卡交接，B4实际保存／排队／运行配置另签认。最终精确SHA CI回执留PR。

## 交付收尾

各任务提交后task-done验证；最终fetch检查main，一次fresh整体复核，重要问题单轮TDD修正、轻微登记延期；推送并实际核实精确最终SHA的两套CI全部作业及关键步骤。不自动合并，不把本机／CI证据当受限站或生产放行。最终CI回执写PR，避免自述成功再制造新SHA。

## 整体复核后的单轮修正

一次fresh只读复核发现1严重／4重要，均按实际影响接受；2轻微延期，不派第二轮复核。范围扩至既有trial-backup-bundle／cycle／state三个库，修正提前结束子进程等待及吞掉文件清理错误；另补child／fault-owner单测及fixture中断辅助文件，合计19文件。仍不改产品src、开关、schema、依赖或公共索引。
子进程取消须等待真实close；启动状态写入纳入waitRun，返回后核closing再装定时器；文件清理仅ENOENT可幂等忽略，其余固定错误传至waitRun并退出1。runner持有本次postmaster句柄并绑定PID／启动时间／目录／systemID，捕获SIGINT/SIGTERM进入归属验证收尾；runtime父IPC断开亦收尾。
回归从6扩至12场景，加入startup-write、capture-delayed、capture-cleanup-failure、parent-disconnect、lock-cleanup-failure、bundle-cleanup-failure，两项归属拒绝及外层SIGINT真实收尾。原生夹具分别等实际exit及输出流结束，避免主动断IPC后的close计数卡住；生产runPrivate仍等待实际close。修正前失败和一次旧fixture核验后人工收尾如实留本机，不当通过证据。
轻微延期：永久pending上重复observe会保留then回调；全新检出需先有私有.local，当前操作卡列前提、CI已创建。无新增轮询入口，后续另批完善，不在本轮修饰。
