# B0/B3独立读取工具交接

2026-12-04东京。[中文小结](../trial-backup-independent-reader-summary.md)、[实施计划](../superpowers/plans/2026-12-04-trial-backup-independent-reader.md)、[工具使用说明](../deployments/2026-12-04-trial-backup-reader.md)、[既有操作协议](../deployments/2026-12-04-trial-b0-b4-operation-pack.md)。

## 基线与边界

用户在PR196合并后要求下一步。已读AGENTS／公共索引／PR196独立交接／多电脑规范；status干净，branch -vv和fetch实核。PR196 merged c20be75120147e1ac48fdbc8f456740ed636f6e0，与源8bcef5bd2bb5f1b7b1a36282b61f377205035408文件树一致；从最新origin/main在既有linked worktree创建codex/trial-backup-independent-reader，其他分支和资料保留。main合并CI47262591386初查in_progress，后续实际结果另核。
本批先独立交付B0/B3读取工具；故障收尾入口及R1恢复继续顺序交付，B0不开工。仅源码／测试／本任务文档，无实际env／schema／依赖／CI／部署变化；不进入Render或访问真实R2／用户库，不保存载荷、不备份／恢复／重启或开功能。公共索引整合者未指定，本批在PR提供独立交接，不争写索引。

## 当前进度与实际验证

任务1阶段实现每次GET上限和完整性核心，当时CLI及批准记录门禁尚待任务2接通。旧轻量入口和默认64MiB契约保留；新增16KiB元数据有界读取、响应流取消／销毁，固定源／B0／lastSuccess／旧batch，三载荷HEAD及实际GET摘要，首尾固定元数据读回。
Node24.22.1复用锁定依赖。初始备份专项25/25；限额旧实现4项按预期RED，修正后通过；新增核心缺失及B0分支分别看到RED→GREEN。首次完整检查因测试侧联合返回值与SDK工厂类型失败，已以结果分支收窄及真实S3Client＋内存HTTP transport修正，未断言假成功响应；最终任务1完整check已退出0：1325/1325、lint0错误／439继承警告、类型／格式与1258源码行长通过；备份专项42/42。SDK序列化及响应读取真实执行，transport没有网络连接；核心使用内存对象和虚构字节，不是可恢复数据库归档。测试无真实账户、R2、PG或.env读取。
后续任务2完整检查、最终fresh整体复核、推送和精确SHA CI按实际结果追加；当前不预写通过。原始测试日志在本机忽略目录，不上传Git。

## 任务2入口与验证

scripts/trial-backup-verify.mjs新增手动入口，仅--approval绝对文件；批准记录严格v1字段，先比较独立记录的规范账户endpoint及桶再makeStore。沿用原CHECK四项env，拒绝Web／执行器秘密及DRILL_ID，不修改任何env文件。B0只读旧指针；B3执行完整真实核心，重复读取不重写原记录、不改批次／时间；所有路径close，close失败不输出成功，主入口处理SIGINT／SIGTERM和60秒期限。载荷仅内存，未实现落盘／解包／恢复。输入来源及IAM权限仍需独立人工签认，不能把JSON文件本身当已获批证明。
任务2的9组CLI行为由缺失入口RED到GREEN；含前置拒绝、关闭后才输出、关闭失败、原记录不变、子进程退出／秘密隔离及相邻虚构.env不加载。首轮typecheck因Next增强ProcessEnv要求NODE_ENV而失败；测试显式设置test环境，不复制真实process.env，复跑typecheck退出0。首次未提权备份专项48/51，三项旧测试（签名SDK请求、网关转发、业务进程退出）因127.0.0.1监听EPERM失败，原日志保留；在获准隔离环境重跑51/51、退出0，无代码规避。
任务2完整check已退出0：1334/1334、lint0错误／439继承警告、类型／格式与1261源码行长通过；11路径／11相对链接、应用源码／开关／schema／依赖／公共索引零差异核对通过，脚本新增306／删除15行。后续提交后check、一次fresh整体复核及最终精确SHA CI在[草稿PR197](https://github.com/yaemart/huacompanion-ai/pull/197)实际回执收口；不把当前本地通过预写为CI通过。真实R2、旧站状态与恢复结果均未取证，仍不能宣称B单完成。
整体复核前自检补数组batch边界：B0不得把单字符串数组的隐式转换当合法路径，拒绝测试先RED，再补typeof校验GREEN。修正后备份专项52/52、完整check1335/1335，lint0错误／439继承警告、1261源码行长通过，均实际退出0；脚本新增307／删除15行。最终提交之后检查、fresh整体复核和CI仍按PR197实际回执，不以本段代替。

## 经营与下一门槛

David仅姓名已提供、本次三岗及窗口待定；本机全新随机隔离副本仅准备方向，不新增云资源。B0还缺独立权限／保管、固定构建应用及故障收尾验收；后续先完成受控故障收尾路径，再按已选方向准备R1固定工具，实际操作另单签认。旧R0／PR196时点保留；本批不更新其历史结果，不把本地／CI虚构字节验成真实备份可恢复。
