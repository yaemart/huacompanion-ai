# P2b责任报价设计与分批计划交接

2026-12-08（北京时间）。[一页小结](../shanghai-p2b-quotes-summary.md)、[详细设计提案](../superpowers/specs/2026-12-08-shanghai-p2b-quotes-design.md)。

## 前置与分支

- 用户要求先核实PR213合并main CI，通过后才开始P2b详细设计。本轮先只跟踪run1091，待五作业全部完成，再核workflow为completed/success。
- [PR213](https://github.com/yaemart/huacompanion-ai/pull/213)实际merged，源`8124d4a5f87478a87599e3fbbef398e7a9950778`；合并提交`ef265135914c2fcc55e2d57ca4259aa403ad467c`，与源树一致。
- [main CI run47930037039](https://github.com/yaemart/huacompanion-ai/actions/runs/47930037039)为该合并SHA的push运行，实核5/5 success：单测类型、迁移构建集成、CRM、新库modules、订阅及备份/runtime相关步骤成功。不能借源分支CI当本次main终态。
- status起始干净，已读AGENTS、handoff及本任务前批独立交接、多电脑规范，执行branch-vv、fetch；从最新origin/main建立`codex/shanghai-p2b-design`，保留原分支及其他worktree，不修改数据库。

## 本批范围和整合顺序

只创建详细设计／中文小结／本独立交接；补总计划当前入口与公共简短索引由本分支串行整合，保留历史。设计尚待评审，不编写业务代码、迁移或实施计划，不调整门禁，不部署、不开真实服务、不访问用户库。

已核对实际quote-lines／business service、审核指纹及通知、目录版本选项、客户投影／严格确认／原键缓存、锁序、隐藏集合及成本模型。没有假设不存在的transaction文件或客户路由：旧员工写位于`src/server/business/service.ts`，客户业务入口为`src/app/(frontend)/api/business/customer/route.ts`。

## 用户确认与工程提案

用户在本轮明确选择：①保留管理员显式selfReview＋原因的报价自审例外，普通起草人不得自审；②主管明确确认成本未知后可批准发出，未知不得作为0或输出利润。两项仅为报价审核政策，不赋予目录价格自批或真实经营批准。

其余均按设计提案待评审：格式3、原子冻结、case绑定选项、私有引用／成本／回执新表、严格当前生效门槛、独立客户七／八字段协议、同页双槽冻结、271→281→283→272新事务入口及建议六工作包。真实B项仍按经营手册，不编造主体／人员／价格或材料规则。

S01数据库身份不符的独立HTTP反例、S02工作台会话变化浏览器场景、实体手机等仍未实施。PR213新订阅检查是否设为main必需项仍未核：前批连接读取分支保护403，不能写成已设置或无保护。

## 验证与最终回执

本批仅Markdown，所引用代码／测试只读核查。已运行Node24.22.1的npm run check并退出0，1436/1436通过，lint为0错误／440条既有警告，类型、Prettier与1346源码文件行宽通过。随后对一次builder提出的六组分叉作纯文档收口；最终文档格式、相对链接和git diff检查另核，不将旧源码检查当新业务功能验收。不重复本机数据库／浏览器集成，不伪称Q01–Q12已实现或通过。

无运行时环境变量、依赖、schema／迁移或媒体变更；已读安装版Next Route Handler指南供后续路由设计约束。原始日志仅本机临时／忽略目录；最终提交、远端一致性、草稿PR和新文档SHA CI以本任务PR回执及最终消息实核。

## 一次builder检查与收口

独立只读builder提出六组实施前关键分叉，均为工程契约缺口，本轮在设计第14节一次性明确：完整公开合同才落报价、unknown成本保留私有空值行；旧入口281锁内拒绝影响已有格式3的case新写；保留代收开关与受限收款方；新隐藏review-proofs及公开／内部原因分离；WeakMap原生客户来源与同事务Cookie重验；能力语义／主体变化明确另存。另明确系统按staff账号而非自然人识别，双槽冻结只保证本页，双页由服务端一次性及会话核验保护。

这些裁量及代价见设计第14节，不是用户新增经营确认，不冒称不存在的跨页持久未决锁或自然人映射已经实现。两项用户明确政策不变。未派第二轮评审或实施业务代码；设计供用户实质评审，批准后再编写实施计划。最终文档SHA的CI状态只按该次运行记录，不用main或源分支旧绿色替代。

最终补记后7份文档Prettier检查及git diff --check退出0，相对链接对照ef26513无新增失效目标；progress保留基线已有6个历史截图目标缺失。最新fetch仍为main ef26513，无需整合代码；本次仅文档，不重跑未受影响的本机DB／浏览器集成。

## 2026-12-08设计接受及计划接续

用户明确接受P2b设计，并要求先核实PR214 CI终态，通过后编写分批实施计划。起始工作区干净，已读交接／多电脑规范，执行status、branch-vv、fetch及同分支pull --ff-only（已最新）；继续`codex/shanghai-p2b-design`及同一草稿PR214，无叠加PR。上文“待评审／不编实施计划”为上一轮设计形成时的历史状态，本节为当前状态。

先核原设计完整SHA `3d0e4e3f68d829a9df9c0441a3dfcff926eab295`的[push run1092](https://github.com/yaemart/huacompanion-ai/actions/runs/47938056728)及[PR run1093](https://github.com/yaemart/huacompanion-ai/actions/runs/47938149007)，持续等待至两次均completed/success、各5/5作业成功，包含完整CRM及新随机库modules，再编写[分批实施计划](../superpowers/plans/2026-12-08-shanghai-p2b-quotes.md)。此结论只归属原设计SHA，不能作为后续新增计划提交的CI结果。

计划把设计六工作包细化为15个工程验收边界，涵盖纯协议、公开／私有存储、完整锁序及原生Cookie证明、精确引用、原子保存、审核发送、白名单读取、确认、HTTP、员工与客户UI及组合验收。目标350／硬限400业务行；可继续拆分，非15个PR承诺。新增报价专用第六CI作业及ID预留适配器路径均是待实施安排，当前未改CI或产品；后者仅核对锁定依赖源码，必须在B03真实PG验证。已按writing-plans完成自查，未派新评审代理，未勾选实施任务。

计划待用户评审；首批仅B01纯契约，用户合并PR214并实核合并main后再从最新origin/main建`codex/shanghai-p2b-contract`，不在本设计分支累计产品源码。S01/S02、实体手机、真实经营值和目标环境验收继续延期；无环境变量、依赖、数据库／迁移或部署变更。本轮仅文档，不运行无变更的数据库／浏览器集成；本轮check、格式、链接、远端对齐及新SHA CI以以下实际回执补记。

本轮实际验证：Node24.22.1的`npm run check`退出0，1436/1436测试通过、0失败／跳过；lint 0错误／440条既有警告，类型、Prettier及1346源码文件行宽通过。八份变更文档格式及`git diff --check`通过；相对链接无新增失效目标，保留progress原有6个历史截图缺失。提交前再次fetch，origin/main仍为`ef265135914c2fcc55e2d57ca4259aa403ad467c`，没有新增组合冲突。本轮仅Markdown，新计划所列测试及第六CI作业均未实施，不能把1436个旧测试写成新功能验收；计划提交的精确SHA、推送对齐与CI见PR214及最终回执。
