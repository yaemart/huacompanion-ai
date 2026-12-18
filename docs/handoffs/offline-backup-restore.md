# 离线备份受控落盘与本机隔离恢复交接

2026-12-18 北京时间。[设计](../superpowers/specs/2026-12-18-offline-backup-restore-design.md)、[计划](../superpowers/plans/2026-12-18-offline-backup-restore.md)、[工具说明](../deployments/offline-backup-restore.md)、[一页小结](../offline-backup-restore-summary.md)、[PR266](https://github.com/yaemart/huacompanion-ai/pull/266)。

## 范围和基线

用户批准只用虚构备份实施及提交 PR。已读 AGENTS、交接索引、独立读取器/故障收尾交接和多电脑规范，实核 status/branch/fetch。
最新 main 为 fae0667f3f6710634978a98402c468f39c175a62；在原 F02 工作区之外建立原生托管工作区，分支 codex/offline-backup-restore。不带入 b0f4390 的 F02 提交。
不连接 Render、R2、线上数据库，不下载实际备份、不部署或修改线上配置。不加依赖、环境键或业务数据库迁移。
文件范围为独立 offline-backup 脚本/测试、备份 CI 增量及本任务文档；无公共索引整合者，本批仅在 PR 链接交接，不争写 docs/handoff.md、docs/progress.md。后续由明确整合者串行补短索引。

## 实际阶段结果

- Node 24.22.1，独立工作区 npm ci --offline --no-audit --no-fund 成功；现有备份专项基线 75/75。
- Task1 新入口缺失时新测试 RED，核心完成后 3/3 GREEN。固定批次、三文件字节复算、审批/权限/链接拒绝、取消及旧证据保留均实际覆盖。
- 首次完整 check 在类型检查失败：共享 verify 联合返回值未收窄、files 缺字典类型。修正后完整 npm run check 退出0：1556/1556，lint0错误/440既有警告，格式、类型及1621源码文件行长通过。
- Task2 缺失入口 RED 后2/2 GREEN：真实gzip/ustar、媒体摘要和权限；路径越界、链接、设备、PAX/GNU扩展、重复、校验和、截断及超额均拒绝。
- Task3 缺失入口 RED；初次原生运行发现 Homebrew opt 路径本身是链接，工具目录固定其真实版本路径后运行成功，资料输入路径仍严格拒绝链接。
- 原生PG15.15集成：真实虚构dump→封存→第二新集群；表内容/媒体/序列42一致，socket-only/SCRAM；同数量摘要错误拒绝并停自有PG，owner和PID启动时间替换均拒绝发信号。真实CLI在同步观察pg_restore的PgSleep等待后SIGTERM，退出1、stdout无成功、无SUCCESS、目标postmaster.pid消失。
- 第二阶段完整check首轮因CLI测试缺显式NODE_ENV及JS可选参数推断失败；补测试独立环境和子进程空环境默认，未复制真实env。最终完整npm run check退出0：1561/1561，lint0错误/440既有警告，格式/类型及1631源码文件行长通过；完整备份专项83/83退出0。
- 既有trial-backup-fault原生12场景、owner/PID归属拒绝、外层SIGINT均实际退出0；日志保留.local。没有运行实际备份、R2读回、来源PG15.20归档或真实65→82迁移；既有真实Next备份集成和Docker镜像在本批CI中验证，不能预写通过。

CI只增加原backup-test镜像的无网络虚构恢复步骤，其他作业不变。本地所有实例/对象均工具自建；实际env、业务schema/迁移、依赖锁及产品src无变化。未设置公共索引整合者，本批仅PR提供链接；后续整合者补短索引，F02与本批独立分支顺序由用户决定。

后续最终测试、整体复核、提交推送和精确 SHA CI 以完成时的实际回执为准，不预写成功。日志仅本机忽略 .local，未上传原始报告。

## 一次独立整体复核及单轮修正

只读范围fae0667..35d593b，0 Critical、4 Important、0 Minor，四项均按实际影响接受；不派第二轮复核。

1. 路径预检后重新解析祖先存在竞态，中间目录权限也未全部覆盖。新增确定性替换测试和0777中间目录测试先RED；改为独立Node文件进程逐层lstat/chdir/身份比对，在固定cwd下执行相对I/O；读写后复核目录身份，根内中间目录必须私有。无需新增系统依赖，不改变调用进程cwd。私有PG日志也使用同一边界写入。
2. 最终fsync/关闭失败可能留下COMPLETE/SUCCESS。统一commitMarker以临时文件、同步/关闭、无覆盖发布，再同步目录；失败写INVALID并撤除标记，读取端首尾拒绝INVALID。实际子进程注入fsync和close失败，覆盖两个标记及撤除失败。若失效写入/撤除同时不可用，保守未知、人工核实，不自动继续，不夸称任意存储故障下必能写下失败证据。
3. stop归属拒绝后，postgres句柄会令CLI留在事件循环。新增真实CLI在PgSleep同步点替换owner并SIGTERM，旧代码在测试孤儿清理前不能退出，实际RED；修正为拒绝信号且解除进程/流引用。随后GREEN：CLI先退出1，PG仍可核实，测试按捕获的systemID/目录/PID/启动时间确认后清理自身孤儿。该清理仅测试代码，产品没有通用强停入口。
4. 普通GNU tar头与捕获器默认输出不兼容。普通GNU头单测先RED；支持严格基本头，同时继续拒绝扩展成员。原生集成改用真实系统tar生成GNU格式，再走完整恢复，不再仅靠手工ustar夹具。

修正后新增离线单测11/11、完整备份专项86/86，完整npm run check退出0：1564/1564、lint0错误/440继承警告、类型/格式及1634源码文件行长通过。原生恢复六类验收全部通过，包括普通GNU系统归档、逐表/媒体/序列、失败副本停机、归属拒绝、真实SIGTERM及拒绝停止后的CLI退出。最终测试夹具增强后的复跑和精确提交CI在PR实核，不以修正前35d593b的CI冒充最终结果。

本次未判断的四类保留：任意SQL沙箱、源侧schema/序列完整比较、真实PG15.20/65→82/线上恢复、SIGKILL或掉电自动收尾。分别需要另批无外网环境、源侧清单、实际包和迁移演练、故障接手；当前文档均明确边界。
再次fetch后main仍fae0667。没有业务src、实际环境、依赖、业务schema/迁移或公共索引改动；新增文件进程的代价是手动工具每次文件操作多启动一次Node，换取跨macOS/Linux的目录身份固定，无编译器或Python依赖。

最终测试夹具加强后再次实跑：完整check1564/1564退出0；原生六类验收全部退出0，失败副本的实际pg-子目录无postmaster.pid也已核实。最终日志为.local/offline-final-check.log、offline-final-verified-native.log；备份86/86见offline-review-final-backup.log，既有故障回归见offline-existing-fault.log。原始日志、包与PG目录均仅本机保留，未上传附件。
提交后只在PR核对精确SHA的push/PR两套CI及main是否前进，不为自述CI成功追加递归提交。计划清单记录提交时状态，最终CI回执以PR链接和交接消息为准。
