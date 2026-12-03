# D4a 关闭状态配套恢复小结

已实际核实PR186合并98b5201（含4f30688），从最新main建立codex/crm-d4a-isolated-restore，复用原生隔离worktree。草稿[PR187](https://github.com/yaemart/huacompanion-ai/pull/187)。本批执行原D4 Step1–2，不改开关或账号初始化。

新增guarded恢复mode：只接受本轮标记的不同随机库、PG15／crm_owner／同一已核实集群、全新空目标和私有目录。数据库与媒体配套归档，库存和pg_dump共用导出的只读快照，防止A→B→A期间取到中间状态；归档／dump／媒体hash、真实路径、目录归属、进程内proof和调用时冻结的参数全部通过后才写目标。pg_restore只读校验后的Buffer输入，单事务恢复，不覆盖源或已有目标。复用原库存／哈希／私有子进程，未建立另一套R2系统。

真实PG专项和12项纯测已退出0：缺文件、错hash、篡改及重算manifest、假proof、错误本轮归属、非空目标、目录／文件symlink和异步参数变更均有反例；完整恢复全表和媒体一致，独立新Payload进程仍保留旧报价ID／确认历史、view-only无确认权、旁观账户无业务及私有图hash，读取不写。仅本轮虚构数据，无真实客户材料。

当前check1263/1263，lint0／439、类型和1206文件行宽通过，完整CRM和modules均退出0；提交后专项、一次fresh复核和最终SHA CI按[独立交接](handoffs/crm-d4a-isolated-restore.md)及PR187实际回执收尾，不预填通过。当前本批src／scripts227行，目标220略超、硬限400内，无压缩或豁免。

[D1放行证据地图](crm-d1-release-evidence.md)覆盖13项P矩阵并区分既有测试与未完成门槛。当前结构中的旧轨账户不是A1前旧结构升级；产品写成功／丢响应／并发和新账户初始化仍后续D4。literal false，不部署、真实服务、用户库、资源创建或自动合并。无依赖／实际env／schema变化。

裁量及代价按发生顺序：

1. 按原计划先做D4a关闭状态恢复；代价旧结构升级及真正放行另批。
2. 复用既有库存／哈希／进程，媒体逐文件和进程内proof；代价不是跨进程任意历史归档或生产恢复工具。
3. 仅独立交接和PR链接；代价公共索引由后续明确整合者补。
4. 给原runPrivate增加可选受限Buffer输入，原无input分支不变；代价共享工具必须跑原备份回归，CI不再挂载宿主归档。

本地subscriptions缺demo state未运行，本地Docker未运行；最终云端订阅、备份及CI客户端路径须实核。归档／日志仅.local/d4a及.local/crm-access-restore-*本机忽略保留，不上传。保留当前worktree及其他任务。
