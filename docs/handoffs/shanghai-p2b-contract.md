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
- 业务源码379行，超过350目标但在400硬限内；未压行、搬移或放宽检查。若再发布全部未来存储／审核／确认类型会超限，因此本批只发布创建／共享类型，其余仍由同一types文件在B02–B05消费时补齐；计划已明确归属调整。代价是后续须补类型及衔接验收，不得当这些未来契约已完成。

## 测试与待验

基线Node24.22.1 `npm test` 1436/1436通过。先写9项新测试，首次运行目标模块缺失而RED，确认是计划新增路径而非运行环境准备失败；实现后专项9/9 GREEN，相关`business.test.ts`／`quote-lines.test.ts`／`catalog-pricing.test.ts`共29/29通过。首次完整`npm run check`退出0，1445/1445、0失败／跳过；类型收窄与最终文档后的最终check、一次独立整批复核及最终SHA CI另按实际补记。

没有DB/API/UI接线，相关验收为上述纯行为测试，未运行本机数据库／浏览器集成，不把CI旧系统集成当格式3全链证据。B02–B15、P2a S01/S02、实体手机、经营值和目标环境验收仍未完成；后续按用户合并本批、精确main验证后再从最新main顺序开批，不自动实施B02。

最终类型收窄后再次运行`npm run check`退出0：1445/1445、0失败／跳过，lint 0错误／440条既有警告，类型、Prettier及1349源码文件行宽通过。纯创建专项9/9及三组旧回归29/29均实跑。提交前fetch仍为main `0585d11`。最终独立复核及精确任务SHA CI尚待本批PR记录，不据main绿色推断。
