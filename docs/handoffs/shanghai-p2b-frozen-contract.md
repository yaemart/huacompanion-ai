# P2b B02a冻结合同与公开指纹交接

2026-12-08（北京时间）。[一页小结](../shanghai-p2b-frozen-contract-summary.md)、[B02计划](../superpowers/plans/2026-12-08-shanghai-p2b-quotes.md)、[已接受设计](../superpowers/specs/2026-12-08-shanghai-p2b-quotes-design.md)。

## 前置、分支与实施范围

用户要求PR215合并main CI终态成功后开始B02。源`fc758388eae828c330cba98825fe79e956a652e9`合并为`c458e8a7eef89c5753e6eccbdde68e090bfa7ec7`，已核包含关系且源／合并树一致。本轮持续跟踪[main CI run1101](https://github.com/yaemart/huacompanion-ai/actions/runs/48060018587)到completed/success、实核5/5成功，含完整CRM及其后新随机库modules，才写入测试和代码。

已读AGENTS、handoff及B01交接、多电脑规范、安装版Next测试／TypeScript指南；起始status干净，执行branch-vv／fetch。按既有根工作区顺序任务方式，从最新origin/main建`codex/shanghai-p2b-frozen-contract`，不改其他分支／worktree。该分支串行整合独立交接、计划拆分说明及公共简短索引，历史保留。

遵守已接受的目标350／硬限400行业务源码预算：B02拆成B02a合同／公开指纹与B02b审核／确认wire／私有摘要两个顺序子批。本次B02a只新增contract纯模块及测试，扩展统一types文件；B02b须用户合并本批且实核main后再开。整体B02尚未完成，没有存储、API、界面、批准或确认入口。

## 公开合同与工程裁量

- `validateQuoteV3Stored`校验完整格式3冻结部分及已存公开指纹；`projectQuoteV3Public`只返回同一白名单合同的全新深层数据，不返回状态／员工／成本／审核原因等envelope元数据；`quoteContractFingerprintV3`供首次冻结前构造摘要，不把客户端旧hash当可信内容。公共SHA256不是授权或经理批准证明。
- Stored/Public仅表示不可变合同，不代表整份Payload行或生命周期状态已验证。允许外层普通数据元信息存在并忽略其值（包括循环私有成本对象），但拒绝外层getter／Symbol／非枚举属性；嵌套公开对象严格拒绝额外字段，坏行整份失败，不flatMap或降级。代价是后续服务须另核状态、授权和private rows。
- 规范编码为JSON数组`["quote-contract-v3",规范不可变对象]`，字段顺序固定；绑定quote/case/revision/schema、行顺序／UUID、金额、原售价安全快照、完整范围、日期、六责任、收款披露、公开调价说明和条款来源／有效期。termsRevision为trim条款文本SHA256；scopeRevision继续P2a固定六值数组编码。黄金指纹`69ff46a6b2c3489969748ffc359afe342ed976e62e3e5a32529ee06de739dc65`由独立字面fixture预先算出。代价是持久化后不得静默改变规范顺序或域。
- scopeSnapshot只保存在priceSnapshot内部，不另存重复拷贝；公开adjustment含原价／最终价／customerNote，公开collection含provider展示主体及customerNote，不含私有reason、主体ID或basisRef。代价是B03／B06及后续协议消费者须沿这些明确形状接线。条款模板来源沿B01的逻辑templateKey及冻结更新时间，不含模板数据库ID。
- 校验全部非负安全整数、总额与逐行积一致、币种／单位／最终单价一致、范围及条款校验和、日期覆盖、精确注册动作、履约与执行类别、收款类别一致、from条件与明确确认；0合法但缺失不能补0。只验已冻结日期间的静态一致性，不应用创建时“未来／未过期”规则，不查当前生效目录，历史报价仍可读。
- 沿B01文本保护拒绝仅不可见内容、NUL及非well-formed UTF-16，保留有效多语言／emoji。公开payment使用判别联合；B01创建意图的QuoteV3Payment轻微类型建议仍保留，不把新类型写成旧意图类型已收窄。

## 测试、复核与未完成

Node24.22.1基线`npm test`1447/1447。先写合同测试并观察目标模块缺失RED，再实现至8/8 GREEN；与B01组合19/19，旧quote-review／customer-confirm-draft／customer-legacy-confirm共18/18通过。首轮typecheck因注册动作数组联合的includes参数推断为never而失败，定位后改some精确比较，不放宽运行时动作集合；完整check首轮1455/1455、0失败／跳过、lint0错误／440条既有警告通过。另按计划补条款模板消费回归和旧1/2固定字节指纹向量，最终check和整批独立复核另按实际补记。

UUID行终止符假设经实测不成立（现有regex已拒绝），未修改B01解析或保留多余调查测试；不把该调查写成产品修正。

本批无新依赖、运行时环境变量、schema／迁移、数据库操作或部署，无DB/API/UI调用者，未运行本机数据库／浏览器集成。Q01／Q03公开边界与历史／旧格式兼容有纯证据；私有摘要、审核集合、员工／客户确认wire及全部运行时事务／权限证据仍待B02b及后续。P2a S01/S02、实体手机、经营值和目标环境延期保留；最终SHA、远端一致性及CI只按本批PR实际结果交接，不借main绿色。

首个提交本机检查：合同专项11/11、与B01组合22/22，旧审核／确认回归18/18；`npm run check`退出0、1458/1458、0失败／跳过，lint0错误／440条既有警告，类型、Prettier及1352源码文件行宽通过。业务增删为contract模块265行＋统一types新增66行＝331行，在350目标内；无压行、搬移或检查豁免。

公开结果一致性自查发现原实现验证后再次读取fingerprint可返回未验证的第二值；先用变化输入的行为反例实测UNVALIDATED_SECOND_VALUE RED，再捕获一次、验证并返回该值，专项及全套GREEN。此修正不改变指纹域／黄金向量。最终独立整批复核、任务完整SHA push/PR CI及远端一致性仍待本批PR实际回执，不把本机绿色当云端终态。

## 一次独立整批复核及最终修正

独立reviewer只读检查`c458e8a..4368fe3`并实跑40/40，通过后指出两个Important：U+3164／U+FFA0等默认可忽略填充字符及U+2800盲文空格可冒充必填披露；变化数组多次length读取可使最终结果与已检查行数不同。分别在冻结与创建入口补四个反例实测RED（缺预期异常／实际0行预期1行），再一次修正：可见内容谓词排除Default_Ignorable_Code_Point及盲文空格，保留有正文的韩文／中文／组合音标及emoji；一次捕获1–30整数长度，按该长度逐项读取数据描述符并解析其value到新数组，不重新读原索引或长度。B01只收紧这两类非法／变化输入，合法JSON意图wire及旧1/2／确认正文不变。

最终合同专项13/13、B01创建13/13、组合26/26，旧审核／确认18/18；`npm run check`退出0，1462/1462、0失败／跳过，lint0错误／440条既有警告，类型／Prettier及1352源码行宽通过。最终业务增删：新contract263＋types66＋B01输入守卫增7删17＝353行，略高于350目标、未超400；无压行、移码或检查豁免。Important全部RED→GREEN并全套GREEN，未派二次评审。

新增Minor延期：进程内非负数仍保留-0，JSON／公开指纹会规范为0，后续消费层可统一正零显示；当前没有UI调用者，不在本修正轮扩展。继承B01支付意图类型的编译期收窄仍延期；公开支付新类型已收窄，不能替代旧意图类型的后续检查。

复核保留项裁量：B02b负责员工／客户wire、旧确认正文固定向量、审核集合和私有摘要，代价是整体B02仍未完成；B04/B08/B10负责事件、通知、reviewReason及成本私有行的实际隔离；B06/B09/B11负责公司别名／代收开关／精确主体能力及退价DB检查；B05/B07/B09/B11/B13–B15负责跨格式竞争、原子保存／提交未知、Cookie／回执／多页恢复。原因是本子批无运行时调用者，代价是纯结构／指纹不证明运行时权限、资格、隐私或并发。当前产品／动作／语言注册表未删除；将来删除须同时提供历史格式3兼容，否则历史校验会关闭。reviewer没有核远端CI或合并，最终任务SHA由执行者实核，合并由用户决定。

[草稿PR216](https://github.com/yaemart/huacompanion-ai/pull/216)承载本子批。修正文档、差异及相对链接另核，无新增失效目标，progress原6个历史截图缺失保留。最终任务完整提交、远端对齐与push/PR CI终态见PR实际回执和最终消息；不借首个提交或main绿色。本节没有声称新SHA已过云端CI。
