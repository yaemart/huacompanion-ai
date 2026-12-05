# P2a任务4C退役交接

## 福冈→上海换电脑交接（2026-12-05，东京时间）

仓库：https://github.com/yaemart/huacompanion-ai.git；当前任务分支codex/shanghai-version-retire。开始时工作区干净、HEAD与远端均42f3ec32ef3f3767dda923fd1bfb6bb69b50cb28；无未提交任务文件需搬运，其他分支/worktree和忽略资料均保留。

重新fetch及GitHub实核PR207已合并，合并提交6e93846a29a790ccd433feeacba5d5f6fe3b2396包含上述源提交，当前main与源提交业务树完全相同。当前分支只做ff-only快进到该main后补本次文档；不实施下一批，不重开PR207，不再把它称为草稿。交接文档另建面向main的草稿PR，新提交的完整SHA、push/pull_request两套CI及推送一致性在该PR最终回执核销，不能沿用42f3ec3的绿色。

本轮经用户指定，由当前分支作为公共索引唯一串行整合者；仅在handoff/progress开头加简短链接，双方既有历史不搬迁、不覆盖。没有业务代码、依赖、配置、开关或新迁移变化。换电脑复检与本机进程状态见本节收尾实际补记；未完成不冒称通过。

### 本轮复检与停机实际结果

Node24.22.1：npm run check退出0，1426/1426，lint0错误／440既有警告，类型／Prettier／1330源码文件行长通过；node scripts/test-crm.mjs catalog-version-retire退出0，真实PG原生身份／范围、同键与异键并发、原正文原键独立进程恢复、审计／事件／deferred COMMIT整笔回滚、旧事件升级和非空down拒绝均通过，运行器确认仅删除本轮自建随机库。修改文档后另核四份文档格式及git diff --check。

本轮仅文档，业务源码及前置迁移与已合并4C完全相同，未再次运行完整CRM/modules/HTTP、独立subscriptions或Docker；它们上一源提交的实际通过记录见下文和PR207，不能混称本次全部本机重跑。独立subscriptions本机缺.local/demo/state.json；未创建demo或改用真实库补验。上海新机尚未验证，须独立准备环境。

已核专用集群PG15.20／crm_owner／127.0.0.1:55443及真实目录，其他客户端0；正常smart停止成功，不强杀、不删目录。集群有3个随机名称测试库未核归属，全部保留；不把它们当本轮自建库清理。目录仍在福冈crm-phase-a-core worktree的.local/crm/pgdata。本轮未发现项目Next、业务worker或测试Chrome残留；3100/3201/55442/55443无监听。个人Postgres.app18／5432属于其他本机应用，保持运行、未连接或操作。原始测试日志、进程回执和分支清单仅本机.local/shanghai-version-retire忽略目录，不上传；本轮没有数据导出、恢复或媒体迁移。

### 后续任务位置

任务4A草稿事务／原键、4B维护分页读取、4C显式退役已交付；4C保留原定义、审核人／时间／原因和旧报价。内部approve仍503，普通维护API仍501，产品开关关闭；任务4整项、任务5和P2b均未完成。此前最终42f3ec3本机完整check1426/1426、CRM后modules及HTTP退出0；其push CI47484199403与pull_request CI47484203772均已实际核实同SHA attempt1成功、各4作业12关键步骤，含云端订阅和备份。它们是历史源提交证据，不代表本次交接文档新提交已通过；main合并CI47487007327起查仍在运行。

上海Agent先读本交接和总计划docs/superpowers/plans/2026-12-04-shanghai-p2a.md及对应设计，核实远端SHA、PR与最新main，完成新机环境及随机虚构库复检。下一技术任务是核对并细化任务4剩余的批准、当前能力资格、生效区间／重叠和运营可选版本契约，先提出最小下一批范围及验收，不跳到任务5 UI或P2b，不猜经营金额／批准／责任。当前只授权换电脑交接；后续实施依用户指示和顺序合并规则，从届时最新origin/main另建任务分支。交接文档未合并时先在本分支核验，不把文档分支当下一批业务分支。

尚未完成的5项轻微：原JWT跨进程复用专项（目前实际为同账号新登录）；持锁成本引用重复查询；PR204独立价／成本私密标记；PR204合法退役下旧审核字段SQL单项负控；PR206普通对象kind访问器多次读取。完整原因／代价及裁决见下方，未在搬机时顺带修改。

### 新机环境、迁移与恢复要求

