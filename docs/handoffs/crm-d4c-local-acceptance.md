# D4c 受控本地产品写入验收交接

## 范围、基线与交付位置

用户明确批准先写具体门禁／恢复／标准，再内联实现六步受控本地验收。普通启动、托管测试站和生产的新产品授权／转换保持关闭，不部署、不调用真实业务外部服务、不操作用户库、不自动合并。

PR189已在GitHub实核merged，合并f3a6796e86b77756543a569b72983cf1d587a5ab包含最终源12b721a。从fetch后的origin/main a259d6538631c17294b575e8932ee0453db3144e建codex/crm-d4c-local-acceptance；该main还含PR190独立文档，未覆盖。复用native worktree，保留所有其他任务。交付中再次fetch仍为同一main；最终提交／推送一致性和CI链接以[草稿PR191](https://github.com/yaemart/huacompanion-ai/pull/191)实际回执为准，不将计划提交的CI当实现CI。

[一页中文小结](../crm-d4c-local-acceptance-summary.md)、[设计](../superpowers/specs/2026-12-03-crm-d4c-local-acceptance-design.md)、[计划](../superpowers/plans/2026-12-03-crm-d4c-local-acceptance.md)、[权限证据地图](../crm-d1-release-evidence.md)。公共handoff/progress由明确整合者串行补索引，本批不争写；PR提供独立入口。

## 门禁、权限与恢复

1. 专用scripts/test-crm.mjs customer-access-acceptance先验证既有回环PG15集群，只创建hua_crm_test_32hex随机库及本轮runID归属，白名单环境、正式迁移。产品gate要求local、精确回环URL、isolated／schema push关闭、runID／原源库绑定、实际Payload连接、PG角色／版本／data_directory／数据库comment及.local真实目录UID全部匹配。
2. 默认拒绝；URL或单个开启变量不足放行。任何核验异常false，不缓存；grant／apply／imported revoke在取得全部原业务锁后再次核验。native取得272后核验；同一事务走executeSQL复用其连接，避免额外checkout耗尽池。
3. 现有角色、员工范围、客户能力、私表token、原子事务和回执内核全部复用。咨询不派生权限、企业另一联系人不继承能力、换身份不能读回原键；报价确认不代表到账。现有旧轨确认能力本来独立，不把这次门禁误写成全系统所有写入总开关。
4. 私有Next项目仅复制Git跟踪的允许源码／配置；不复制dotenv／上传文件，仅链接锁定依赖及虚构PG路径。客户端和Next均加载回环preload，禁止非回环socket及fetch重定向，不持有业务服务密钥；原生验证使用预种虚构challenge，不增加取码接口／邮件请求例外。
5. 关闭恢复先停本轮Next，再去验收上下文重启；grant／apply返回503且原回执与业务表不变。运行中撤库归属不缓存；排队期间关闭必须拒绝。许可准入点是取得相关锁后的最终核验，关闭不承诺撤销已通过准入或已提交的请求；未知结果仍用原正文原键核实。
6. runner finally只删除本轮随机库和本进程可证明创建、inode／UID／真实路径一致的私有项目，先将Next日志及清理回执留.local/d4c-runs。不停止共享虚构PG集群，不删peer、源代码、node_modules或历史副本。SIGTERM／INT走幂等shutdown，已信号退出子进程不等过期exit事件；强制断电不据此算验收。

## 已执行的真实验收

- 管理员原生登录、HTTP预检与非空旧账户显式转换、进程重启后原键回执；旧ID／accepted报价和确认事件保持。材料不足仅导入查看，不增加确认能力。
- 新verify HTTP在创建事务初始化native revision1空态；已有账户保持legacy。marker／session真实SQL故障整笔回滚，原挑战重试有效。账户INSERT排队时撤归属503回滚，不能静默变legacy；池仅余创建所需连接仍完成。
- apply／grant／confirm各真实提交200后丢响应；apply／confirm跨Next重启、grant同进程恢复。客户端用既有quoteConfirmationRecovery和持久草稿，重试正文／原键相同、全表无重复，改正文409／换客户404。
- 虚构同企业两联系人能力分离，B无确认能力且不继承A历史；最后view撤销胜／确认胜双向真实281锁队列，按提交顺序返回404或成功。报价换版409后重新同意、旧轨重复零写、退出401、跨团队原键404。
- 普通关闭／trial／production上下文、错实际pool／库归属和运行中关闭均拒绝。主要正负控使用实际PG；真实HTTP未以模拟成功替代。
- 既有D4a配套恢复、D4b旧结构升级、CRM独立来源／字段／附件／分页、桌面1440／390及原生键盘由完整CRM重跑，不把原历史测试当当前通过。

## 一次fresh复核与修正

仅一次整分支fresh只读复核：0严重／5重要／3轻微。信号清理轻微按资源恢复影响升级重要，6项单轮RED→GREEN：

1. 六个真实PG排队场景原来Missing expected rejection；三wrapper取全锁后再查、native查在272后，均503／业务全表不变。
2. 旧账户免邮件例外原可在关闭后发session；事务内重查许可及customer-settings，两个关闭场景503／零业务写，旧轨保留。
3. 未跟踪public私密材料和src路由原被复制；仅跟踪清单后正反控通过，实际@next/env加载源dotenv为0、media不复制。
4. 客户端原307可转发正文；两个回环随机端口真实重定向RED→预加载限制与redirect:error后source1次／target0次，直接回环正控通过，不发外网请求。
5. 原每次完整项目约564MB、历史23份约8.4GB；创建证明／清理／保留日志回执、peer拒绝和部分创建失败自清理通过。历史副本不自动删除，真实runner removed:true回执实核。
6. 原exitCode-only逻辑对已SIGKILL子进程等待超限；实际子进程RED→signalCode检查、幂等close及关闭中不重启GREEN。没有第二轮复核。

完整回归另发现根项目Next构建在4GB堆耗尽，modules未执行；不算通过。只拆identity／环境变量绑定两次尝试仍失败。安装版NFT最小虚构夹具证明resolve('.local')或已赋值绝对目录会当资源递归纳入；实际产品源码追踪回归先RED，再改相对路径元数据／内联路径比较，拆出纯只读identity后GREEN。原next build --webpack实际退出0，82份追踪清单无.local私有路径及备份执行依赖。没有加大堆／超时、删除历史目录或改Next配置。

其他开发期失败保留在本机原日志：旧同步gate断言Promise≠false改await但保持关闭预期；原生Node本地导入缺.ts改显式扩展；HTTP丢响应需读取body以观察已发headers后的断开；池压力初稿遗漏Payload保留连接不是有效死锁证明，校准后对旧实现重新复现，再修正；端口占用用真实EADDRINUSE及每次独立nonce核验。均未跳测或放宽权限。

## 当前验证回执

Node24.22.1，锁定依赖复用，lock未变。最终组合review-check-final实际退出0：1284/1284，lint0错误／439继承警告，type通过、1237源码文件行宽无例外。review-build-final-trace实际退出0，NFT回归通过。

修正后review-crm-final→review-modules-final串行均实际退出0，含D4a／D4b／D4c及既有桌面1440／390／键盘回归；提交后专项及最终SHA的push／pull_request两套CI由推送后PR191补实际回执，PR191补最终SHA、run／attempt、全部8作业、两个订阅步骤及Docker备份结果。不借7f96bb1候选或计划提交CI；本地subscriptions缺.local/demo/state.json未运行，本地Docker备份集成未运行。此前候选完整CRM／modules通过仅为历史，不替代本次新组合。

计划27e81f6已推；Task1 3249808、Task2 7f96bb1分别提交后实际跑专项退出0；复核及构建修正提交态专项结果在PR191后补，不预写未来结果。原始日志、虚构快照和截图仅本机忽略归档，未上传。新运行归档本轮日志与清理回执，源工作区及历史副本保留；不声称另一电脑同步。

## 执行裁量及代价（按形成顺序）

1. 本轮明确批准已覆盖细化后内联，不重复批准；代价严格限制受控runner，云端行为仍需独立范围。
2. 共用既有归属语义并核实实际pool、异步wrapper；代价每次只读查询与接口更新。
3. 预种虚构challenge只验verify／事务；代价真实验证码投递不在本批证明范围。
4. 私有源码项目隔离dotenv和构建输出；代价源码复制／构建时间及本机磁盘。
5. 已接纳native意图在关闭时整笔拒绝、不回退legacy；代价捕获初始意图和事务内重查。
6. 事务内身份查询复用同一实际连接；代价内部TxReq适配，避免额外池等待。
7. 托管／物理／邮件／用户库／生产备份不纳入；代价新源码真实环境另验，PR188旧SHA独立证据不替代。
8. 最终SHA两套CI、订阅、Docker本轮仍必核；代价等待实际结果，本地未跑明确说明。
9. 仅跟踪清单，本任务新增文件显式暂存；代价验收前须明确列入索引，不自动add他人文件。
10. 仅清本进程可证明拥有的项目、先留日志回执；代价旧历史占用由用户另行处理，本轮项目不长期保留。
11. 纯只读identity抽离、运行目录元数据避免构建资源追踪；代价src/scripts增删232，因移动19行共用函数超220软目标12行，仍低400硬限，不压缩／豁免／增加环境开关。

两轻微延期：无p单开关单测不能独立覆盖isolated／schema push／APP_URL逐项条件（主要实际PG正负控已有）；grant跨重启专项未新增，只有同进程真实恢复，apply／confirm跨重启已验。

## 变更与后续

无依赖、schema／迁移或部署配置变化。新增内部HUA_CRM_ACCEPTANCE仅专用runner设置，结合既有runID／源库／cluster多项证据，不是通用开放开关；HUA_CRM_HTTP_RUN仅测试就绪nonce。普通流程不自动初始化既有账户。新纯身份模块与恢复共用同一查询，无归属语义变化。

任何必须项失败继续关闭，不宣称进入受限站就绪。全部技术证据实核并由用户决定合并后，再独立安排指定SHA受限站部署／人工验收、真实邮件、经营主体与服务责任、收退款及敏感材料保管。物理服务器重启、实体手机、生产历史恢复和真实支付另验；不把本批当D1／D3a／D3b／D4完整或正式营业批准。
