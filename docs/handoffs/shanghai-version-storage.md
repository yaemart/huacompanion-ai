# 价格与预计成本版本隐藏存储交接

2026-12-05东京。[一页小结](../shanghai-version-storage-summary.md)、[设计](../superpowers/specs/2026-12-05-shanghai-version-storage-design.md)、[计划](../superpowers/plans/2026-12-05-shanghai-version-storage.md)。

## 基线及范围

已读AGENTS／handoff入口／前批独立交接／多电脑规范，status初始干净，branch-vv保存本机临时清单，fetch后main6a9341d20e0e85c61c3b3dfc8749295229f3f604；GitHub实核PR203 merged，包含最终源b5a3a40f5e01ccfb5649971f8ea268569cc82ffb。新建codex/shanghai-version-storage，复用既有linked worktree，保留其他分支、任务与忽略归档。main合并CI[47435063540](https://github.com/yaemart/huacompanion-ai/actions/runs/47435063540)首查运行中，后实核同SHA／attempt1 completed-success、4/4作业成功，不借源分支绿色。

Node依.nvmrc24.22.1，锁未变按多电脑规范保留既有依赖；基线完整check1408/1408、lint0错误／440继承警告退出0。安装版Next route guide已读，本批不新增route。

用户授权核对后确定下一批并内联。本批是总计划任务3剩余隐藏价格／成本存储，不包括任务4当前权限、能力与区间重核、版本分配、审计／原键事务，也不包括任务5UI或P2b报价。产品开关继续关闭，不部署、不调用真实业务服务、不操作用户库、不自动合并。公共索引无指定整合者，不抢写handoff/progress，只写独立交接及PR链接。

## 实际进度

任务1缺模块先目标RED，后新存储及旧纯价格／能力／报价专项46/46。规范definition必须来自validateVersionDraft完整输出，深比较拒绝缺字段、伪造派生值与跨kind；未知null与0分开。状态及revision、不可改绑、禁止自审、审核只读和退役保原审核记录均补测试。Task1完整check1414/1414、lint0错误／440继承警告、类型／格式／1296文件行长退出0。第一次typecheck发现测试未收窄price/cost联合类型，仅修正测试断言后完整重跑通过；没有放宽类型。数据库结果后补，不能以纯测试当持久化完成。

任务2已实际生成130行类型，importMap无变化；新集合beforeValidate派生索引，beforeOperation在Payload转换关系对象前拒绝非法ID。两个表及元数据／投影／状态历史约束、RESTRICT外键、NULLS NOT DISTINCT唯一索引与不可删除／TRUNCATE保护已注册。普通业务未挂载，没有正式价格seed。

目标RED为两新表不存在。真实集成另发现安装版create传空originalDoc，改用operation识别创建后GREEN；关系对象会被框架转换，补前置ID边界的真实RED→GREEN。SQL删除必需kind曾因CHECK的NULL语义通过，真实RED后使用IS TRUE，相关负控明确23514，不用SQL语法错误充当业务拒绝。Payload/SQL拒绝均核全表指纹不变。

专用catalog-version-storage最终退出0：两类规范定义／毫秒读回、各员工角色、跨团队主管及匿名普通LocalAPI拒绝、完整状态动作路径、审核只读／退役保历史、并发同版本只一条、未知scenario唯一、0与null、FK保护、空表down/up两次、有PR203能力与原回执的升级／重放、重复migrate与非空down拒绝均通过。生命周期测试用内部Symbol仅构造虚构结构，不代表经营批准或维护权限服务完成。首轮断言结束仍有运行时句柄未退出，只停止已核本批子进程使父runner清理，再沿既有集成模式finally关闭并显式退出后完整重跑退出0。

旧能力空表回退测试仅先卸新版本空依赖再走原序，随后恢复新表；旧迁移文件不改，旧quote1/2及历史指纹随完整modules核销。业务src/scripts当前358行增删，生成类型130行单列，无源码压缩／搬移／上限调整。完整npm run test:crm退出0，随后顺序npm run test:modules退出0；后者在独立子库依次验证旧能力（含旧quote1/2及空表依赖回退）、原键维护、新版本存储，最后原模块。最终候选完整check1414/1414、lint0错误／440继承警告、类型／格式／1300文件行长通过。HTTP对匿名及admin/manager/operations/editor/reviewer逐请求501，四集合共192请求，全表不变。本地test:subscriptions未运行（当前实核.local/demo/state.json不存在），Docker备份/runtime集成未本地运行；云端结果另记。一次fresh整批复核与最终精确SHA CI待按实际核销。

## 一次复核与单轮重要修正

独立fresh评审6a9341d..4267f7d：0严重／4重要／2轻微。四重要均在同一轮真实TDD修正，不做二次复核：

- Payload会先回填旧投影，合法definition-only价格时间／范围、成本未知场景补全曾400 RED；原始输入阶段只比较显式投影，映射共用versionStorageProjection，真实合法修改GREEN、显式矛盾仍400且全表不变。该映射是存储派生函数，不是有权角色读取DTO。
- version/revision字符串曾被Payload parseFloat接受，真实RED；数字及ID在原始阶段校验后，两集合创建／修改数字字符串及尾随文本均400，全表不变。
- SQL主键改号曾在合法草稿修改时通过，真实RED；id加入不可变身份元组，两表在合法修订／退役背景下均23514且原ID仍可定位。补充正向夹具最初漏规范毫秒ISO而400，修正夹具后才核销，不把夹具失败当业务RED或GREEN。
- SQL trim曾接受制表符理由，合法审核背景真实RED；SQL按JS trim空白集合校验，合法审核／退役背景的ASCII与Unicode纯空白均23514，正常理由可用，全表不变。

四项组合guarded专项review-all-green实际退出0。最终业务源码386行增删、生成类型130行单列；修正后完整check1414/1414、lint0错误／440继承警告、类型／格式／1301文件行长退出0；完整npm run test:crm退出0，其后顺序npm run test:modules退出0，四项真实回归随modules再次通过。不借复核前结果。

轻微延期两项：HTTP拒绝正文目前仅核能力标记，未来补独立价格／成本标记；旧审核字段保护已有代码，但当前SQL负控还会被非法effective→effective遮挡，未来补其余合法退役的单独反例。本轮不混入轻微修正。

schema-push-only本地库不具备手写历史触发器／函数及NULLS NOT DISTINCT索引语义；当前DB结论只对运行注册迁移、关闭schema push的PG15成立，不能将普通本地自动建表当验收或放行。

## 实现裁决及成本

1. 隐藏存储与完整维护命令拆批：在400行业务增删上限内完成可独立验收的Task3；代价是经营人员可维护价格前还需要顺序PR，本批不具备营业放行能力。
2. 两个物理表保存规范JSON及派生索引投影：复用纯模型且价格不含成本关系；代价是后续复杂JSON查询必须另做安全投影／迁移，不能开放通用读取。
3. 存储要求完整规范键并禁owner自审：缺值不静默清空、自审例外未获批准；代价是调用者先规范化，单独维护者需独立审核者，当前没有真实业务调用者。

评审明确未评价的边界仍由执行者保留：Task4须补当前认证／角色／团队、正式批准、资质、区间及版本分配、原子审计／原键和COMMIT证据；Task5及P2b须补安全读取／展示／界面及报价快照，代价是本批仍不可运营维护或营业。默认overrideAccess读取、模块Symbol及DB管理员DDL是受信边界，未来禁止直接暴露为账号入口。复杂JSON语义由规范化及未来读取复验负责，直接受信SQL仍可能形成不合法嵌套JSON，未来读取必须闭门。SQL保证以注册迁移为前提，schema-push-only库不算验收；本地／云端／真实环境事实分别核实，不把绿色测试当真实放行。这些未实施范围和信任边界的风险由后续入口逐项补验，不默认为完成。

## 迁移、恢复及未完成

本批新增20261205_090000_catalog_versions及两个隐藏表；仅runner随机虚构库执行。无依赖／业务env变化，不改旧报价／provider／能力行。非空down拒绝，保留旧原键、审计和历史，不猜失败或清表。后续维护授权事务、公开白名单、区间互斥及报价接线均未交付；经营待确认项仍按手册，不填假批准。

原始日志／截图与技能工作区仅本机忽略归档，未上传；长期交接以Git文档、草稿PR及最终精确SHA实际CI回执为准。

草稿[PR204](https://github.com/yaemart/huacompanion-ai/pull/204)已建立；最终源提交、远端一致性与两套CI只在PR按实际SHA核销，不预写成功或借初始纯契约提交的绿色。