- Node以.nvmrc为准：24.22.1，nvm install及nvm use；新机npm ci按锁安装，不升级依赖。当前机器锁未变，复用已装依赖。每机独立.env／密码／数据库，不能复制本机node_modules、.next或运行中的.local目录。
- CRM runner仅允许PG15、crm_owner、127.0.0.1:55443、真实data_directory等于新机.local/crm/pgdata，使用本机.local/crm/pg-password；每次自建hua_crm_test_<32hex>随机虚构库。新机按守卫配置独立PG15及客户端／Chrome，不改runner去连接普通55438或Postgres.app5432，不导入真实用户资料。缺环境时记录未运行，不伪装GITHUB_ACTIONS或绕过身份／目录核验。
- 福冈.local/crm是跨旧worktree的本机符号链接，真实目录在crm-phase-a-core工作区；该链接和绝对路径不能搬到上海或假设已存在。新机建立自己的目录、凭据和测试环境。原始日志、截图和26份SDD／8份CI定位补充证据仅本机忽略归档，未上传；临时目录可能丢失，长期依据为Git文档及PR/CI。
- 本次文档无新增迁移；但换到4C代码必须包含src/migrations/20261205_140000_catalog_version_retirement.ts及index注册，并按序运行已有前置迁移。不要只拷单个迁移，不把local自动schema push当迁移验收；只在专用runner随机虚构库测试。旧真实库的备份、迁移、部署另批授权，本次不执行。
- 该迁移只扩事件动作CHECK；已有retire事件禁止down，不能删回执、审计或退役记录来降级。停止新调用并保原正文／原键，旧应用不能确认新退役回执时恢复兼容代码后再核原回执，不能换键或只凭状态当成功。
- 不合并、不部署、不开放产品，不调用真实邮件／支付／供应商，不操作用户库。不要通过网盘同步.git或运行中的数据库；需迁移业务内容时另做配套数据库与媒体备份，先备份接收端，不在本次复制或恢复。

## 最终CI暴露的既有浏览器竞态

06a093b的push CI47482215282已实核4作业成功；pull_request CI47482219435的CRM作业145555567741在customer-cutover-recovery-http.ts:236失败：Page.navigate后document.body暂缺，直接innerText使until抛TypeError，后续modules跳过，不能写成全绿。受控故障取消日志属于已通过SIGTERM负控，不是失败根因。

真实Chrome执行原text表达式，主动移除body确定性复现同栈RED；只改该既有测试helper，复用entryBodyText(evaluate,true)，新增主动缺body断言后GREEN，独立核验ready文本及意外异常继续报错。不吞其他异常、不放宽timeout或状态码，不改产品。这是最终CI定位后的测试修复，不是第二次整批复核。新check1426/1426及完整随机虚构库HTTP专项均退出0。本机完整CRM复跑及最终SHA两套CI以PR后续实际核销。src/scripts仍56行，业务实现、迁移、开关不变；上轮modules覆盖路径未变。

2026-12-05东京。[小结](../shanghai-version-retire-summary.md)、[设计](../superpowers/specs/2026-12-05-shanghai-version-retire-design.md)、[计划](../superpowers/plans/2026-12-05-shanghai-version-retire.md)。

## 基线与边界

GitHub实核PR206 merged71c12393f07b336f833b421a320df3eaf6ad323e，源c89882aab2825007e93d528250f448ecacd5b557，包含关系及fetch最新origin/main一致，初始status干净、旧工作树与main相同。复用既有隔离worktree，从最新main新建codex/shanghai-version-retire，未复用旧分支；其他任务不清理。main合并CI47478130919首查in_progress，后已实际核实同71c1239 completed/success，4/4作业及12/12关键步骤通过，不借PR206源SHA绿色。

已读AGENTS、handoff入口、PR206独立交接、总计划/设计、多电脑规范、安装版Next route guide，无新路由。Node24.22.1；锁未变化按多电脑规范复用已安装依赖。用户已授权明确范围后按计划内联，不重复索取执行确认。基线check1426/1426退出0，lint0错误/440继承警告；原依赖/锁不变。

内部retire复用原命令/锁/回执；只新动作强制原生身份，旧四动作不改。approve、运营资格/区间、公开价/HTTP/UI/P2b仍后续；整个任务4不提前完成。开关保持关闭，不部署、不调用真实业务服务、不操作用户库、不自动合并。

## 裁决及代价

1. 先退役而不猜批准规则：停止未来选择不增加正式可售能力，避免混经营待定项；代价是任务4/营业仍需后续。
2. 当前admin显式team/本队主管可退役自己已审核版本，新动作强制原生对象，实际FK仍限当前team、不再验新资格或非退役售价：停止不等于自批，不扩跨队历史；代价是迁出历史需另批修复，退役不可逆，替代需新版本审核。
3. 增量SQL CHECK仅加retire，存在retire事件则拒绝down：保留不可变回执与旧应用/原键，不开批准；代价是不能强行降级schema，旧应用不支持新退役回执时须保原键并等待兼容代码恢复。

## 验证与交付

本批真实原生retire503目标RED，以及旧SQL动作CHECK拒绝retire23514先实跑；最小实现后新专项退出0。新mode覆盖价格/成本、当前管理员显式跨队、本队主管/创建人、外队历史创建人不授权、额外角色撤权、对象副本/JSON401；唯一范围的售价先停后成本仍可停止，主体暂停/过期不妨碍停止，实际FK迁队仍404。原definition/version/owner/审核人日期原因和quote1/2已发/已接受历史/服务单均核指纹不变。

