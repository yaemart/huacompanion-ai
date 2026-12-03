# D4b 旧结构恢复与迁移兼容交接

[中文小结](../crm-d4b-legacy-upgrade-summary.md)、[设计](../superpowers/specs/2026-12-03-crm-d4b-legacy-upgrade-design.md)、[计划](../superpowers/plans/2026-12-03-crm-d4b-legacy-upgrade.md)、[D1证据地图](../crm-d1-release-evidence.md)、[PR189](https://github.com/yaemart/huacompanion-ai/pull/189)。

## 基线与边界

GitHub实核PR187 merged b7a381cf92880a18a60e7551151e4478eeab29ce，含最终源a0ba0594b250441c74a64f3163faf1153b00ecd9；fresh main同b7a381c、初始干净。新分支codex/crm-d4b-legacy-upgrade，原生linked worktree非submodule；不复用旧任务分支、不清其他任务。Node24.22.1，锁文件未变，既有npm-ci安装复用；基线check1264/1264、lint0／439、1207源码行宽通过。
用户已确认按原计划内联继续，本批是D4 Step3旧结构恢复迁移前半段。release literal false不改；不部署、真实业务服务、用户库、平台资源、自动合并。管理员产品预检／应用／重启／回执、新账户初始化、真正产品成功／丢响应／并发保留后续；不把内部恢复测试当作产品放行。

## 实现与复用

scripts/lib/customer-access-restore.mjs新增preAccessMigrations(all)泛型保留输入类型，仅选择唯一A1边界前的有序登记迁移；当前63个，末项20261128_190000_crm_followup_cutover。缺边界、空前缀、重复／错序／坏名字拒绝，不修改输入。旧结构从空源执行前缀，不从当前结构down。
assertRestoreRunner({emptySource?:boolean}?)先验证assertCrmTarget、父HUA_CRM_ISOLATED／HUA_CRM_RESTORE_RUN_ID、PG15／crm_owner／数据目录／数据库comment及实际库名，冻结返回sourceURL/runID；emptySource=true在Payload前复用完整用户目录判空，包括类型／函数／schema等，D4a默认false保留已迁移源。D4a测试改用共用入口，不改capture／restore签名、proof、snapshot、媒体／归档哈希和PG15容器客户端。
runner注册customer-access-upgrade并只为此mode跳过默认全迁移；与原restore mode共用父runID和本轮标记，其他mode不变。完整test:crm串行包含D4a及D4b；只由原创建者finally清理源／目标，原集群及其他任务不停止。
源加载当前Payload时HUA_DEMO_SCHEMA_PUSH=false，不自动改结构；正式migrate({migrations:prefix})管理事务与历史。旧SQL夹具避开当前业务hooks对新通知列的依赖：两旧账户／会话、一个旧授权、已确认报价／原键service-event、workflow历史与私图。仅虚构example.invalid身份，不读取真实材料。
capture／restore复用D4a，源／恢复目标旧表和媒体一致。新target子进程再次验证归属与目标名，固定私有upgrade.json不含口令；正式Payload migrate执行全登记迁移。类型桥接只将Payload公共unknown参数窄化为已登记Postgres迁移参数，不用any／忽略类型检查。

## 实际证据及失败处理

- 新纯测缺export RED；mode未知RED；原runner默认全迁移产生108张表而空源断言expected0 RED。新mode延后全迁移后真实专项退出0。
- 仅预填自定义enum、没有表的源，原入口允许子进程迁移并返回0 RED；emptySource完整目录检查后拒绝且enum／空表状态不变。缺／伪造父runID、错误隔离及已预填完整旧源均在Payload前拒绝，源指纹不变。
- 真实A1 up完成SQL后注入SELECT1/0，子进程明确非零且division-by-zero；四私表、迁移记录及旧全表指纹回滚。再对110000通知迁移注入同样错误，前序A1已提交但四私表为空，两个新增目标列和失败迁移记录未提交，全部旧原列指纹保持。
- 全登记迁移完成后，所有旧表原列／ID／报价与确认事件／授权／会话不变；新私表空、旧通知／事件新列NULL。payload_migrations允许新增两项，单独核对完整名称；不以忽略整个表掩盖记录缺失。
- 全迁移再执行一次，全表指纹包括迁移记录无变化。独立新Payload进程读取旧轨case／quote／accepted历史、原键duplicate；旁观者无业务且确认404，私图匿名模型拒绝、管理员可见且字节hash一致；全表读取零写。源仍旧结构，全表及源图不变，原归档dump／manifest／媒体hash不变。
- 新专项及D4a完整回归实际退出0；当前check1272/1272、lint0／439、类型和1211文件行宽通过。首次check因204字符SQL字面量失败，拆字符串后行宽通过，无例外；随后Payload公共Migration unknown函数参数逆变及JS泛型丢失类型错误，按安装包真实API窄桥接后完整check退出0。
- 完整CRM与modules均实际退出0；提交后task-done、新分支一次fresh整分支复核和精确SHA两套CI逐项实核。旧PR187或本批计划提交CI不充当最终结果；完成后仅记实际回执。

源码当前增删50（helper39＋runner11），目标180／硬限400内；无业务src、依赖、部署环境、schema或迁移定义变化。既有内部runID增加upgrade mode使用，不需要部署配置。

## 裁量与后续

按顺序五项：关闭状态只做旧结构恢复迁移，代价真实产品转换／初始化／成功后置；历史迁移前缀构造虚构旧快照，代价不能替代真实历史生产归档验收；提取并共用D4a父guard，代价旧mode须全面回归；独立交接与PR而不改公共索引，代价后续明确整合者补入口；emptySource可选布尔复用完整目录判空，代价共享测试接口扩展而D4a默认不判空源。
旧结构身份、原列、历史或hash任何不一致即停止，不开放产品；错误集群／真实数据立即退出。注入失败只在新目标，未提交迁移可重跑，原旧源与配套归档保留；恢复helper仍不可clean／覆盖已有目标或跨进程导入任意历史备份。迁移回滚和恢复proof失败重入是不同过程，不互相冒充。
本批只证明迁移前缀重建的旧结构与虚构内容。不是来自真实生产的旧备份，也不证明物理PG／Web服务器重启、完整媒体下载HTTP或真人上手。D1/D3/D4总清单不据此全勾。
本地subscriptions缺.local/demo/state.json未运行，本地Docker备份未运行；最终SHA云端订阅／Docker回执单独核实。日志、虚构dump／图片／原始报告仅.local/d4b与.local/crm-access-restore-*本机忽略保存，未上传，无新UI截图。公共handoff/progress未指定整合者，本批不争写。保留native worktree、旧分支及其他任务，不声称其他电脑已同步。PR188仅独立云端验收记录且无源码重叠，本批未触碰其平台资源。
