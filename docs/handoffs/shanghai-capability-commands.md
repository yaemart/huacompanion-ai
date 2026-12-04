# 能力维护授权、事务及原键回执交接

2026-12-04东京。[一页小结](../shanghai-capability-commands-summary.md)、[详细设计](../superpowers/specs/2026-12-04-shanghai-capability-commands-design.md)、[计划](../superpowers/plans/2026-12-04-shanghai-capability-commands.md)。

## 基线及边界

已读AGENTS、handoff入口、PR202独立交接及多电脑规范，执行status／branch-vv／fetch。起始工作区干净，已有linked worktree继续复用，保留旧分支、其他任务和本机忽略归档；从最新origin/main72470f55087692d37ac2f4fcb0fef37a4bb65a8a新建codex/shanghai-capability-commands。GitHub实际核对PR202 merged及包含c84355ad9d402b5866b2a0b70294398bad9db5e4；main合并CI47331480989首查in_progress，后续须核终态，不沿用旧源绿色。

Node依.nvmrc显式24.22.1；锁未变按规范保留既有依赖。基线完整check1402/1402、0错误／440继承警告。安装版Next route guide已读，不新增route。本批由用户授权核对范围后内联，复用总计划任务3，不另搭权限。公共索引未指定整合者，仅独立交接与PR链接，不改handoff/progress历史或抢写顶部。

本批：五动作内部维护、当前权限／范围、锁内事务／审计／回执；不做价格成本版本、UI、普通HTTP成功、新客户资料授权／上传。产品开关保持关闭；不部署、不调用真实业务服务、不操作用户库、不自动合并。真实写验收只使用runner证明归属的新随机虚构库，不新增HTTP放行豁免。

## 进度与实际验证

任务1缺模块先目标RED，后实现parseCapabilityCommand与四字段CapabilityReceipt；原键绑定expectedActorID／teamID，严格动作、版本、draft白名单、数字关系、32KiB及reason界限。字段顺序／时区等价值规范化，不能客户端指定team嵌套／核实字段／可接状态。纯命令与旧能力／目录／报价专项先52/52通过，补原始正文／symbol／JSON null边界后完整check1407/1407实际退出0，lint0错误／440继承警告、类型／格式及源码行长通过；不是服务端身份／事务成功证明。

任务2的回执schema、类型生成、真实PG／HTTP拒绝、并发／撤权／原生logout、原键跨进程恢复、一次fresh复核、最终组合和CI仍按实际追加。不得把本段阶段进度写成已全部完成；本地订阅／Docker是否执行及云端结果分别记录。

## 技术裁决及成本

1. 新建能力专属隐藏回执并复用audit-events，不占用CRM／客户回执或提前建通用价格成本事件；未来统一事件模型需要兼容工作。
2. 默认禁止员工核实自身能力，未获例外时不扩大自核权限；单独维护者需要另一位审核者，未假定David承担业务核实职责。
3. 修订已核实能力即退回draft/paused、保留完整审计且不改绑身份；变更后要重新核实，未来UI须提示可用性暂停。
4. 内部服务复用currentActor／expectedActorID，不另建环境放行系统；未来HTTP调用仍必须原生认证和另批批准的release门禁，不能把内部函数当公网授权层。

## 环境、迁移与恢复

计划新增capability-operations隐藏表及20261204_150000_capability_operations迁移，能力／主体／人员旧表不改行，回执非空不得down，审计不删除，unknown原键不清理。无新依赖／业务env／部署配置。空表回退、模拟旧版升级与完整回归只在本次随机虚构库；实际站点／用户库不迁移、不备份恢复。

原始日志、截图及技能工作区仅本机忽略归档，不上传Git；长期交接以本文、Git提交、PR与最终精确SHA实际CI回执为准。提交前CI尚无终态时只在PR补回执，避免为打勾生成新的未验证SHA。