真实独立进程：提交后独立读回丢失503，同账号重新登录取得JWT后，在新进程authenticateCrm取得原生对象，原正文原键回放；全表零写断言从这次登录之后开始，仅证明回放本身。原JWT跨进程复用专项尚未增加，不能将它写成已通过。同键/异键真实锁等待一笔/一409；角色/active/team、引用迁出与原生logout双顺序；恢复权限须重新登录，同键原回执仍零写。审计、事件插入以及deferred COMMIT真实失败均整笔回滚，故障解除后原键可成功；正确HMAC但错误state或目标尚未退役的伪回执503。

增量迁移空库runner、旧事件下down/up及up重复、旧ACK回放保持、approve SQL23514、已有退役事件down拒绝、UPDATE/DELETE/TRUNCATE触发器及重复migrate均实跑通过。新动作强制native，旧命令retire占位负控由503改401（未绑定员工），其余旧四动作/原格式未改。

首轮新专项的测试计数曾把文本count拼接，核对helper类型后转Number；一条日志超过200字符改拆行，没有豁免。新增历史报价夹具误用confirmed，被D4构建类型检查拦截；查实际enum后改accepted，夹具专项再次通过。最终完整check1426/1426、lint0错误/440继承警告、类型/格式/1330文件行长通过；修正后完整npm run test:crm退出0，随后顺序npm run test:modules退出0，包含新retire、旧commands/read和原HTTP240次501。src/scripts总增删56行，无生成类型变化。一次fresh复核和修正见后节；最终精确SHA CI仍须在PR实际核销，不预记。延续PR204两轻微（拒绝正文独立价/成本标记、合法退役下旧审核字段SQL单项负控）及PR206访问器kind轻微，不混本批。

需要增量迁移，无字段/生成类型/依赖/业务env变化；只在runner随机虚构PG15执行，不对用户库迁移。旧应用可停止新调用但保留数据，存在退役事件禁止down，不删审计或清原键。旧应用只能保持旧动作与维护读取；新retire恢复若503，保留未知结果和原正文原键，恢复兼容应用后核回执，不用只读状态代替确认。

本分支只补总计划任务4指针，公共handoff/progress由指定整合者串行索引，现有历史不动。原始日志仅本机忽略归档不上传；长期交接以Git、PR及精确SHA实核CI为准。

## 一次整批复核及单轮修正

一次fresh gpt-6.2-astra high只读71c1239..b81ca6a，0严重/1重要/2轻微。重要按实际影响保留：原事件可能选取错误kind/外键，在另一已退役行上满足状态/修订/原因检查却对原目标误报成功。两个真实PG反例分别构造正确输入/结果HMAC的同类错目标、跨类同数字ID事件；两者均先Missing expected rejection RED，原目标仍effective；仅retire回放在摘要匹配后加原kind/target绑定，两个反例及全部新专项GREEN、全表零写。旧四动作和HMAC格式不变。修正后check1426/1426、lint0/440既有警告、类型/格式/1330文件行长通过；修正后的最终完整npm run test:crm已退出0；随后顺序执行的最终npm run test:modules也已退出0，含新retire/旧commands/read、真实历史报价、重要反例及全部核心模块；未借修正前结果。

新增轻微延期：原JWT复用专项尚未增加，现有测试是同账号新登录后原键跨进程恢复；本交接已纠正原先不准确描述，登录后才取指纹，零写仅指回放。成本退役在独占锁内重复核同一FK范围，多两次查询，可后续优化，不改本轮实现。加上前述3项旧轻微共5项，未宣称全部解决。

复核未判部分逐项裁决（接前3项）：4.经营批准/选价/HTTP/UI保持后置，因为本批仅内部停止；代价是整个任务4及营业仍需后续。5.PR204旧负控和PR206访问器仍后置，因为路径未修改、本批冻结和新绑定另有真实验证；代价是3项旧轻微检查仍需另批补齐。无第二次复核。

最终check沙箱下有6个既有loopback监听用例因EPERM失败（1420/1426），未改代码，以本机权限重跑同一check实际1426/1426退出0；两日志保留。无真实外部服务调用。

交付：草稿[PR207](https://github.com/yaemart/huacompanion-ai/pull/207)，分支codex/shanghai-version-retire。最终精确SHA、push/pull_request两套实际CI、推送一致性及合并状态在PR收尾回执核销，Git文档不预记未来结果。独立交接由本分支维护，公共索引由后续指定整合者串行更新。

重要修正提交93c9aadfd0cba036c5a68a9e7a9583817b11d44e。本任务SDD共26份证据逐一SHA256复核后归档至本机忽略目录.local/shanghai-version-retire/sdd-archive-93c9aad，仅删除本任务SDD；其他任务和worktree保留，未上传原始日志/截图。本地独立subscriptions因缺.local/demo/state.json未运行，Docker备份集成本地未运行，不能混为本地通过；最终云端步骤须逐项实际核实。
