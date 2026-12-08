# P2b B01纯契约交接

2026-12-08（北京时间）。[一页中文小结](../shanghai-p2b-contract-summary.md)、[实施计划B01](../superpowers/plans/2026-12-08-shanghai-p2b-quotes.md)、[已接受设计](../superpowers/specs/2026-12-08-shanghai-p2b-quotes-design.md)。

## 前置、分支与范围

用户接受分批计划，明确先核PR214合并main CI，通过后只实施B01。PR214源`94f8fdf36447122f8a2990fb26dc97795064a275`合并为`0585d11c0eb2d191ebbe529750912f259037444e`，包含源且树一致；本轮持续等待[main CI run1096](https://github.com/yaemart/huacompanion-ai/actions/runs/48049520602)至completed/success，实核5/5成功，CRM主回归及其后新随机库modules均成功，才开始代码。

已读AGENTS、公共／独立交接、多电脑规范及安装版Next测试／TypeScript指南；起始status干净，执行branch-vv、fetch。main未另前进，从最新origin/main建立`codex/shanghai-p2b-contract`，按既有根工作区顺序任务方式实施，不改其他分支／worktree。该分支为本轮串行文档整合者，独立文档→计划当前类型归属说明→公共简短索引，保留历史。

仅新增`src/lib/quote-v3-types.ts`、`quote-v3-input.ts`及`tests/quote-v3-input.test.ts`。没有server/cms/API/界面调用者，未开放新格式保存、审核或确认。无新依赖、运行时环境变量、数据库／迁移或部署变更，未访问用户库或真实外发。

## 实现及工程裁量

- `parseQuoteV3Create(input: unknown, now: string)`纯解析固定quote-v3／quote，验证actor/case ID、revision、UUID、完整报价正文、条款来源、行、三类注册动作与语言、窗口、六责任和收款安排，规范UTC毫秒、文本及小写键；创建新对象，不改变／保留输入引用。
- 精确键白名单拒绝来源快照、总额、审核结果、多币种行字段、原型对象、Symbol、访问器、非枚举属性、稀疏／额外属性数组和重复clientLineKey；不执行对象／数组getter。公司／已登记人员实体不接受客户端名称覆盖；manual不能作执行／收款方，staff不能作收款方。
- 显式成本引用可缺省或null，0拒绝；调整单价0合法，须独立reason及customerNote。每单位／数量及已明确调整项总额下界受限；没有可信原价时不返回或伪造总额，完整总价、单位币种／主体／能力引用和运营成本字段403留B06/B07按原生权限核验。语法通过不是可售资格。
- 本批精确化意图形状：主体kind/id或manual name＋basisRef/duty，华伴承诺另含limitations；收款含第三方费用／押金说明及可空collection（provider beneficiary/reason/customerNote）；manual条款须note，template须templateKey/sourceUpdatedAt。不填写真实经营事实；代价是后续消费者须沿该wire接线。
- 业务源码385行，超过350目标但在400硬限内；未压行、搬移或放宽检查。若再发布全部未来存储／审核／确认类型会超限，因此本批只发布创建／共享类型，其余仍由同一types文件在B02–B05消费时补齐；计划已明确归属调整。代价是后续须补类型及衔接验收，不得当这些未来契约已完成。

## 测试与待验

基线Node24.22.1 `npm test` 1436/1436通过。先写9项新测试，首次运行目标模块缺失而RED，确认是计划新增路径而非运行环境准备失败；实现后专项9/9 GREEN，相关`business.test.ts`／`quote-lines.test.ts`／`catalog-pricing.test.ts`共29/29通过。首次完整`npm run check`退出0，1445/1445、0失败／跳过；类型收窄与最终文档后的最终check、一次独立整批复核及最终SHA CI另按实际补记。

没有DB/API/UI接线，相关验收为上述纯行为测试，未运行本机数据库／浏览器集成，不把CI旧系统集成当格式3全链证据。B02–B15、P2a S01/S02、实体手机、经营值和目标环境验收仍未完成；后续按用户合并本批、精确main验证后再从最新main顺序开批，不自动实施B02。

最终类型收窄后再次运行`npm run check`退出0：1445/1445、0失败／跳过，lint 0错误／440条既有警告，类型、Prettier及1349源码文件行宽通过。纯创建专项9/9及三组旧回归29/29均实跑。提交前fetch仍为main `0585d11`。最终独立复核及精确任务SHA CI尚待本批PR记录，不据main绿色推断。

## 一次独立整批复核及修正

复核范围`0585d11..781a6fd`，独立只读reviewer实跑新增9项及旧回归29项、38/38通过；发现两项Important：仅不可见字符可满足责任必填，NUL及未配对UTF-16可穿过纯解析。根因为共用text只做trim／长度检查。先新增两项测试实测Missing expected exception RED，再一次修正text：必须含控制／分隔／组合标记以外的实质字符，拒绝NUL和非well-formed字符串；保留含实质文字的中文／阿拉伯文／印地文、组合音标和合法emoji／连接符，不删除或替换正文。

修正后新专项11/11、旧回归29/29，最终`npm run check`退出0、1447/1447、0失败／跳过；lint仍为0错误／440条既有警告、类型／格式／1349源码行宽通过。业务源码最终385行，仍未超400。重要项均已RED→GREEN及全套GREEN，无二次评审。一个Minor延期：QuoteV3Payment类型尚可表达kind/collection矛盾组合，运行时已拒绝，后续消费批可收窄为判别联合；成本是直接构造该类型的后续代码暂不能仅靠编译器发现矛盾。

复核保留项裁量：①真实价格／成本／币种单位／主体能力、整单金额和运营成本403按B06/B07可信上下文核验；②跨原有效期／服务窗口的原键恢复在B05/B07先读回执，不能重跑创建校验；③私有存储／投影／证明／事件，以及旧入口竞争、目录变化、Cookie及多页恢复按B02–B15；④HTTP实际字节、展开体积和字段反馈按B12/UI。原因均为B01没有相应调用者或原生上下文，代价是语法成功仍可能被后续拒绝，后续必须补对应测试，不能宣称B01证明运行时隐私／并发或全链可用。reviewer没有验DB／浏览器／云端CI；本批无DB/UI改动，最终任务SHA CI由交接者独立核。

草稿[PR215](https://github.com/yaemart/huacompanion-ai/pull/215)已建立；本节形成时最终修正提交尚待push/PR CI终态，最终完整提交与远端一致性及CI运行见PR回执和最终消息，不借main或首个任务提交绿色。变更文档相对链接无新增失效目标，progress原6个历史截图缺失保留。已明确保留其他任务分支及worktree，不清理它们。
