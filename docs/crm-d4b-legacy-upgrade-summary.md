# D4b 旧结构恢复与迁移兼容小结

实核PR187已合并b7a381c（含a0ba059），从最新main建立codex/crm-d4b-legacy-upgrade，复用native隔离worktree；[草稿PR189](https://github.com/yaemart/huacompanion-ai/pull/189)。本批仅D4 Step3旧结构恢复迁移部分，不开放产品功能。

真正执行63个A1前登记迁移建立空源旧结构，四张新授权私表和两张通知／事件表的新目标列均不存在；以虚构旧账户、旧授权、已确认报价和历史原键、通知及私图构建快照，不先全迁移再down。复用D4a配套恢复后，目标仍旧结构、全部表与媒体一致，源不升级。

目标新进程通过Payload正式migrate执行全登记迁移。真实A1 up后division-by-zero验证整事务及记录回滚；通知迁移同样故障时A1可保留为空，通知列／记录回滚。恢复后补齐全迁移、重复迁移零写，新Payload进程旧报价ID／已确认历史／原键duplicate、旁观者404和私图模型/hash均验证，旧表原列指纹、源及原归档不变。旧账户不自动转换，新私表为空。

共享只读入口assertRestoreRunner复用PG15／crm_owner／集群／父runID核验，D4b使用emptySource=true完整目录判空；类型占用且无表的源原先被接受RED，修正后在Payload前拒绝。迁移前缀缺／重复／错序边界同样拒绝。新增mode纳入完整CRM，其他模式默认全迁移不变。

当前实际：Node24.22.1，check1272/1272、lint0错误／439继承警告、类型和1211源码文件行宽通过；新专项及D4a回归已退出0。完整CRM与modules均实际退出0；提交后专项、一次fresh整分支复核与最终SHA两套CI按[独立交接](handoffs/crm-d4b-legacy-upgrade.md)及PR189实际回执收尾，不预填成功。当前src／scripts增删50行，目标180／硬限400内，无压缩或豁免。

裁量依次：本批不做产品转换／初始化，代价D4未完成；迁移前缀重建虚构快照，代价不代表真实历史生产备份；共用D4a入口guard，代价需回归旧mode；只写独立交接，代价公共索引待整合；新增emptySource可选布尔保护，代价共享内部接口增选项、D4a默认false保持既有源流程。

产品literal false，不部署／真实服务／用户库／资源创建／自动合并。无业务src、依赖、部署env或schema／迁移定义变化，复用既有父子内部runID。管理员产品预检→应用→重启→回执、新账户初始化、真实产品成功／丢响应／并发以及媒体HTTP／物理重启仍后置。本地subscriptions缺demo state、Docker备份未运行；云端最终结果须独立实核。原始日志与虚构归档仅本机.local忽略保存，未上传，保留worktree及其他任务。
