# 价格与预计成本版本隐藏存储小结

2026-12-05东京。[设计](superpowers/specs/2026-12-05-shanghai-version-storage-design.md)、[计划](superpowers/plans/2026-12-05-shanghai-version-storage.md)、[独立交接](handoffs/shanghai-version-storage.md)。

已实核PR203合并main6a9341d并包含b5a3a40，从最新main建立codex/shanghai-version-storage。接续P2a总计划任务3的价格／成本存储缺口，复用已有纯校验、状态和能力基础；不另建账号／权限／报价系统。

本批计划交付两独立隐藏集合、规范化JSON与派生索引投影、历史约束及增量迁移。仅runner随机虚构库验收，没有业务维护服务、原键命令、员工UI或HTTP成功入口；这些由任务4、5后续顺序交付，P2b才接报价快照。

任务1纯存储契约已先目标RED，再通过新旧专项46/46；完整检查、真实PG、整批复核和最终SHA CI按独立交接及PR实际核销，不预记成功。

普通启动／受限站／生产产品开关继续关闭，不部署、不调用真实业务服务、不操作用户库、不自动合并。未确定的主体、责任／退款、材料及经营价格仍待定，不灌历史试卖价。
