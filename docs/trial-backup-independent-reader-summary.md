# B0/B3独立读取工具中文小结

2026-12-04东京。PR196已实核合并；新分支codex/trial-backup-independent-reader基于main c20be75。
[交接及实际验证](handoffs/trial-backup-independent-reader.md)、[使用说明](deployments/2026-12-04-trial-backup-reader.md)、[计划](superpowers/plans/2026-12-04-trial-backup-independent-reader.md)。

本批把已合并协议的B0/B3读取实现为固定CLI：批准记录先绑定账户及桶，B3逐个校验实际载荷字节与SHA、固定源／批次／时间并首尾重读元数据。B0只有明确NoSuchKey+404可记旧指针不存在；旧轻量检查入口保留。
一次fresh整体复核0 Critical／4 Important／1 Minor，四项重要问题均单轮RED→GREEN：SDK解析前约束错误流与异常范围／长度；失败保留原选batch及摘要且非零退出；批准JSON拒重复字段；FIFO非阻塞拒绝。轻微延期为导出core的operationID／previousBatch隐式转换，当前CLI已有前置校验。
最终本地完整check退出0：1345/1345、lint0错误／439继承警告、类型／格式及1262源码行长通过；备份专项62/62；13文件／11相对链接核对通过，脚本新增474／删除19行。SDK用真实客户端及无网络内存transport，旧网关只用随机回环端口；沙箱EPERM、类型与finally控制流修正均完整记录，没有跳过测试。没有本地真实R2／PG／有效恢复包验收。
main c20be75的CI47262591386已实际核实四作业及订阅步骤成功；本批最终推送、精确SHA两套CI及关键步骤在[草稿PR197](https://github.com/yaemart/huacompanion-ai/pull/197)按实际回执收口，不自动合并。源初版绿色不代替修正后提交。
未部署、未改实际env／数据库／依赖，产品开关关闭，未调用真实服务或操作用户库。载荷仅内存核验，因此没有R1落盘输入；故障收尾和R1恢复入口尚待顺序交付，三岗／窗口仍待明确，B0不放行。
