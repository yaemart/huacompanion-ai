# B0/B3独立读取入口实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans，按任务内联实施，末尾一次fresh整体复核。

**Goal:** 把PR196已合并的账户绑定、B0旧指针记录及B3逐GET完整性协议变成可虚构验收的独立CLI。

**Architecture:** 保留原轻量漏跑检查；新入口从独立操作记录读取预期账户／桶及批次时间条件，先校验再创建只读客户端。复用backupStore并增加每次读取上限，载荷仅在内存核验，输出摘要后退出。

**Tech Stack:** Node24.22.1、既有AWS S3 SDK、node:test，不新增依赖或数据库。

**Spec:** [PR196操作包第5节](../../deployments/2026-12-04-trial-b0-b4-operation-pack.md#5-b3独立读回协议与证据模板)，本会话“196已经合并，进行下一步”接续前次读取工具建议。

## Global Constraints

- 基线origin/main c20be75120147e1ac48fdbc8f456740ed636f6e0，PR196源8bcef5b与合并树一致；合并CI47262591386另实核。
- 新分支codex/trial-backup-independent-reader，复用现有linked worktree；不部署／改实际env／访问真实R2或用户库，不开产品功能。
- 只做独立只读工具与虚构验收；故障收尾／R1恢复工具另顺序交付，B0仍不得据本批自动开工。
- 既有backupConfig(check=true)、轻量CLI／定时器／发布／恢复语义不变；新入口拒绝DRILL_ID和执行器凭据，不加载dotenv或Next/Payload。
- 16KiB索引／complete，64MiB单载荷，26小时startedAt年龄和5分钟未来容差；新批次必须B0≤startedAt≤capturedAt≤completedAt，completedAt精确等于操作记录lastSuccess。
- 批次auto/日期时间-32hex，source为精确40hex；恰好三载荷，正安全整数bytes和64hex摘要；首尾索引与complete原字节必须相同。
- 不保存载荷／不解包／不恢复。第5节可选落盘本批不启用；仅输出去敏摘要，不读取或记录SDK错误／秘密／客户正文。
- 六份PR196文档保留历史。本批公共索引不争写，未指定整合者；独立小结／交接和PR提供入口。

## Review Focus

1. 正确格式但错误R2账户／桶、混入Web或执行器秘密：客户端创建前拒绝（任务2）。
2. 超大或流式无ContentLength对象、读取中取消、异常响应：在独立限额停止并销毁流，不输出内容（任务1）。
3. 同长度损坏、HEAD假阳性、错源、旧batch／时间绑定失败：不能把轻量成功当B3成功（任务1）。
4. 读到一半latest或complete变化、缺失／403／超时：保留固定目标并失败，不切新batch（任务1/2）。
5. 批准记录缺项／额外字段、符号链接、CLI参数错误、close失败：无外部调用或无成功回执；仅明确NoSuchKey+404可记B0无指针（任务2）。

## Task 1: 有界读取与完整批次核验

**Files:** Modify scripts/lib/trial-backup-store.mjs；Create scripts/lib/trial-backup-verify.mjs；Test tests/trial-backup-reader.test.ts、tests/trial-backup-store.test.ts。

**Interfaces:** backupStore(config,readOnly=false,makeClient?)保留现有调用；get(key,signal,maxBytes=MAX_FILE_BYTES)在send前校验限额、读中限制与取消并关闭流。verifyBackupRead(store,record,{now=new Date(),signal=60秒deadline})返回仅摘要；record由任务2校验，core仍验证消费字段。

- [x] Step 1: RED：旧store忽略16KiB调用限额；HEAD正常但GET同长度损坏不得返回ok；新core尚不存在。真实get执行，只替换外部SDK transport。
- [x] Step 2: 实现限额／信号／流收尾；无写接口的store顺序GET索引、complete，HEAD+GET三个载荷，首尾重新GET固定元数据。
- [x] Step 3: RED→GREEN补固定源／旧batch／三时间／lastSuccess、schema和大小边界、缺失、晚到变更和取消拒绝。手工fixture与独立crypto摘要，不用待测校验器生成期望值。
- [x] Step 4: 专项和完整npm run check退出0；记录实际结果后提交，仅本任务文件。

## Task 2: 批准记录绑定、B0与CLI生命周期

**Files:** Create scripts/lib/trial-backup-reader-config.mjs、scripts/trial-backup-verify.mjs、tests/trial-backup-reader-cli.test.ts、docs/trial-backup-independent-reader-summary.md、docs/handoffs/trial-backup-independent-reader.md；Modify仅本计划勾选状态。

使用说明随入口保存到docs/deployments/2026-12-04-trial-backup-reader.md；小结及交接已在任务1按AGENTS提前创建，本任务补最终结果。

**Interfaces:** readerConfig(env,record)先严格验证record再复用backupConfig，比较规范https origin+根路径及bucket，返回config；CLI main({args,env,makeStore,now,write})供真实入口和无网络集成共同消费。参数仅--approval <absolute-file>；文件≤16KiB、普通非链接，内容含version=1、mode=baseline|verify、operationID、endpoint、bucket、sourceSHA。verify另必须b0、previousBatch(null或合法批次)、lastSuccess；未知字段拒绝。

- [x] Step 1: RED：错误账户／桶、Web／执行器秘密、DRILL_ID、无效批准记录与参数时makeStore调用0；有效输入容许endpoint尾部斜杠规范化。
- [x] Step 2: 实现记录校验和CLI；普通启动不挂载、不读取dotenv；成功在close后输出摘要，失败仅固定消息与允许的去敏证据，不转发原始错误；信号取消及客户端close在所有分支执行。
- [x] Step 3: RED→GREEN：B0仅NoSuchKey且HTTP404记无；403／其他404／网络错误失败；verify重放仍用record原batch／时间条件，不重写记录；主程序子进程坏输入退出非0、无秘密／正文输出。
- [x] Step 4: 完整专项、npm run check，task-done按实际结果记录；中文小结说明新增手动入口及CHECK凭据沿用、实际env/schema零变化、未实现落盘／故障恢复／R1。

## 交付收尾

任务1/2的代码及提交后检查完成后，最终fetch检查main，单次fresh整体复核，重要问题单轮RED→GREEN；草稿PR推送并按精确最终SHA核实两套CI全部作业及关键步骤，不自动合并。最终CI状态记PR实际回执，避免为了自述CI成功再制造一个未验证的新SHA。

## 默认技术取舍与交付界限

沿已合并协议选择新增入口，避免改轻量检查的输出契约。固定输入文件是操作者从独立签认记录准备的输入，不是程序自动证明授权；工具不创建凭据或判定IAM权限。B0无指针只记明确对象缺失，不降级读取失败；B3成功仅证明取证时点完整性，不是恢复成功、费用批准或平台放行。
故障收尾涉及监督器生命周期，与本入口独立，后续顺序交付；本批先收敛一个可独立拒绝／验收的工具。R1实际恢复及tar根目录轻微文案仍在后续恢复入口处理，不借本批提前修改。

## 一次整体复核后的必要修正

0 Critical／4 Important／1 Minor。四项Important单轮TDD修正：新增scripts/lib/trial-backup-response.mjs在SDK反序列化前约束响应、错误体和长度／范围；核心与CLI保留原选失败摘要并非零退出；批准记录拒绝重复解码成员；共享scripts/lib/trial-backup-bundle.mjs的privateRead非阻塞打开后核普通文件，拒FIFO。总范围随必要修正扩至13文件；不省测试、不改CI或业务开关。轻微延期为导出core的operationID／previousBatch隐式类型转换，当前CLI已前置拒绝此类输入。
