# 受控故障收尾交接

2026-12-04东京。[中文小结](../trial-backup-fault-closure-summary.md)、[计划](../superpowers/plans/2026-12-04-trial-backup-fault-closure.md)、[原B单](../deployments/2026-12-04-trial-b0-b4-operation-pack.md)。

已核实PR197合并为cf43c2728fc1acc46bd4fc393fdb2c4e4cbcee26，与源30a33d35aa04a14c0102513f8a58415207f494d5树一致。已读AGENTS／公共索引／PR197交接／多电脑规范，status干净、branch -vv和fetch核实；在既有隔离worktree从最新origin/main创建codex/trial-backup-fault-closure，保留其他分支及资料。main CI47272895646的attempt1为failure：CRM旧撤权浏览器断言收到503后立即读草稿，实际pending、期望unknown；其他三个作业成功。源码显示HTTP状态记录先于UI处理，属同步点竞态嫌疑，尚不能单凭源码断言。已仅重跑失败作业，后续实际回执和本批最终SHA CI在[草稿PR198](https://github.com/yaemart/huacompanion-ai/pull/198)核对，不借用PR197绿色结果。
本批仅代码及本机虚构验收，不部署、不开功能、不访问真实R2／邮件／用户库、不改实际env／schema／依赖；不提供平台配置或任意PID操作。公共索引整合者未指定，本任务仅在PR链接独立交接，不争写公共handoff/progress。

任务1收尾协调器和任务2运行时／PG15原生故障验收均已实现。协调器同步quiesce阻止新派发，同一Promise供重复请求等待；观察超时不启动或加速关闭。等待当前任务后再停子进程／网关／store／信号；失败仅阶段名，继续安全收尾但终态failed，快照不可变。
实际Node24.22.1、既有锁定依赖。初始备份专项62/62；新协调器缺失接口RED后5/5 GREEN；完整npm run check退出0：1350/1350，类型／格式与行长通过，lint0错误／439继承警告。无真实服务／数据库输入；后续任务2、fresh复核及精确最终SHA CI按实际记录，不预写通过。原始日志仅本机忽略保存。
closed只证明本进程步骤完成，不代B4配置复位／IAM／现场构建验收；观察超时需故障接手。虚构最小schema及HTTP子进程不当真实Next业务、65迁移、R1或平台30秒耗时证明。三岗、独立复核和东京窗口仍未明确，实际B0继续阻塞。

## 任务2接线与受控验收

原生runner先在旧运行时因缺少随机内部端口契约RED；接线后捕获／上传／挂起三场景GREEN。恢复失败缺少终态回执、关闭失败被当正常退出、数据库清理拒绝未触发接手均先有失败记录，再分别接到同一收尾路径／注入对应故障验证。真实PG15新集群／随机库、父子进程及HTTP、真实advisory锁和dump/tar；capture子进程受控暂停，其余实际dump完成后由内存传输暂停。挂起时重复SIGTERM、stop同Promise、observe仍waitRun、health200/业务503、PG/file锁保留均已验证，之后仅终止自己ChildProcess清理fixture，状态保持inProgress，不假写正常关闭。
六场景和归属错误拒绝测试已退出0：capture/publish正常收尾0，resume-failure备份失败但生命周期closed且退出1，close-failure及db-close-failure为failed并退出1，hung只取得pending后由测试清理。均核PG连接／锁归还、最后成功时间及虚构内容未改；没有真实客户事务写入回滚证明。数据库end拒绝标志为保守粘性失败，需审计后新进程，不自动清除该未知结论。
自检补恢复竞态：在等待业务stop／start期间收到关闭，不能重新ready；独立guard先缺失接口RED后两项GREEN，已接回真实resume。startup等待返回也核closing。第一次任务2check仅有fixture缺少显式setInterval导入的lint错误，已修正；原生阶段检查与finally收尾均保留，没有跳过用例。CI仅在原backup-test镜像增加同一runner步骤，其他检查、镜像目标及上限保留。
最终本地完整npm run check退出0：1352/1352，lint0错误／439继承警告，类型／格式及1267源码文件行长通过；完整备份专项69/69退出0；最终原生6场景及归属拒绝均退出0。11文件范围检查通过，产品src、实际开关、schema／迁移／依赖和公共索引零差异，CI仅新增runner两行。提交后检查、fresh整体复核及最终精确SHA两套CI按实际在PR补录；本地未运行旧真实Next集成／Docker／订阅或CRM脚本，云端隔离结果另列。新fixture与所有失败日志保留本机忽略目录，未上传。

[故障回执与F卡操作说明](../deployments/2026-12-04-trial-backup-fault-closure.md)区分pending、failed与closed。取消不能撤销已提交的远端PUT；本机传输夹具停在首个PUT，并未证明所有远端索引均不变。实际B3继续使用PR197独立读回核验原批次／manifest／index，无法确认则保留未知，不宣布成功或重写指针。B4实际复位、R1恢复、三岗及窗口签认仍独立阻塞，不因本批合并而解除。
