# P2b B06a 服务单选项与精确引用基础交接

## main 合并门禁

2026-12-10（北京时间）。PR222合并main `5d2b683d9228937aa29057cb3e2eceb1104fbfd6`，包含B05b最终`77299d1`且文件树一致；[main CI run1138](https://github.com/yaemart/huacompanion-ai/actions/runs/48551635378)工作流completed/success、6/6，CRM主回归及fresh modules步骤均success后，才从最新origin/main建立`codex/shanghai-p2b-options`。起始工作区干净，使用既有根工作区，本分支串行整合公共短索引，其他分支／worktree保留。

## 批次边界与实现

按[已接受计划](../superpowers/plans/2026-12-08-shanghai-p2b-quotes.md)每批业务增删400行硬限拆分：本批B06a交付服务单安全选项、原引用基础；B06b接六方责任、收款／代收、经理私有成本与完整`resolveQuoteCatalogInTransaction`装配。B06整体仍未完成，B07未开始。本批没有保存报价、HTTP或UI入口。

- `quoteCatalogOptions`自开271→281→283→272完整共享只读事务；当前原生员工身份、服务单关联咨询的当前owner/team及revision通过后才查询目录。运营仅本人咨询，经理本团队，管理员须明确打开具体case。拒绝任意teamID和未知字段；选项仅公开价格安全字段、能力ID及执行主体公开身份／名称，不含成本ID／摘要／计数或核实依据等内部资料。
- case范围证明为私有WeakMap登记、绑定同一Payload和原始req的冻结对象。复制范围或req、失效req、独立旧事务及只读req写解析均不成立；未来消费者必须复用原始完整事务。
- 当前价格须已生效且覆盖预约区间，结束严格早于validUntil；未来才生效的价格在新轨不可选，旧经理目录的未来区间行为保留。重叠、坏记录和查询截断均关闭。能力按原团队／动作／城市／语言／窗口、当前主体／负责人／核实人和替补资格验证，不能因另一条能力可用而换原引用。
- `resolveQuoteCatalogReferencesInTransaction`是明确收窄的引用基础接口：严格解析完整CreateIntent，在既有完整写事务内重核当前case、每行所选price/capability及执行主体；返回价格安全字段、scopeRevision和内部引用。定义摘要按规范字段顺序计算，能力摘要绑定原能力语义、替补语义及双方主体ID／名称。可与同形原解析结果比较：目录定义摘要不同503，主体／能力语义等绑定变化409。解析自身不持久化。运营出现costVersionID（包括null）在目录查询前403。
- 此接口不装配完整冻结合同，不解析经理成本／六方责任／付款，不计算调价和总额；不得直接用于报价保存或首次确认。B06b须在同一req完成剩余规则；B09/B11须区分已发正常退价和原定义被改，不能把本批“当前创建可选”规则直接当历史确认规则。
- 新增隔离`quote-snapshot-options`并注册到既有quote-snapshot聚合；默认CRM/modules及旧目录服务权限不改。业务增删当前385行（catalog380、runner5），生成类型／依赖／迁移均0；未压行、搬移业务或放宽检查。

## 实际验证

- Node24.22.1，锁定依赖SHA-256 `b1d4602597e5cc06aadaf60e0d060e3b55f1dac1dc627856a9d2c332b32f070a`。基线单元1478/1478、0失败／跳过。
- options-entry-red及reference-helper-red均观察到真实缺服务断言；不是凭据、沙箱或复制遗漏。实现后options、exact-reference及races首轮均退出0：当前身份／case范围、拒绝前零目录查询／零写、未来价格兼容对照、独占结束、重叠／坏记录／截断、原能力／重核／替补／主体／名称绑定、已退原价拒绝。
- 真实双连接：原生员工停用及正常能力pause命令，writer-first与shared-reader-first共四种顺序；通过pg_locks及pg_blocking_pids确认具体阻塞，不靠sleep。先修改则读取当前状态，先读则修改等共享事务结束；后续查询正确拒绝／隐藏已暂停能力，查询无新增写入。
- 初轮check的单元回环监听因沙箱EPERM中断，已改在授权回环环境重跑；新测试类型准备问题单独修正，不计产品RED。check-3已退出0：1478/1478、0失败／跳过，lint零错误／440条继承警告，1395源码文件行宽无例外；最新原始scope／req复制、已结束req、成本字段预拒绝测试亦随专项退出0。聚合、旧目录选项／命令已退出0；完整modules／构建、独立复核及精确最终SHA两次CI尚待最终回执，不能据此宣称全部完成。

首轮完整modules构建读到容器中修复前的测试类型副本而中断（两条Promise联合类型错误），不计行为RED；同步当前测试后，最新专项已通过，完整modules／build串行重跑中。

## 裁决与后续责任

1. 复用同一已接受设计／计划、手工B06 brief及根工作区，不重做已完成B01–B05。计划解析器只识别Task标题，B06标题沿既有手工提取；代价是接手者须读本独立子批交接。整个计划工作区保留至B15。
2. 测得选项和引用基础385行后按工程边界拆B06a／B06b；不把未实现部分包装成完整resolver。代价是全B06及B07继续等待本批用户合并、新main CI终态和最新main新分支；完整六方／付款／成本仍是必做项。
3. 不调用会另开事务的旧catalogVersionOptions；复用纯价格／能力规则，追加新轨当前生效限制。代价是新轨独立范围授权和查询边界必须持续回归，旧轨不能承接新case授权。
4. 原引用基础输出只供受支持的内部同req消费者，不是任意服务端代码／另建连接的沙箱；原比较结果须由服务器可信存储／解析产生。代价是后续B06b/B07不能接受客户端传入的快照、原摘要或推导金额作为可信结果。

完整后续：B06b收款主体仅当前已核实provider／公司、公司别名与不可见字符防冒充、allowQuoteCollection、六方名称及来源、经理显式选成本及unknown；B07保存／旧send-stage-AI封口，B08审核与私有投影，B09发出及历史资格，B10外发白名单，B11真实Cookie确认及正常退价规则，B12–B15 HTTP／UI／恢复／全链验收。S01独立HTTP实际DB身份不符断言、S02及真实人员／设备业务值仍未核销。

## 环境与换电脑

无新环境键、集合字段、生成类型、依赖或数据库迁移。既有目的flag仅隔离runner启用，生产继续关闭；手工迁移模式保持`HUA_DEMO_SCHEMA_PUSH=false`。只用本批无宿主端口PG15／Node24和自建随机库，不复制.env/.git/.local，不碰宿主55443或其他worktree数据库。不部署、不真实外发、不自动合并。原始报告位于忽略目录`.local/b06-runs/20261210`，未上传或入Git。

开发结束仍须提交／推送、fetch后核HEAD与正确origin分支及upstream一致；最终精确SHA、PR、两次CI及自有容器清理以本次最终PR回执为准，不声称其他电脑已同步。
