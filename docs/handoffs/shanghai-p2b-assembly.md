# P2b B06b 六方责任、付款及完整合同装配交接

## main 门禁

2026-12-11（北京时间）。PR223已合并main `70eb52debc0f09c94f30c9b8a2f47813195f1c82`，包含最终`6c3a849`且文件树一致；[main CI run1143](https://github.com/yaemart/huacompanion-ai/actions/runs/48657201854)工作流completed/success、6/6，CRM主回归和fresh modules均success后，才从最新origin/main建立`codex/shanghai-p2b-assembly`。起始工作区干净，使用既有根工作区，本分支串行整合公共短索引，保留其他worktree和历史。

## 实现及边界

本批接B06a已完成的case选项／精确引用基础，实施B06剩余责任、付款、经理私有成本及语义完整合同装配。全部使用原始完整写事务req，不另开或提交事务，没有报价保存命令、HTTP或UI入口。

- `resolveQuoteCatalogInTransaction`严格解析B01意图，先消费B06a当前原生身份、咨询owner/team、case revision、精确原price/capability/执行主体及其摘要，再在同一req解析责任／付款／成本。返回完整公开业务内容、服务器line UUID及逐行私有引用／成本，不接受客户端快照或推导金额。
- 六方职责独立保留，不按执行方或收款方补其他责任。公司名称来自当前设置；staff/provider名称及当前团队／启用／verified或contracted状态来自真实记录，公开仅kind/name/duty及华伴limitations；内部ID和basisRef另存私有引用。manual只作允许的非执行／非收款责任，staff/manual payee拒绝。
- 沿用旧companyNameKey和格式2历史别名，额外读取格式3华伴承诺名称；新轨保守匹配全半角、大小写、标点和不可见字符。公司别名不能伪装manual或provider。旧报价行为不改，仅导出原有两项纯匹配／读取辅助函数。
- pay-hua／pay-third-party与独立payee类别必须一致；代收须公司payee、当前已核实的同团队provider受益人及allowQuoteCollection=true。对客customerNote和内部reason／basisRef分离；关闭、矛盾、跨团队或失效收款实体均拒绝。
- 运营出现costVersionID（包括null）在目录查询前403；省略时内部固定unknown且不查询成本。经理可显式选同团队原成本，核当前生效、完整窗口、产品／动作／币种／单位／scopeRevision／fulfillment／精确subject/capability及规范元数据；错选、坏行、退役或失效拒绝，不自动换版本或降成unknown。完整预计成本按原分项估算并乘quantity，摘要复用B04的`quote-cost-definition-v3`域。unknown各金额／版本／摘要为null、missing含not-selected；不返回利润或总预计成本。
- 原价、范围、税费及条件来自服务器引用；from必须有显式成交价和适用条件。调整的内部reason与对客customerNote分离，合法零价保留。单价／公开总额／逐行成本／已知成本小计均守安全整数及上限，unknown不能掩盖已知小计溢出。
- 返回的quote尚不包含数据库id、quote revision或最终contractFingerprint：这些由B07在真实ID预留后同一事务生成。本批不填假生产ID、不预留序列；语义合同已齐全，不能将解析返回值直接作为员工／客户DTO。B07只返回安全动作锚点，B08–B11仍须各自动作资格和投影校验。

当前业务增删399行（新模块393、旧辅助导出4、目录re-export1、B02冻结行校验导出1），生成类型／依赖／迁移／环境键均0，未压行或搬移业务规避400硬限。整个B06须本批最终验证后才能闭合，B07尚未开始；用户合并后先核新main CI，再从最新main接B07。

## 实际验证

Node24.22.1，锁定依赖SHA-256 `b1d4602597e5cc06aadaf60e0d060e3b55f1dac1dc627856a9d2c332b32f070a`；基线1478/1478、0失败／跳过。沿用已核相同依赖缓存，未重装或升级依赖。

- entry-red在真实迁移后的隔离库观察到完整装配函数缺失断言；非凭据／准备错误。assembly-green-1及green-2均退出0，覆盖完整合同、原始req／只读拒绝、六方名称及权限、公司伪装、付款矛盾、代收开关及私有投影、经理成本精确绑定、unknown／0、from和金额上限。
- 额外兼容夹具通过已有B03/B04原语、真实预留quote ID持久化合同／引用／unknown成本，全部原触发器启用，随后改公司名验证格式2和3历史别名仍拒绝；这不是B07业务命令。单独对纯resolver比对全表指纹和实际quote序列，均零变更。
- 初轮check只发现旧PriceOption的可空scope静态类型与测试来源联合类型；有效价格投影已由原规范解析器验证，做静态收窄及测试显式判型，未放宽运行时解析。check-2已1478/1478退出0；新增暂停收款方、跨团队和损坏成本边界、成本零值与含unknown的已知小计超限后，check-3已退出0：1478/1478、0失败／跳过，lint零错误／440继承警告，1404源码文件行宽无例外；最新专项（含暂停收款方／跨团队和损坏成本）已退出0，修正后完整quote聚合、完整旧modules（原目录选项／命令、真实HTTP、Chromium1440/390及键盘）和49页production build均已串行退出0。
- 既有B06a的实际双连接撤权／能力暂停两种顺序和四项复核回归均保留；本批不宣称新报价保存／发送／确认并发已验收。

## 一次复核与单轮修正

固定`70eb52d..ac7f54d`一次全新上下文只读复核：0Critical／4Important／1Minor。四项重要问题均保留，十条正式完整入口反例全部观察到目标行为RED，单轮修正后十条GREEN，无第二次复核。

- 复用B02冻结行校验，真正已批准的P2a零宽税费／范围／from条件文字若不兼容B02，受控503且零写／零序列变化，不返回下游无法生成指纹的成功合同。
- 模板分支在原始req核当前启用的实际category键、Global更新时间及included/excluded/terms三项原文。缺失、停用、过期或正文不符409；有效模板和显式manual手改为正例。模板更新原有独立286锁，新读取在完整四锁之后追加286共享锁持有至事务结束，不另开事务。
- 成本显式核validFrom≤服务开始及服务结束严格早于validUntil。可控时钟在正式成本读取时跨过生效点，证明此前漏拒、修正后409，不以“现在生效”替代完整窗口。
- 不可见字符删除后的公司名键再次NFKC规范化；真实重音公司名与含变体选择符的等价分解manual／provider收款名，此前漏拒、修正后409。历史别名与当前候选同算法，旧轨算法不改。

修正后`review-check-2`及`final-check`均1478/1478退出0，十条复核反例GREEN；模板286双连接两序及当前来源拒绝均已在template-races-final专项退出0；修正后最终整套回归／构建也退出0。final-check为1478/1478、0失败／跳过，lint零错误／440条继承警告，1406源码文件行宽无例外。精确SHA双CI以[PR224最终回执](https://github.com/yaemart/huacompanion-ai/pull/224)为准。复核测试的模板字面量和已落库时间类型已收窄，属于测试准备修正，不计额外行为RED。

轻微延期：六方首次并行解析时，同一staff/provider兼任多角色会在缓存填入前重复读取；未发现合同结果变化，本轮不修。前批B06a两个Minor仍保持延期。

最终运行和精确源SHA双CI由执行者核实，不将初稿或静态复核当最终完成。

## 本批裁决及后续

1. 复用已接受设计／计划、手工B06b brief与根工作区，不重复前批；计划工作区保留至B15。代价是接手须读本子批交接和ledger，不把原B01-only历史标题当当前授权。
2. 完整业务内容在B06b冻结，真实quote ID／revision／最终指纹留B07实际分配；代价是本返回类型是内部装配结果，不是可直接保存的完整物理记录或对客DTO。测试的固定ID仅验证纯B02协议，实际存储兼容另用真实序列，生产无假ID。
3. 显式选择无效成本拒绝，unknown仅来自经理显式null／省略或运营合法省略，不偷偷降级。代价是员工须明确重新选择；unknown的逐行审核确认与管理员例外仍由B08实现，不在此处声称审核已完成。

4. template仅表示当前启用模板原文及版本；编辑后须显式manual说明，不伪造“基于模板”的新字段。代价是前台B13编辑后须转换来源；templateKey沿用现有category键，不能传任意不存在的来源。286在四锁后追加共享，旧模板更新只持286，无反向嵌套。

复核未判断范围逐项裁决：Q09旧写封口及竞争留B07/B09/B15，代价是旧入口仍须防护；Q03/Q06普通事件、reviewReason及出口留B08/B10，代价是装配白名单不证明全部出口；Q04/Q05/Q07正常退价、首次确认与原键回放留B09/B11，代价是不能直接复用创建资格；Q10/Q11客户Cookie／跨标签留B11/B14，代价是员工证明不代表客户恢复；Q01/Q02/Q08根身份、原子保存失败／COMMIT未知恢复留B07/B13，代价是语义完整不等于业务成功；伪造运行时typed helper对象不作产品入口，正式链已核B01／native／case／原始req，代价是后续消费者必须走正式入口及验证器；前批错误分类／屏障诊断Minor不在本轮改，代价是继续延期；最终整套／构建／精确双CI执行者负责，代价是静态复核不能代替实测、实机、人员及生产验收。

B07继续原子quote/link/cost/event/receipt与旧send/stage/AI封口；B08审核证明与成本权限；B09/B11区分已发正常退价、原定义变化、首次确认和原键回放，不直接复用当前创建资格；B10出口白名单；B12–B15 HTTP／UI／恢复与全链。S01独立HTTP实际DB身份不符断言、S02、真实业务值／人员／设备和生产验收仍未核销。前批两项Minor（冲突错误归类／竞争测试前置屏障诊断）保持延期。

## 环境与换电脑

无新环境变量、依赖、字段或迁移，生产开关保持关闭。手工迁移库继续`HUA_DEMO_SCHEMA_PUSH=false`；本批仅自有无宿主端口PG15／Node24和自建随机库，不复制.env或真实数据，不碰宿主55443及其他环境。不部署、不真实外发、不自动合并。

原始日志与报告仅忽略目录`.local/b06b-runs/20261211`归档，未上传或入Git。最终CI前fetch成功，main仍70eb52d、组合基线未变化；最终源SHA、双CI、正确upstream对齐和自有容器清理以[PR224最终回执](https://github.com/yaemart/huacompanion-ai/pull/224)为准，不声称其他电脑已同步。
