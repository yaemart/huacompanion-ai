# D4c 受控本地产品写入验收交接

[中文小结](../crm-d4c-local-acceptance-summary.md)、[设计](../superpowers/specs/2026-12-03-crm-d4c-local-acceptance-design.md)、[计划](../superpowers/plans/2026-12-03-crm-d4c-local-acceptance.md)、[PR191](https://github.com/yaemart/huacompanion-ai/pull/191)。

## 基线、授权和环境

GitHub实核PR189 merged f3a6796e86b77756543a569b72983cf1d587a5ab，包含最终源12b721a。fetch最新main a259d6538631c17294b575e8932ee0453db3144e另含PR190独立文档，新建codex/crm-d4c-local-acceptance；原生linked worktree非submodule、初始干净，保留旧分支和其他任务。Node24.22.1、既有锁定npm-ci依赖复用，锁文件不变。
本轮用户已明确批准本地runner随机虚构库指定写入，按六步先设计再内联实施，无需重复确认同一边界。普通启动／托管／生产不放行，不部署、不调用真实业务服务、不操作用户库／平台资源、不自动合并。源码变化不使已部署旧版本更新，也没有修改Render环境。
基线首次check受沙箱loopback EPERM阻断，不记通过；允许本机监听后实际1279/1279、lint0／439、1217源码行宽／类型通过。设计27e81f6先提交建立草稿PR，builder只读核对nothing important left，三项实现约束已纳入。

## 实现接口及可复用边界

- customerAccessReleased(p?:Payload,req?:TxReq):Promise<boolean>默认false：检查APP_ENV=local、HUA_CRM_ACCEPTANCE=true、HUA_CRM_ISOLATED=true、schema push false、精确回环APP_URL；实际pool.options.connectionString必须等于已验证URL，复用assertCrmTarget排除PG覆盖变量；父runID／原源绑定、目录UID／realpath、PG15集群与实际pool查询数据库comment均核对。普通路径不打开PG连接；异常false，不缓存。
- D4b恢复helper只新增导出只读identity，不调用含mkdir及newClient的完整assertRestoreRunner作为产品gate；三个产品授权／转换wrapper await实际p。报价确认原来已有新旧轨产品服务，保持原契约，不将整个系统已有写功能描述为本次新开放。
- initializeNativeAccess仅verifyCustomer确实新create分支、原customerTransaction内执行；沿281→283追加272锁，private写token，kind=native/revision1/空coverage与reviewCases，固定SHA256({"sources":[]})。错误整体回滚；旧账户不因登录补写。仅verify允许受控gate通过且随机库customer-settings.enabled时使用预种虚构challenge；GET/customerAvailable/requestVerification不放宽，原hash／消费／失效／次数检查保留。
- runner注册customer-access-acceptance并进入完整test:crm序列，复用本轮runID／sourceDBcomment。私有项目从Git允许源码复制，排除.env/.local/media，链接锁定node_modules和本地虚构PG路径，隔离.next；CI PG15路径另按原guard验证，不访问托管库。测试preload限制socket回环，http响应注入仅在真实POST200结束时断开，不能制造成功数据。
- actualHTTP测试创建虚构企业两联系人、管理员及跨团队员工；产品转换／授予／撤销均走原生登录API，不以内部直写替代；新账户验证使用预种challenge，fixture业务／企业结构属于测试准备，不冒充其页面创建验收。

## 当前实际证据

Task1真实gate正例原false失败RED→异步门禁GREEN；未知mode原拒绝RED→新mode。真实verify HTTP原503≠200 RED→native同事务GREEN。Task1提交3249808，提交后task-done完整专项退出0。
完整闭环专项http-complete-sixth实际退出0：

1. 实际pool／cluster正例；trial／production／缺标志／伪造runID／错原源及URL拒绝，产品wrapper503，业务全表指纹不变；声明pool.options与真实PG库不同也拒绝。
2. verify真实新账户／native／session各一；request邮件仍503且零写。旧账户仍legacy；marker与session分别真实SQL触发器失败，安全映射503，账户／challenge／marker／session逻辑指纹不变，移除触发器后原challenge200。规范digest有独立字面量断言。
3. 有旧关系与已确认报价／事件的账户HTTP预检→apply真实提交响应丢失→Next重启→同原文原键回执replayed；导入2个view、0确认、reviewCases准确，原quote全对象及历史events不变；同键改正文409且零写。
4. grant真实提交响应丢失→同键replayed无新增；两联系人同企业但不同能力。确认复用实际quoteConfirmationRecovery，真实GET身份及分页范围、POST提交丢响应→unknown草稿→重启→新引擎retry，两个POST body字节一致、原key保留、成功清槽；全表指纹回放零写，另一联系人404不借历史。
5. 两条真实HTTP同时排入281锁队列，分别撤最后view先／确认先；结果200/404与200/200，确认事件数量0或1；撤权后旧确认原键404且零写。报价修改旧版本409且零写，新版本重新同意可200；旧轨原键duplicate零写；退出后401。
6. 移除当前库归属comment，运行中gate和两个API503；恢复comment后无陈旧缓存。去验收标志重启、APP_ENV=trial/production带标志重启都503且业务指纹不变；跨团队换身份原键404，不放宽负责人规则。

check1282/1282、lint0／439继承警告、type及1232源码行宽实际通过；完整CRM→modules串行回归及一次fresh复核、最终提交task-done／CI仍进行中。源码src/scripts当前129（含新增native），目标220／硬限400。无依赖、schema／迁移或部署env改变；内部新增HUA_CRM_ACCEPTANCE，父runner自动赋值，不需配置真实服务。

## 失败记录及恢复

未计为通过的测试壳失败均修复：Partial ProcessEnv类型、winner判别联合、冗余Promise断言；首次SQL故障断言500与既有安全映射503不符，按实际契约修正而不改错误处理；响应丢失不能仅等fetch拒绝，需读json才能观察头已到／正文断连；跨团队fixture缺管理员req及把无团队admin当团队负责人均被原规则拒绝，改合法夹具不弱化权限。私有项目fresh CI目录最初ENOENT，真实单测RED→父目录自建GREEN；真实@next/env解析隔离项目没有加载即使源Git已跟踪的虚构.env，不复制media文件。
Next嵌套私有项目workspace多锁文件提示及Compiled with warnings保留在日志；实际构建成功，不写成无构建警告。没有以类型错误、取消、模拟成功或旧CI充当本批证据。
失败停止本轮；未提交事务回滚，已提交丢响应保留原键核实。关闭验收上下文后重启仅阻止后续授权／转换，不撤销已提交数据；父runner finally仅清理本轮自己新建库，未知库／旧源／其他进程不清。真实资料或错误集群立即停止。原始报告／日志、虚构数据及私有项目仅本机.local忽略，未上传，无新UI截图。

## 后续与裁量

最终自检追加两处真实竞态RED→GREEN：账户INSERT后用299锁暂停，外部撤本轮DBcomment，原实现返回token并提交legacy（Missing expected rejection），改verify捕获最初native意图、helper失权503整事务回滚；普通请求仍原legacy。池压力先扣除已安装Payload connectWithReconnect永久保留的一条连接，再留一条给创建事务；旧native gate另取pool连接持续等待，真实调用栈确认在initializeNativeAccess，改gate可接TxReq并用executeSQL复用事务连接后验证可完成。初期压力夹具忽略保留连接／只检查瞬时waitingCount，未作为有效死锁证明；校准后对旧实现重新实跑RED，再恢复修正GREEN。没有仅扩大池或超时。
当前native-races-final-green专项实际退出0，含全新进程nonce就绪、原生新账户空业务HTTP、上述关闭与池压力及原六项全部闭环；完整最终运行时CRM→modules串行均实际退出0。端口占用保护缺export RED→真实随机回环端口EADDRINUSE／释放后可用GREEN，避免请求误发给另一应用。
第5项裁量：已接纳native的创建途中失权拒绝整笔，不静默变legacy（代价捕获初始意图及再次核验）；第6项：事务内身份查询走同一实际事务连接（代价内部TxReq接口和桥接，避免池等待）。

前四项按序：已明确批准范围先文档后内联、不重复批准（代价严格受控，不授权任何云端行为）；复用只读身份核验加实际pool并异步wrapper（代价每次只读查询及接口更新）；预种虚构challenge只证明verify与事务（代价邮件投递不验收）；独立私有应用避免dotenv混入（代价复制／构建／本机磁盘）。后续复核裁量和延期轻微项按最终实际补充。
D4完整证据矩阵仍需最终对照，物理服务器重启／生产历史备份／真人实体手机／真实邮件及经营责任、付款退款材料保管、受限站指定SHA部署各自单独验收；本批不代替正式营业批准。保留native worktree和其他任务；公共handoff/progress未指定整合者，不争写，PR提供独立入口。不声称其他电脑已同步。

当前完整检查check-final-combination实际退出0：1282/1282、lint0／439、type／1232源码行宽。新增executeSQL运行时本地导入首次在原生Node strip-types下缺.ts扩展导致单测文件失败，显式.ts修正后全套通过，未跳测。最终运行时完整CRM→modules串行均实际退出0；这是包含关闭／池修正的新组合，未沿用旧结果。

最终运行时组合：crm-final-runtime.log及modules-final-runtime.log实际退出0（含D4c全部8个阶段、D4a/D4b、既有桌面/390/键盘回归）。受控Next独立nonce及新账户空服务页也已实跑；同企业另一个联系人不继承历史服务的补充断言在提交后专项及最终CI核对，不把未经执行的新断言写成已过。整分支一次fresh复核及最终精确SHA两套CI仍待后续回执。
