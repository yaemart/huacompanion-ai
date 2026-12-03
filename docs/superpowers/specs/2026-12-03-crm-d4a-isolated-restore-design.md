# D4a 放行前证据与隔离配套恢复

接续用户已批准的D1设计与D1d计划D4 Step1–2，以及本次“下一批按计划内联、开关保持关闭”的执行要求。PR186实际合并98b5201a6834246075f16229413bdc869f3bb747，包含4f30688；从最新main新建codex/crm-d4a-isolated-restore，复用已有原生隔离worktree。Node24.22.1，基线check1251/1251。

## 本批结果与边界

完成D1测试矩阵的代码／命令／证据映射与未完成门槛，以及只允许guarded runner调用的虚构PG15＋私有媒体配套备份／恢复。旧轨账户、已确认报价、原ID和历史，以及新轨独立view来源在恢复后保持。新进程重新读取，未授权账户／私有媒体仍拒绝；全部源表与媒体不变。
本批不改customerAccessReleased的literal false，不初始化新账户新轨、不挂成功产品写入口，不部署、真实服务、用户库或平台资源。A1前旧结构升级、管理员产品应用／重启、真实产品成功／丢响应／并发属于后续D4子批；本批恢复通过不代表放行或真实用户恢复通过。

## 工程选择

沿原D4已批准恢复helper方案，复用trial-backup-bundle的canonicalInventory、mediaInventory、privateRead、runPrivate及canonicalHash／sha256。不旁建R2执行器或使用compose对真实环境停机。媒体保留独立私有目录及manifest，逐文件复制，避免新增通用tar解包入口；代价本批不是任意历史归档导入工具。
helper只接受当前runner sourceURL、不同的run-owned随机targetURL、32位hex runID和严格固定的.local/crm-access-restore-<runID>目录。源归属由父runner创建时盖章并仅向子进程传入runID，子入口在加载Payload或写fixture前只读核实；两库都必须assertCrmTarget、PG15／crm_owner／已核实集群目录、数据库comment本轮runID；目标必须无用户关系对象。没有drop／clean／truncate源库的功能。
root由本轮创建且0700、无symlink，source-media、archive、restored-media固定子路径。capture产生pg_dump custom、0600文件、媒体manifest，同一导出READ ONLY快照绑定库存与pg_dump，dump结束后新只读快照与原库存及归档媒体一致才产生进程内冻结proof；proof通过WeakMap绑定原上下文与manifest hash。restore不接受自行拼造proof或后来改写manifest，不提供通用CLI或跨进程导入。PG密码只走子进程环境，不进argv／日志。
本机用PG15客户端；GitHub CRM job已有postgres:15镜像，使用同版本临时client容器＋host loopback，校验后的dump用标准输入传递，不挂载宿主路径，PG目标变量受guard约束，不向CI添加未固定版本客户端或调用外部对象存储。
归档精确成员、完整性、固定媒体Buffer、目录inode、目标当前归属与用户对象目录基线末次复核通过后，在首次写入前消费proof并复制媒体并pg_restore --single-transaction --exit-on-error。恢复后目标全表／媒体库存必须等于manifest，失败不返回成功；目标由创建它的测试finally清理，源由既有runner清理。helper间用target session advisory lock协调，不能视为防止超级用户绕锁的生产隔离。stdin失败等子进程close后才返回；部分失败目标不能拿来重试覆盖，proof不能重入，需新上下文；预检失败必须保持源和空目标指纹不变。

## 验收与裁量

独立新mode customer-access-restore纳入完整test:crm，保留所有旧mode。缺媒体、错hash、manifest被重算、错误proof、同库／55442／远端／非本轮标记／非空目标／symlink均拒绝。完整恢复后新Payload进程核实旧确认历史、view-only不可确认、旁观账户无业务、私有图片匿名拒绝及文件hash，并证明重读零写、序列继续可用。
D1矩阵P01/P03–P05/P07–P08/P10–P14/P17/P23逐项列已有路径及本轮实际整套命令；历史CI只作来源，不伪装为当前运行。本批不勾D1/D3/D4整体验收完成，真实产品门槛继续列为阻断。
仅独立交接和PR提供入口，公共索引留给后续明确整合者；不因索引等待争写公共文件。源码目标220、硬限400，测试／文档不计，不压缩或豁免。无依赖／实际env／schema变化，日志截图和虚构归档只本机忽略保留。
