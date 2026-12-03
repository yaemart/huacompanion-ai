# R0受限站只读预检交接

2026-12-04东京。[中文小结](../trial-r0-preflight-summary.md)、[完整预检及待批单](../deployments/2026-12-04-trial-r0-preflight.md)。

## 基线、授权与文件范围

用户接受“下一批仅R0及待批操作单补齐”，执行已合并PR194审核包第4、8节；备份／恢复／重启／部署／改配置／开功能不在授权内。允许目标受限测试站及测试库迁移／配置元数据只读，不读客户正文、账号数据或秘密，不触碰真实用户库。
先读AGENTS、公共索引、PR194独立交接及多电脑规范，status干净、branch -vv已核、fetch main为385a5fbb343ae6fcaaac53d885c49918a07f4e6c。PR194实核merged，源bf07e8d与合并树相同。原工作区是既有linked worktree，旧1fed分支保留；从main新建codex/trial-r0-preflight，不续已合并PR194分支、不清理其他任务。
文档白名单为本交接、小结、完整R0记录和既有审核包仅补后续入口；不争写公共handoff/progress，整合者待明确。不改运行源码、CI、依赖、env或数据库。

## 本次实际现场操作

专属Edge标签进入指定Render工作区HuaCompanion与srv-dc7t9m6q1p3s73ekmnhg；未用API密钥、未添加权限。观察UTC23:35:49.787–23:41:02.972（东京08:35–08:41），Live44ad、dep-dc89muifngtc73crs2pg，8部署、无观察到的排队／进行中，auto-deploy/previews Off、历史跟踪分支未改，启动／migrate前置及1GB盘已核。
Environment仅查看29个键及非秘密白名单值，逐项显示后重新遮蔽；没有查看或导出密钥、密码、DB连接串，没有进入Edit或保存。未设置的四订阅变量／本地许可／schema变量／drillID仍待后续审批；不自行补false。当前实例Shell白名单与保存项相符，未逐个读取业务进程/proc环境，未测试秘密强度或权限有效性。
先精确匹配trial、服务ID、44ad、域名和PG主机，再创建default_transaction_read_only=on的pg客户端；BEGIN REPEATABLE READ READ ONLY、SHOW on，仅查65迁移名／108表／PG150020及customer/workflow/support布尔开关。语句超时5秒、锁等待1秒；23:39:48.725Z回执ok true、rolledBack true、connectionClosed true。没有Payload初始化、DDL、迁移或业务正文查询。
只读/NOFOLLOW读取既有state.json的五项白名单；serving、inProgress false、slot2026-12-02、attempts1、lastSuccess2026-12-02T22:13:01.069Z。只数顶层媒体1文件/1WebP/无其他媒体子目录，没有读图片字节或R2载荷，没有调用backupState初始化／写状态。Shell随后退出，收尾Live及部署数不变。
原始可见界面与Shell回执在本会话工具记录；没有生成／上传截图。去敏汇总与执行日志仅本机忽略归档，不冒称下载的云端原始回执。

## 路径、批准与未完成项

官方环境／部署／回退文档已重读，三个直接入口在R0记录；前轮轻微链接延期于本轮补齐。Save and deploy的既有构建规则与本服务实际可操作路径分开；未点任何部署菜单选项或环境编辑，按钮／构建绑定及故障收尾仍待操作前举证。
回退使用目标部署环境但不覆盖当前保存配置，盘不回退；固定具体deploy ID而非任意同SHA历史部署。R0时间slot2026-12-03晚于旧lastAttemptSlot2026-12-02，按当时快照未命中同槽阻塞；不预留槽位、不force、不写state。
本次只读由Agent执行，不任命未来B单执行／独立复核人。David既有技术职责、预算继续沿用；其余人员、窗口、恢复目标／费用、RPO/RTO、故障操作引用、三载荷GET及安全保管／清理入口均待定；B01–B08值不变。B单、R1、B5及A卡未批准或未执行，业务P2/P3/P4未由R0替代。
若无法证明当前目标、安全路径或出现非目标／真实资料即停；本轮未观察漂移，不据元数据一致声称完整schema、远端完整性、实际HTTP关闭或恢复通过。

## 检查与交付收口

Node24.22.1、锁定依赖复用，lock未变；本轮仅人用操作记录，不新增镜像文案测试。首次完整npm run check已实际退出0：1308/1308，lint0错误／439继承警告，类型／格式及1255源码文件行长通过。四路径、14相对链接、运行源码零差异、65迁移名摘要及观察时槽位纯函数检查通过；提交后完整检查与最终复核／CI另按实际回执收口。
本地未运行CRM／modules数据库集成、subscriptions、Docker或实际备份恢复，不连接用户库；最终SHA两套CI的虚构隔离结果与本地、现场取证分别记。main385的CI47227869597初查in_progress，不借bf07或旧89绿色冒充它通过；后续实际回执在新草稿PR闭合。
执行依既有R0审核包形成私有brief；复用干净隔离worktree新开顺序分支。代价是后续须沿独立交接核对边界、结果由新PR承载而非回写已关闭PR194；没有额外扩大已批准动作。
最终中文复核、推送完整SHA、HEAD与origin任务分支一致性及全部作业／关键步骤CI以新PR实际回执登记，不预写通过。不自动合并；实际环境变量、schema、依赖和数据库变更均无。
