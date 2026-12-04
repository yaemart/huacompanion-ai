# 能力维护授权、事务及原键回执交接

2026-12-04东京。[一页小结](../shanghai-capability-commands-summary.md)、[详细设计](../superpowers/specs/2026-12-04-shanghai-capability-commands-design.md)、[计划](../superpowers/plans/2026-12-04-shanghai-capability-commands.md)。

## 基线及边界

已读AGENTS、handoff入口、PR202独立交接及多电脑规范，执行status／branch-vv／fetch。起始工作区干净，已有linked worktree继续复用，保留旧分支、其他任务和本机忽略归档；从最新origin/main72470f55087692d37ac2f4fcb0fef37a4bb65a8a新建codex/shanghai-capability-commands。GitHub实际核对PR202 merged及包含c84355ad9d402b5866b2a0b70294398bad9db5e4；main合并CI[47331480989](https://github.com/yaemart/huacompanion-ai/actions/runs/47331480989)首查in_progress，后实核同SHA／attempt1 completed-success、四作业全部成功，不沿用旧源绿色。

Node依.nvmrc显式24.22.1；锁未变按规范保留既有依赖。基线完整check1402/1402、0错误／440继承警告。安装版Next route guide已读，不新增route。本批由用户授权核对范围后内联，复用总计划任务3，不另搭权限。公共索引未指定整合者，仅独立交接与PR链接，不改handoff/progress历史或抢写顶部。

本批：五动作内部维护、当前权限／范围、锁内事务／审计／回执；不做价格成本版本、UI、普通HTTP成功、新客户资料授权／上传。产品开关保持关闭；不部署、不调用真实业务服务、不操作用户库、不自动合并。真实写验收只使用runner证明归属的新随机虚构库，不新增HTTP放行豁免。

## 进度与实际验证

任务1缺模块先目标RED，后实现parseCapabilityCommand与四字段CapabilityReceipt；原键绑定expectedActorID／teamID，严格动作、版本、draft白名单、数字关系、32KiB及reason界限。字段顺序／时区等价值规范化，不能客户端指定team嵌套／核实字段／可接状态。纯命令与旧能力／目录／报价专项先52/52通过，补原始正文／symbol／JSON null边界后完整check1407/1407实际退出0，lint0错误／440继承警告、类型／格式及源码行长通过；不是服务端身份／事务成功证明。

任务2先在guarded随机库观察“capability operation migration must create the immutable receipt table”的目标RED，再注册capability-operations及新迁移；类型实际生成47行、importMap无变化。回执沿用能力Symbol只准内部创建，普通REST／GraphQL／CRUD／历史拒绝；SQL更新删除及TRUNCATE也拒绝，三关系RESTRICT，非空down保历史。能力、完整before/after审计和签名回执同事务，结果只有四字段。

首轮真实PG已通过五动作、当前角色／team范围、同键并发一次写、异正文409、同原正文换身份403、后续修改后的旧revision回放；审计／回执INSERT的真实SQL故障整体回滚后同键重试；新进程原正文原键读取及坏结果／epoch拒绝。丢应用响应是在实际提交后由测试主动丢弃返回值，不是新增HTTP产品成功，HTTP仅关闭路径验收。匿名内部调用曾实际得到TypeError的RED，补空身份守卫后403 GREEN；没有放宽正常权限。

已实际核验锁等待下角色／team／active变化、当前负责人变更、原生logout272、provider暂停与核实271两序；旧PR202能力行模拟增量升级、空表down/up、重复migrate与非空down指纹通过。顺序modules后实核原生换号、退出两序和重新登录原键恢复通过；additionalRoles获经理能力及撤销后的旧键拒绝通过。资源停用不替换原回执，主体改team后旧范围404，均核全表不变。

真实Next HTTP关闭验收随完整CRM通过：能力及回执两集合、匿名／admin／operations／editor／manager，各自列表／搜索／count／历史／已知和未知ID／创建修改删除逐请求501，正文不泄露依据，全表零写入。fixture由真实内部命令创建回执，不新增HTTP写入口；先完成fixture再拍后续只读基线。

初版重复查询使业务源码超过预算，经类型化共享查询、身份及截止期校验复用收敛至385行；未压缩格式、搬源码或改检查。Payload选择字段自动包含id，按安装版类型删除多余select.id；完整check1407/1407、0错误／440既有警告、类型／格式／1292文件行长已通过。新文件已显式暂存供D4隔离副本git ls-files复制，避免漏文件；没有自动清理其他任务。

新回执FK要求前批空能力表回退测试先回退空回执表，能力up后再up回执；只调虚构测试的依赖顺序，旧迁移文件／旧报价1/2解释不改。正向非零毫秒DB往返在新命令测试补齐；前批原因码、SQL空白依据及日志措辞轻微项仍保留，不冒充全解。

复核前最终组合实测：Node24.22.1完整check1407/1407、lint0错误／440既有警告、typecheck／Prettier／1292源码文件行长通过；完整npm run test:crm退出0，之后顺序npm run test:modules退出0（先旧能力专库，再新命令专库，最后原模块，不污染fixture）。业务src/scripts增删385行、生成类型47行单列，无依赖／业务env变化。本地test:subscriptions未运行（缺.local/demo/state.json），Docker备份／runtime集成未本地运行，不把之后云端成功写成本地通过。复核前结果只作历史，最终修正组合与复核结论见下文；最终SHA CI在PR按实际核销。

最终一次fresh整批复核给出0 Critical、4 Important、1 Minor，重要项在单轮TDD中修正，不再二次复核：

- 完整draft：遗漏可空字段曾被当成清空，纯测试与真实DB先RED；全部可编辑字段必须自有且非undefined，明确null才允许清空，修改拒绝时全表指纹不变。
- 提交持久化：真实延迟约束在COMMIT时失败曾误报成功，RED已复现；现按本次回执ID在事务外独立读回，并核输入／结果签名。回滚返回503且能力／审计／回执均零残留，原键可重试后只写一次。提交已成功但独立读回不可用同样503，属于结果未知，必须保留原正文原键，不能猜未写入。
- 最小读取：真实create/revise过程中曾隐式展开完整staff/provider，观察器先RED；能力／审计／回执写后结果统一depth0，实际查询观察GREEN，不模拟结果。
- 历史不可变：SQL TRUNCATE曾绕过行触发器，真实RED后补语句级不可变触发器，GREEN；旧更新／删除和非空down保护保留。

本轮修正后专项guarded capability-commands退出0，完整check1408/1408、lint0错误／440既有警告、typecheck／格式／1293源码文件行长通过。第一次非提权check因既有本机网关端口测试EPERM失败，按原检查在允许回环端口的执行环境完整重跑退出0，没有删测试或静默跳过。业务src/scripts最终395行增删，生成类型47行单列。最终修正组合的完整npm run test:crm退出0，随后顺序npm run test:modules退出0；新命令真实延迟约束、最小读取、完整draft及TRUNCATE拒绝随modules再次通过。两套集成未并行，全部只删除各自runner拥有的虚构库。

Minor明确延期：beginTransaction初始化失败尚未统一转换503，可能抛适配器错误；本批没有HTTP调用者，后续接口边界需处理。不把这一轻微项混成新增经营裁决。

草稿[PR203](https://github.com/yaemart/huacompanion-ai/pull/203)已建立。最终提交及两套CI只在PR按精确SHA补实际回执，不预写通过或借用初始纯契约提交结果。

## 技术裁决及成本

1. 新建能力专属隐藏回执并复用audit-events，不占用CRM／客户回执或提前建通用价格成本事件；未来统一事件模型需要兼容工作。
2. 默认禁止员工核实自身能力，未获例外时不扩大自核权限；单独维护者需要另一位审核者，未假定David承担业务核实职责。
3. 修订已核实能力即退回draft/paused、保留完整审计且不改绑身份；变更后要重新核实，未来UI须提示可用性暂停。
4. 内部服务复用currentActor／expectedActorID，不另建环境放行系统；未来HTTP调用仍必须原生认证和另批批准的release门禁，不能把内部函数当公网授权层。

## 环境、迁移与恢复

本批新增capability-operations隐藏表及20261204_150000_capability_operations迁移，能力／主体／人员旧表不改行，回执非空不得down，审计不删除，unknown原键不清理。无新依赖／业务env／部署配置。空表回退、模拟旧版升级与完整回归只在本次随机虚构库；实际站点／用户库不迁移、不备份恢复。

原始日志、截图及技能工作区仅本机忽略归档，不上传Git；长期交接以本文、Git提交、PR与最终精确SHA实际CI回执为准。提交前CI尚无终态时只在PR补回执，避免为打勾生成新的未验证SHA。
