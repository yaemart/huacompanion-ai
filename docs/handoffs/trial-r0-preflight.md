# R0受限站只读预检交接

2026-12-04东京。[中文小结](../trial-r0-preflight-summary.md)、[完整预检及待批单](../deployments/2026-12-04-trial-r0-preflight.md)。

## 基线、授权与文件范围

用户接受“下一批仅R0及待批操作单补齐”，执行已合并PR194审核包第4、8节；备份／恢复／重启／部署／改配置／开功能不在授权内。允许目标受限测试站及测试库迁移／配置元数据只读，不读客户正文、账号数据或秘密，不触碰真实用户库。
先读AGENTS、公共索引、PR194独立交接及多电脑规范，status干净、branch -vv已核、fetch main为385a5fbb343ae6fcaaac53d885c49918a07f4e6c。PR194实核merged，源bf07e8d与合并树相同。原工作区是既有linked worktree，旧1fed分支保留；从main新建codex/trial-r0-preflight，不续已合并PR194分支、不清理其他任务。
文档白名单为本交接、小结、完整R0记录和既有审核包仅补后续入口；不争写公共handoff/progress，整合者待明确。不改运行源码、CI、依赖、env或数据库。

## 本次实际现场操作

专属Edge标签进入指定Render工作区HuaCompanion与srv-dc7t9m6q1p3s73ekmnhg；未用API密钥、未添加权限。观察UTC23:35:49.787–23:41:02.972（东京08:35–08:41），Live44ad、dep-dc89muifngtc73crs2pg，8部署、无观察到的排队／进行中，auto-deploy/previews Off、历史跟踪分支未改，启动／migrate前置及1GB盘已核。
Environment仅查看29个键及非秘密白名单值，逐项显示后重新遮蔽；没有查看或导出密钥、密码、DB连接串，没有进入Edit或保存。未设置的四订阅变量及HUA_CRM_ACCEPTANCE、HUA_DEMO_SCHEMA_PUSH共六项，拟候选配置须后续另批显式false，本轮不补设；TRIAL_BACKUP_DRILL_ID维持未设置，不混入false清单或复用旧ID。当前实例Shell白名单与保存项相符，未逐个读取业务进程/proc环境，未测试秘密强度或权限有效性。
先精确匹配trial、服务ID、44ad、域名和PG主机，再创建default_transaction_read_only=on的pg客户端；BEGIN REPEATABLE READ READ ONLY、SHOW on，仅查65迁移名／108表／PG150020及customer/workflow/support布尔开关。语句超时5秒、锁等待1秒；23:39:48.725Z回执ok true、rolledBack true、connectionClosed true。没有Payload初始化、DDL、迁移或业务正文查询。
只读/NOFOLLOW读取既有state.json的五项白名单；serving、inProgress false、slot2026-12-02、attempts1、lastSuccess2026-12-02T22:13:01.069Z。只数顶层媒体1文件/1WebP/无其他媒体子目录，没有读图片字节或R2载荷，没有调用backupState初始化／写状态。Shell随后退出，收尾Live及部署数不变。
原始可见界面与Shell回执在本会话工具记录；没有生成／上传截图。去敏汇总与执行日志仅本机忽略归档，不冒称下载的云端原始回执。

## 路径、批准与未完成项

官方环境／部署／回退文档已重读，三个直接入口在R0记录；前轮轻微链接延期于本轮补齐。Save and deploy的既有构建规则与本服务实际可操作路径分开；未点任何部署菜单选项或环境编辑，按钮／构建绑定及故障收尾仍待操作前举证。
回退使用目标部署环境但不覆盖当前保存配置，盘不回退；固定具体deploy ID而非任意同SHA历史部署。R0时间slot2026-12-03晚于旧lastAttemptSlot2026-12-02，按当时快照未命中同槽阻塞；不预留槽位、不force、不写state。
本次只读由Agent执行，不任命未来B单执行／独立复核人。David既有技术职责、预算继续沿用；其余人员、窗口、恢复目标／费用、RPO/RTO、故障操作引用、三载荷GET及安全保管／清理入口均待定；B01–B08值不变。B单、R1、B5及A卡未批准或未执行，业务P2/P3/P4未由R0替代。
若无法证明当前目标、安全路径或出现非目标／真实资料即停；本轮未观察漂移，不据元数据一致声称完整schema、远端完整性、实际HTTP关闭或恢复通过。

## 检查与交付收口

Node24.22.1、锁定依赖复用，lock未变；本轮仅人用操作记录，不新增镜像文案测试。首次完整npm run check已实际退出0：1308/1308，lint0错误／439继承警告，类型／格式及1255源码文件行长通过。四路径、14相对链接、运行源码零差异、65迁移名摘要及观察时槽位纯函数检查通过；提交后task-done完整check也已实际退出0，1308/1308、0错误／439警告、1255源码文件行长通过；最终复核／CI另按实际回执收口。
本地未运行CRM／modules数据库集成、subscriptions、Docker或实际备份恢复，不连接用户库；最终SHA两套CI的虚构隔离结果与本地、现场取证分别记。main385的CI47227869597初查in_progress，不借bf07或旧89绿色冒充它通过；后续实际回执在新草稿PR闭合。
执行依既有R0审核包形成私有brief；复用干净隔离worktree新开顺序分支。代价是后续须沿独立交接核对边界、结果由新PR承载而非回写已关闭PR194；没有额外扩大已批准动作。
最终中文复核、推送完整SHA、HEAD与origin任务分支一致性及全部作业／关键步骤CI以新PR实际回执登记，不预写通过。不自动合并；实际环境变量、schema、依赖和数据库变更均无。

## 唯一fresh文档复核与单轮修正

独立只读审阅385a5fb..008b42e，0 Critical／1 Important／2 Minor。Important为候选显式关闭清单漏列HUA_CRM_ACCEPTANCE和HUA_DEMO_SCHEMA_PUSH，并与drillID处理混在一起；已对照既有审核包第3节单轮补全六个需另批显式false的键，单列TRIAL_BACKUP_DRILL_ID维持未设置。仅改文档，实际配置未动；不写匹配文案的镜像测试，以源审核包对照、四文档／链接／格式及完整check复核；没有第二次审阅。单轮修正后完整npm run check再次实际退出0：1308/1308、lint0错误／439警告、类型／格式及1255源码文件行长通过；最终文字格式、14相对链接和四路径白名单另核。
两项轻微延期：结论中新备份在B2/B3产生的时点可更明确，申请前仍只准备并审批路径，不在未获批前生成；小结“本次执行”指代可细化为后续B单人员，R0实际执行方式已在本交接登记。未因此扩大操作范围，沿既有B单解释执行。
审阅未独立判断云端实时状态／秘密有效性／实际业务行为：R0事实仅绑定本轮时间与去敏转录，秘密和业务行为仍待验；未判断B单／R1／A卡实际成功：继续未批准／未执行；最终推送及CI由交付者按最终精确SHA实核，不借旧绿。相应代价是后续操作前需重新取证、未满足条件不开工、交付等待实际CI结果。
本轮最后文字检查、提交／推送及CI实际回执在PR195登记，不为自引用未来CI循环提交；现场R0观察不随文档推送时间自动刷新。
