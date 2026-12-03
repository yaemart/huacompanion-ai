# D4a 关闭状态恢复与放行前证据交接

[一页小结](../crm-d4a-isolated-restore-summary.md)、[设计](../superpowers/specs/2026-12-03-crm-d4a-isolated-restore-design.md)、[实施计划](../superpowers/plans/2026-12-03-crm-d4a-isolated-restore.md)、[P矩阵](../crm-d1-release-evidence.md)、[PR187](https://github.com/yaemart/huacompanion-ai/pull/187)。

## 基线及边界

GitHub实际核实PR186 merged98b5201a6834246075f16229413bdc869f3bb747，含最终4f30688；fresh fetch后最新main同98b5201，开始时工作区干净。新建codex/crm-d4a-isolated-restore，复用已有native linked worktree，没有清理或覆盖其他任务。
Node24.22.1；依赖锁未变，复用既有npm-ci安装；基线check1251/1251、lint0／439和1202行宽通过。读当前AGENTS、多电脑交接、D1设计与D1d计划D4及已安装Next self-hosting指南。
本批是已批准D4 Step1–2在本次“开关保持关闭”约束下的顺序技术子批。产品customerAccessReleased literal false不改；不初始化新账户、不产品apply/grant成功、不部署／真实服务／用户库／平台资源／自动合并。旧结构升级与D4最终真实成功、丢响应及并发单独验收。

## 最终接口与安全边界

新增scripts/lib/customer-access-restore.mjs的captureCrmAccessRestore(input)与restoreCrmAccess(input,proof)。Input四字段只接受原始string，入口复制并冻结；sourceURL精确等于当前guarded DATABASE_URL，targetURL不同且两者assertCrmTarget通过。HUA_CRM_ISOLATED、PG15／crm_owner／原集群目录、两库comment本轮runID和空目标共同校验；不以随机名字本身推断归属。
root只能当前.local/crm-access-restore-<32hex>；真实路径、目录owner和0700检查覆盖root、source-media、archive、archive/media及新目标媒体目录，文件O_NOFOLLOW读取、独占0600写入。没有覆盖／clean／truncate／源库drop路径。
canonicalInventory、mediaInventory、privateRead、runPrivate、canonicalHash和sha256复用既有备份模块。源只读repeatable-read事务导出snapshot，pg_dump明确导入同一snapshot，避免“前后库存相同但中间dump不同”的A→B→A。媒体前后及归档库存也比较。capture成功后才登记冻结manifestHash proof，WeakMap绑定原上下文；不接受伪造、改写manifest或跨进程重新拼proof。
restore先验证全部归档，再创建全新restored-media，pg_restore --single-transaction --exit-on-error；dump经验证后Buffer直接送stdin，不重新打开路径。共享runPrivate新增可选受限Buffer输入，旧未提供input的调用维持原分支。新目标恢复后逐表与媒体库存必须一致；读取后全表指纹不变，序列继续高于已有ID。
本机用已安装PG15客户端；GitHub CRM已有postgres:15镜像作为一次性客户端，通过host loopback访问guarded随机库。只传PG环境变量名，密码不进argv，无宿主路径挂载、不访问R2。CI客户端分支待精确最终提交实际跑过才能写成功。

## 当前实际测试

- 单元先ERR_MODULE_NOT_FOUND RED；未知mode RED；实现后URL／路径／proof等9项GREEN。标准输入原被忽略，真实node子进程输出空串RED，改可选Buffer流后GREEN；移除类型guard亦观察到缺预期拒绝RED，恢复后GREEN。后增原始string输入反例RED→GREEN，当前纯测12/12。
- 真实PG：另一连接在导出期间将服务单title A→B→A，库存前后相同，但最初restore库存不一致RED；导出只读snapshot＋pg_dump --snapshot后完整恢复GREEN。注入中间值有独立SQL正控，不用伪造DB结果。
- 归档父目录symlink最初被接受并恢复，Missing expected rejection RED；真实目录／owner／私有权限检查后拒绝，空目标和源全表均不变。缺媒体、坏媒体、坏dump、manifest加字段及重新算hash、假proof、错数据库归属、非空目标和文件symlink同样拒绝。
- 调用方在数据库身份核验的await期间改root，最初写到另一本轮自建负例目录RED；入口复制冻结后忽略迟到修改。restore调用后修改输入亦保持原上下文，外部目录不写。
- 新Payload进程重读恢复目标：旧case／quote ID和accepted历史、新轨view-only confirm404、旁观者无业务、私有WebP匿名模型拒绝和字节hash；原／目标全表一致，读后无写，nextval大于已有account ID。
- 新mode实际退出0见.local/d4a/input-race-green.log，unit12/12见unit-final-green。部分早期测试打印PASS后未退出，未写通过：只终止已逐项核对的本轮leaf进程，让原runner finally清理自建源；未停共享PG。测试壳现沿既有CRM在p.destroy后明确exit，不额外等待框架保留的pool handle。
- 当前完整check1263/1263、lint0错误／439继承警告、类型与1206源码文件行宽通过；完整CRM和modules均实际退出0，新增恢复mode也在整套CRM内通过。提交后专项和最终SHA两套CI回执写PR187，不沿用计划提交的绿色。

当前源码增删227（新helper210＋共享进程13＋runner4），无压缩或豁免；目标220略超，硬限400保持。没有Next页面、业务权限、依赖、实际env或schema变化。

## 下一步、停止条件及恢复限制

D1的13项P矩阵已有代码路径，但不是完整放行结论；A1前旧结构迁移、产品管理员预检／应用／重启、新账户同事务初始化、企业两联系人及真实成功／丢响应／并发等仍后续。旧模拟UI成功不冒充产品成功。本次不修旧批提示／导航探针轻微项，不混入账户维护或首单资金流程。
预检失败必须零写。开始恢复后任何失败都不能报成功；目标由创建它的测试finally清理，源由原runner清理，归档仅本机保留；需要新上下文重新capture，不能clean旧目标强行续跑。进程内proof只允许本轮生成且未改动的当前结构快照，不支持任意历史归档跨进程导入，不是生产恢复CLI。
首次source含旧轨账号而schema为当前完整结构；本批不把它叫旧结构升级。新进程读回不等于物理服务器重启、真实图片下载HTTP、真实用户恢复或真人上手验收。
本地subscriptions因缺.local/demo/state.json未运行；本地Docker备份未运行。最终精确SHA的两套CI、两次订阅及Docker备份步骤必须逐项实核。日志及虚构私有归档在.local/d4a和.local/crm-access-restore-*，未上传；原始截图无本批新界面产物，不进入Git。
公共handoff/progress本批不修改；独立交接和PR入口可直接交接，后续明确整合者再串行补简短索引。保留native worktree及其他任务文件，不声称其他电脑已经同步。
