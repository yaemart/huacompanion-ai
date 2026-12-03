# D4a 关闭状态恢复与放行前证据交接

[一页小结](../crm-d4a-isolated-restore-summary.md)、[设计](../superpowers/specs/2026-12-03-crm-d4a-isolated-restore-design.md)、[实施计划](../superpowers/plans/2026-12-03-crm-d4a-isolated-restore.md)、[P矩阵](../crm-d1-release-evidence.md)、[PR187](https://github.com/yaemart/huacompanion-ai/pull/187)。

## 基线及边界

GitHub实际核实PR186 merged98b5201a6834246075f16229413bdc869f3bb747，含最终4f30688；fresh fetch后最新main同98b5201，开始时工作区干净。新建codex/crm-d4a-isolated-restore，复用已有native linked worktree，没有清理或覆盖其他任务。
Node24.22.1；依赖锁未变，复用既有npm-ci安装；基线check1251/1251、lint0／439和1202行宽通过。读当前AGENTS、多电脑交接、D1设计与D1d计划D4及已安装Next self-hosting指南。
本批是已批准D4 Step1–2在本次“开关保持关闭”约束下的顺序技术子批。产品customerAccessReleased literal false不改；不初始化新账户、不产品apply/grant成功、不部署／真实服务／用户库／平台资源／自动合并。旧结构升级与D4最终真实成功、丢响应及并发单独验收。

## 最终接口与安全边界

新增scripts/lib/customer-access-restore.mjs的captureCrmAccessRestore(input)与restoreCrmAccess(input,proof)。Input四字段只接受原始string，入口复制并冻结；sourceURL精确等于当前guarded DATABASE_URL，targetURL不同且两者assertCrmTarget通过。HUA_CRM_ISOLATED、PG15／crm_owner／原集群目录、两库comment本轮runID和空目标共同校验；source的runID由父runner在创建库后生成盖章并用HUA_CRM_RESTORE_RUN_ID仅向本轮子进程传递，子入口在Payload／资源／fixture之前只读验证身份及标记，不自行给传入源库盖章；不以随机名字本身推断归属。
root只能当前.local/crm-access-restore-<32hex>；真实路径、目录owner和0700检查覆盖root、source-media、archive、archive/media及新目标媒体目录，文件O_NOFOLLOW读取、独占0600写入。没有覆盖／clean／truncate／源库drop路径。
canonicalInventory、mediaInventory、privateRead、runPrivate、canonicalHash和sha256复用既有备份模块。源只读repeatable-read事务导出snapshot，pg_dump明确导入同一snapshot，避免“前后库存相同但中间dump不同”的A→B→A。dump结束后另开新的只读repeatable-read快照复核当前数据库与媒体；持续变化拒绝，媒体归档库存亦比较。capture成功后才登记冻结manifestHash proof，WeakMap绑定原上下文；不接受伪造、改写manifest或跨进程重新拼proof。
restore先精确核对归档顶层／媒体成员与类型，逐文件固定并校验实际使用的媒体Buffer，复核目录inode、当前目标身份和完整用户对象目录基线，再于首次写入前消费proof，创建全新restored-media，pg_restore --single-transaction --exit-on-error；dump经验证后Buffer直接送stdin，不重新打开路径。共享runPrivate新增可选受限Buffer输入，旧未提供input的调用维持原分支；stdin异常先标失败并终止子进程，等close后才向创建者返回清理。target session advisory lock协调helper之间的占用，末次目录／归属／空状态校验在归档核验后执行；不把它宣传成阻挡超级用户任意绕开锁操作的生产隔离机制。新目标恢复后逐表与媒体库存必须一致；读取后全表指纹不变，序列继续高于已有ID。
本机用已安装PG15客户端；GitHub CRM已有postgres:15镜像作为一次性客户端，通过host loopback访问guarded随机库。只传PG环境变量名，密码不进argv，无宿主路径挂载、不访问R2。CI客户端分支待精确最终提交实际跑过才能写成功。

## 当前实际测试

- 单元先ERR_MODULE_NOT_FOUND RED；未知mode RED；实现后URL／路径／proof等9项GREEN。标准输入原被忽略，真实node子进程输出空串RED，改可选Buffer流后GREEN；移除类型guard亦观察到缺预期拒绝RED，恢复后GREEN。后增原始string输入反例RED→GREEN，当前纯测13/13。
- 真实PG：另一连接在导出期间将服务单title A→B→A，库存前后相同，但最初restore库存不一致RED；导出只读snapshot＋pg_dump --snapshot后完整恢复GREEN。注入中间值有独立SQL正控，不用伪造DB结果。
- 归档父目录symlink最初被接受并恢复，Missing expected rejection RED；真实目录／owner／私有权限检查后拒绝，空目标和源全表均不变。缺媒体、坏媒体、坏dump、manifest加字段及重新算hash、假proof、错数据库归属、非空目标和文件symlink同样拒绝。
- 调用方在数据库身份核验的await期间改root，最初写到另一本轮自建负例目录RED；入口复制冻结后忽略迟到修改。restore调用后修改输入亦保持原上下文，外部目录不写。
- 新Payload进程重读恢复目标：旧case／quote ID和accepted历史、新轨view-only confirm404、旁观者无业务、私有WebP匿名模型拒绝和字节hash；原／目标全表一致，读后无写，nextval大于已有account ID。
- 新mode实际退出0见.local/d4a/input-race-green.log，unit12/12见unit-final-green。部分早期测试打印PASS后未退出，未写通过：只终止已逐项核对的本轮leaf进程，让原runner finally清理自建源；未停共享PG。测试壳现沿既有CRM在p.destroy后明确exit，不额外等待框架保留的pool handle。
- 复核后完整check1264/1264、lint0错误／439继承警告、类型与1207源码文件行宽通过；复核后完整CRM和modules均实际退出0，12类新增恢复反例也已在整套CRM中通过，恢复专项另行退出0。提交后专项和最终SHA两套CI回执写PR187，不沿用计划提交的绿色。

当前源码增删286（新helper260＋共享进程18＋runner8），无压缩或豁免；目标220超66行，用于复核发现的保护，硬限400保持。没有Next页面、业务权限、依赖、实际env或schema变化。

## 唯一fresh复核与单轮修正

复核base98b5201..577f554，7重要／0严重／0轻微，全部按实际效果保留重要评级并同轮修正，不派第二次复核。入口缺隔离标记原先写源fixture的真实RED，父runner标记＋子只读校验后缺／错标记／错误隔离均拒绝且源表和comment不变。新增13项单测在全新临时cwd同样退出0，不依赖其他套件创建.local。
新增tests/helpers/customer-access-restore-review.ts：持续源变化、媒体字节／目录替换、归档读取期间目标标记／普通表变化、enum／collation／函数／空schema、额外顶层成员和.backup-ops均有真实RED→GREEN；所有预检反例目标DB／媒体零写。缺目录身份和proof消费保护的单次受控变异分别出现Missing expected rejection RED，恢复保护后GREEN。
真实pg_restore冲突在末次预检后注入本轮sentinel，单事务回滚只留原sentinel，子进程已close后由创建者清理；移除失败媒体并清本轮sentinel后旧proof仍不能再用。全部临时目标由创建它的finally独立drop，源指纹不变。
第一次复核check在沙箱内5个继承回环测试EPERM，未记通过；改用已授权回环后完整check1264/1264、lint0/439、类型／1207文件行宽退出0。无跳测或新增豁免。复核后整套CRM及modules均实际退出0；提交后专项及精确SHA云端状态以PR回执为准。

复核Declined逐项裁量：旧结构／新账户／真实产品成功丢响应并发留后续，代价D4整体未完成；跨进程／R2／生产恢复部署独立验收，代价工具不可用于生产；完整私图HTTP和物理重启后置，代价新进程证据不代表两者；公共索引留整合者，代价入口暂为PR及独立交接；最终SHA云端CI／订阅／Docker仍本轮必核，代价交付需等实际回执。无本批单列延期轻微项。

## 下一步、停止条件及恢复限制

D1的13项P矩阵已有代码路径，但不是完整放行结论；A1前旧结构迁移、产品管理员预检／应用／重启、新账户同事务初始化、企业两联系人及真实成功／丢响应／并发等仍后续。旧模拟UI成功不冒充产品成功。本次不修旧批提示／导航探针轻微项，不混入账户维护或首单资金流程。
预检失败必须零写。开始恢复后任何失败都不能报成功；目标由创建它的测试finally清理，源由原runner清理，归档仅本机保留；需要新上下文重新capture，不能clean旧目标强行续跑。进程内proof只允许本轮生成且未改动的当前结构快照，不支持任意历史归档跨进程导入，不是生产恢复CLI。
首次source含旧轨账号而schema为当前完整结构；本批不把它叫旧结构升级。新进程读回不等于物理服务器重启、真实图片下载HTTP、真实用户恢复或真人上手验收。
本地subscriptions因缺.local/demo/state.json未运行；本地Docker备份未运行。最终精确SHA的两套CI、两次订阅及Docker备份步骤必须逐项实核。日志及虚构私有归档在.local/d4a和.local/crm-access-restore-*，未上传；原始截图无本批新界面产物，不进入Git。
公共handoff/progress本批不修改；独立交接和PR入口可直接交接，后续明确整合者再串行补简短索引。保留native worktree及其他任务文件，不声称其他电脑已经同步。
