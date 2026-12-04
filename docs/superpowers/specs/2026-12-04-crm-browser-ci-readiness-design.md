# CRM浏览器CI两项遗留收口

用户已授权PR198合并后按计划继续内联实施。本批由实现者判断优先消除PR198实际CI暴露的两个测试竞态，不进入真实B单或新业务；依据[PR198交接](../../handoffs/trial-backup-fault-closure.md)及[PR198最终CI回执](https://github.com/yaemart/huacompanion-ai/pull/198)。

已核实最新main4f13b504ecc78546b9bddc734825f0929d36b5d0包含c5f947e，树相同；合并CI47290021672开始时仍运行，终态另核。工作区干净，复用既有linked worktree，从origin/main新建codex/crm-browser-ci-readiness。Node24.22.1；锁文件未变，按多电脑规范复用既有锁定依赖。基线check1357/1357退出0。

## 默认选择及边界

可选继续重跑、修改业务响应时序、修复测试同步和清理。本批选择最后一种：重跑不能证明根因消除，业务响应时序不应服务测试。此为实现者技术选择，非新增经营决定；用户已明确内联实施，不重复请求执行方式批准。
撤权实际503保持原API响应及数据库零写入断言，只控制测试读取json的完成时点；复用waitUnknownRecovery，保留原正文原键、重载及一次重试断言。Chrome只收尾本测试创建的ChildProcess，先TERM，保留3000ms宽限后仅对自身句柄KILL，必须等close再删自己创建且身份未变化的profile；rm只用有限文件系统重试，仍失败保留错误与目录。没有任意PID工具、异常静默忽略或无限等待后假通过。
整批复核后补齐：先核首轮唯一POST，重载须跨过原performance.timeOrigin且新页数组为空／按钮可用，重试亦以持有原生json证明pending→unknown，不能被旧页通过。删除改为先移入本次0700私有隔离目录，移动后再核原inode再删除隔离位置；若移动边界身份已变，只留资料及报告隔离位置，不覆盖原路径恢复。信号false／throw和子进程error均保留，另有3000ms确认close窗口（不改CI上限）；未确认close就报错留profile，不当停止证明。readiness直接抛原始spawn错误，原断言及清理同时失败保留全部原因。
不改src、业务权限、产品开关、环境变量、依赖、schema、CI检查／上限或共享公共索引。B0/B4现场签认、R1和经营待确认保持；PR198另两轻微项（observe回调及.local前提）仍后置。

## 验收

原生503响应头已到而json未结束时草稿仍pending；释放后等待unknown，正文／键完全相同，reload和重试不重复写。未知结果仍不能当成功。
子进程仍在、仅error／exit未close时不得删profile；KILL后须等close，正常退出清timer，重复close加入同一次清理。替换目录／符号链接不得删其他目录。真实自建子进程和现有真实Chrome／Next／专用随机CRM虚构库回归通过；不碰用户库，不读真实服务。
本地集成沿既有guarded CRM runner，仅在其身份核验的专用crm_owner集群中新建随机测试库，结束只删该库，不停共享集群、不操作其他库；本地不运行缺少demo state的订阅套件，CI结果单列。原始日志与截图仅忽略归档。完整check、相关HTTP回归、一次fresh整批复核和最终SHA两套CI形成回执，不自动合并。
