# P2a任务4A版本草稿维护交接

2026-12-05东京。[小结](../shanghai-version-commands-summary.md)、[设计](../superpowers/specs/2026-12-05-shanghai-version-commands-design.md)、[计划](../superpowers/plans/2026-12-05-shanghai-version-commands.md)。

## 基线与边界

已读AGENTS、handoff入口、PR204独立交接和多电脑规范，初始status干净，branch-vv本机保存，fetch实核最新main6499315f880152455018d6da97686f272bf4e788含PR204最终6c1fd36；保留linked worktree及其他分支/任务，从main新建codex/shanghai-version-commands。main合并CI47450271291首查运行中，终态另核，不借源SHA绿色。Node24.22.1按.nvmrc，锁未变保留既有依赖；基线check1414/1414退出0，lint0错误/440继承警告。安装版Next guide本会话已读，无新route。

用户已授权核对后明确本批并内联。Task4完整服务/审批/字段读取超400行边界，按本批设计先交create/revise/submit/reject闭环；approve/retire503、正式经营/可售资格与区间、read DTO/UI/P2b后置。产品开关关闭，不部署/真实业务服务/用户库/自动合并，不把fixture状态当真实营业批准。公共索引无整合者不抢写，只独立交接/PR链接。

## 实际验证

任务1缺模块先目标RED，严格封装复用旧parseVersionCommand；complete递归键、每写reason、PG ID、team/actor绑定、256KiB及成本显式主体对，规范化原键稳定。已存记录使用显式read模式校验完整结构/元数据，不套创建状态边，集合写入原规则不变。新旧纯专项42/42、完整check1420/1420，lint0错误/440继承警告，类型/格式/1304文件行长退出0；纯GREEN不代表事务完成，DB后续按实际补。

## 实现裁决及成本

1. Task4A先完成四动作和原子恢复，批准/退役/资质/区间/读取后续：400行内交完整安全边界，不把未确认经营批准落成生效；代价是经营维护可用前仍有顺序批。
2. 每写必填理由且深完整草稿，成本主体成对明确：不静默清空/推断身份；代价是未来编辑器需送完整快照而非稀疏补丁。
3. draft/review允许同team真实待核/暂停候选：只为内部准备，真实引用/动作/范围重核，历史ACK不因暂停换意图；代价是后续approve/新报价必须补当前资格/时段及经营批准门禁，不得借review放行。
4. 不混用能力回执，新事件只存六字段签名结果，私有before/after沿admin-only审计：防跨kind/账号，代价是未来授权历史需专用DTO。

## 环境、迁移及恢复

拟新增catalog-version-events/20261205_110000_catalog_version_events；无依赖/业务env变化，仅runner虚构库执行。新事件非空不得down；空依赖回退只调测试顺序、不改旧迁移。保留旧版本/能力/报价1/2/原回执，结果未知不清键、不猜失败。真实恢复另走批准流程。

原始日志/截图/技能工作区仅本机忽略归档，不上传；长期交接以Git文档、PR及最终精确SHA实际CI回执为准。
