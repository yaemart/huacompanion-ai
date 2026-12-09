# P2b B04a 私有成本快照与提交完整性交接

## 基线、范围与合并顺序

2026-12-09（北京时间），用户告知PR218已合并。已核合并main `49b7c498cf89c66fb9b2acabad4e3c314671e0f8`包含源提交`4f701ea`且树相同；[main CI run1116](https://github.com/yaemart/huacompanion-ai/actions/runs/48286638355)总流程completed/success、6/6作业成功，含CRM主套件后新库modules，才从最新origin/main创建`codex/shanghai-p2b-cost-storage`。

沿已接受计划的私有成本／证明回执边界拆B04。本批只交付B04a：成本快照及quote/link/cost提交完整性；B04b审核证明／回执仍待本批经用户合并、main CI通过后接续。整体B04及P2b未完成，不开放有权业务命令或HTTP/UI。根工作区按既有偏好使用新任务分支，保留其他分支和worktree；本分支是公共索引串行整合者。

## 实现与裁量

- 新隐藏`service-quote-cost-snapshots`逐quote＋lineId唯一，quote和原costVersion均RESTRICT，quote＋lineId复合外键绑定目录引用。快照保存规范complete/unknown、币种、单位、范围、场景、原版本及摘要、单位／行成本、缺项；完整成本冻结原分项定义。旧`service-quote-line-costs`及旧成本字段解释不变。
- unknown必须有真实私有行，原版本／定义／摘要／场景／金额为null，missing非空；已知零合法但必须对应真实完整零成本定义。受信服务复用B02b严格bundle规范；即使unknown，也须以同一req重读已存引用，团队及完整私有reference一致。完整成本另核实际原定义、团队、产品动作、币种、单位、scope、执行场景／主体／能力及独立估算金额。SQL再次绑定相同行和原定义并计算分项成本，未知分项不返回0。
- 定义摘要约定为SHA256的`JSON.stringify(["quote-cost-definition-v3", normalizedDefinition])`，不含可正常变化的state/revision。SQL按JS规范定义固定键顺序和紧凑JSON编码重建同域，独立核精确摘要；不是把jsonb::text当JS字节。数值1.0／负零规范化，转义、中文及emoji有正例。B06须复用该域、在原事务重新核来源及当前资格／有效期；当前存储不把draft或历史版本当可用报价资格。
- SQL延迟约束在事务末检查每个公开lineId恰有引用及成本行，行数完全一致；存在unknown也不能掩盖已知小计超1,000,000,000最小货币单位上限（人民币1,000万元）。所有行使用同一req／外层事务，存储方法不自开或提交事务。普通LocalAPI、选择字段、去重、关系深度及历史均拒绝；REST各方法由实际Payload handler返回501（安装版`endpoints:false`语义），GraphQL关闭。
- 成本行只可追加；主键／目标／来源／正文不可改，DELETE／TRUNCATE拒绝。真实迁移`20261209_110000_quote_v3_cost_storage`在DDL前锁表扫描：前版已有格式3而没有必需成本时明确23514拒绝，保留数据等前向修复，不编unknown、不填0、不删除历史。已有格式3时down同样拒绝。
- 重要安装版行为：Payload/Drizzle的事务完成promise会吞掉延迟COMMIT错误，不能以`p.db.commitTransaction()`返回断言持久化成功。本批测试在适配器提交前执行`SET CONSTRAINTS ALL IMMEDIATE`，另用独立node-postgres连接实际COMMIT验证23514及全表零写。B05必须实现约束预检及提交后独立回执读回／未知分类，不能直接复用旧事务封装作为完整格式3成功证明；旧accessTransaction没有改动。
- B03前版存储测试会先在空库撤销本批迁移，专门表征旧schema，然后以已提交虚构格式3验证升级拒绝；本批current-schema套件独立证明完整同事务提交。旧目录／能力迁移回归按cost→public→旧父表的逆序down、正序up，不使用CASCADE绕开依赖。
- 扩展专用aggregate，并按原计划统一CI为`quote-snapshots`／`Quote snapshots isolated PostgreSQL regression`／30分钟；现有五作业保留，总计六项。必需检查配置须有管理权限者使用实际新名称核对，未声称已配置分支保护。

## 验证记录

Node24.22.1，基线1478/1478通过。首个真实RED为已成功执行全部旧迁移后缺私有成本表；准备失败不计RED。真实PG15专项覆盖：

- 空库up、旧数据指纹、重复up/down；已提交前版格式3缺成本时升级重复拒绝且全表指纹不变。
- 缺引用／缺成本、原生COMMIT拒绝半条；unknown、835/1670完整成本、真实已知零正例。
- API和独立SQL拒绝未知当0、错误行／团队／币种／单位／scope／主体／产品／原定义及金额；先构造实际存在的目标，避免唯一性掩盖。unknown第三行不能掩盖已知小计溢出。
- 通用LocalAPI／REST／历史／选择／关系、不可改键与来源、DELETE／TRUNCATE／非空down拒绝，全表指纹零写；旧报价成本1234读回不变。成本单变量改变私有摘要而公开指纹保持，核销B02b留B04的补强项。

统一复核修正后，实际`npm run check`退出0，1478/1478、0失败／跳过，lint0错误／既有440警告，1370源码文件行宽无例外；aggregate退出0，完整旧modules（含目录HTTP／浏览器）重新退出0，随机库均由runner清理。最终组合生产build也退出0、49页；此前自动权限审批超时未启动构建，按工具允许重试一次后实际成功，不将超时记为测试失败或假定动作不安全。业务增删由`git diff --numstat`按src/scripts/.github求和：初版281、逻辑修正后336，最终按每行一条语句展开迁移函数后364，超350目标14、低于400硬限；生成类型41另列。早期PR描述及本机ledger曾人工误记301，现按真实diff核正，没有压行或检查豁免。最后展开仅改SQL空白，非空白序列与fdd09d8逐字相同；展开后的完整check再次1478/1478退出0、真实aggregate也再次退出0，旧modules／build覆盖同一SQL语义，最终精确SHA云CI仍必须通过。

仅一次独立整分支复核：0 Critical、4 Important。固定569de1e的push run1117在已迁移库local:init自动schema push试图删除复合FK依赖的唯一约束，实际2BP01 RED；本批将迁移CI全作业设为HUA_DEMO_SCHEMA_PUSH=false，追加相同受控配置下管理员初始化／二次启动的pg_catalog及全表指纹检查，保留CHECK、RESTRICT复合FK和三个延迟触发器，随后同库验证正常整笔与原生COMMIT拒绝半条。受控迁移库的自动schema push不列入支持路径，本机必须在迁移前及每次启动前设置false；漏设仍可能启动失败或破坏手工约束，不能把这种模式当已兼容。本批不为通用schema同步器实现手工SQL对象重写，不使用CASCADE或放宽外键。

另外三项Important各自先观察13个原生SQL负控RED，再统一修正：精确摘要／costVersion JSON数字类型／unknown缺项类型、代码长度及唯一性；分项必须具备供应商金额和明确说明，人工分钟／费率及费用为有效范围整数，说明按UTF16长度和规范首尾校验。缺陷来源是在前版已有SQL守卫下真实能保存的draft，不禁用触发器；后续冻结一律拒绝。对应13个负控及JSONB键序／小数表示／Unicode正例均GREEN，完整check和旧modules已重跑。没有二次复核。

复核的溢出日志“原生COMMIT”及货币单位文案重评为验收证据／金额契约准确性问题并修正；溢出实际在SET CONSTRAINTS ALL IMMEDIATE拒绝，只有缺行用例另有真正原生COMMIT。导出的成本定义helper依赖唯一调用者事先核会话，当前无外部可达路径，作为Minor延期；后续消费方必须继续守住内部调用边界。

精确最终SHA push/PR CI仍须交付前核到总流程及各六作业终态；初版失败不得忽略，也不能借旧SHA绿色。PR回执保留不可变最终SHA及两条最终CI链接，避免补状态循环制造新待验证提交。

[草稿PR219](https://github.com/yaemart/huacompanion-ai/pull/219)面向main，合并仍由用户决定。最终SHA和推送对齐、六作业云CI终态在PR回执及最终消息核实；源码本机验证完成不等于云CI已通过。已成功fetch后main仍49b7c49；此前一次SSL失败的读取没有当作fresh核验，随后fetch退出0才确认。

## 环境与后续

未访问用户数据库。宿主55443属于另一worktree，未停服务／改凭据／放宽目标守卫。任务专属PG15与Node24容器无宿主端口映射，只复制源码／测试，不复制.env/.git/.local；镜像锁不同时按当前package-lock重新npm ci。先装git，Chromium大包后台补齐；浏览器兼容命令用于本机旧回归，云端CI另核。原始日志保留忽略目录`.local/b04-runs/20261209`，不提交截图／日志。

环境变量没有新增生产配置，继续使用runner专用报价runID及真实restore归属；**本机手工迁移库必须在迁移前和每次local:init/dev启动前设置HUA_DEMO_SCHEMA_PUSH=false并重启CMS**，只在本机.env维护该已有键，不提交／复制环境文件。当前默认自动push模式不支持维护这些受控SQL对象，通用新库演示的既有默认未改。B05独立报价布尔开关仍待补。数据库变化仅上述增量迁移，Payload类型工具生成并单列预算。没有部署、真实外发或新入口放行。

复核保留行为逐条裁量：证明／回执唯一性、绑定与不可变性留B04b，故整体B04仍不完整；原生身份／Cookie持有／锁序／目的开关及COMMIT未知读回留B05，存储token不能代替授权；当前来源资格／时效、原价能力摘要与代收资格留B06，冻结不等于可售；旧send/stage/AI和原子事件竞争留B07/B09/B15；私有原因、服务事件、通知和DTO逐字段边界留B08/B10；已发正常退价／能力变化／撤回／首次确认留B09/B11；客户会话、双槽／跨标签及HTTP/UI恢复留B11–B14；编译期支付意图、-0及旧查询成本延期，运行时校验不据此变化。代价是本批不能证明这些业务／权限／隐私／恢复保证。DBA主动禁用触发器或改schema属管理权限边界，应用与触发器不能约束DBA；reviewer未核最终云CI／保护／真实人员／部署，由执行者和有权负责人另核，不能借本地复核作这些保证。

后续依次：B04b证明／回执存储和完整绑定；B05原生身份、完整锁序、门禁及签名回执／COMMIT未知；B06来源资格；B07原子整笔保存与旧入口封口；B08以后审核、发送、私有DTO、客户确认、HTTP和界面验收。B01支付意图编译期收窄、进程内-0、旧列表不选格式的逐行补查等Minor保留；S01独立HTTP实际DB身份拒绝、S02、真实人员／手机／经营值、目标环境及保护管理权限仍延期。
