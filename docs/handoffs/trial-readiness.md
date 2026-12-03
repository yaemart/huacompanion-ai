# 受限测试站就绪准备交接

2026-12-04接续：[PR193与最新main冲突整合](pr193-conflict-sync.md)，保留PR192与本PR语义；当前组合结果及最终SHA以该交接和PR193回执核对，下方旧批次记录保留。

## 分支、授权与证据入口

用户已确认上一轮建议并明确内联实施，本批整理审核材料及必要提示。基线ff77f7112572a97af565b5c4eb7581e56a645200，PR191已合并，含最终源ed2d084且树相同；git status干净／branch -vv及fetch已核对。复用native linked worktree，从最新origin/main建codex/trial-readiness-preparation，不续旧191分支，不清其他成果。

main [CI47099204659](https://github.com/yaemart/huacompanion-ai/actions/runs/47099204659)起始运行中，后实核attempt1 completed/success、4/4，订阅步骤success；PR191源提交两套CI不被当作main结果。新草稿[PR193](https://github.com/yaemart/huacompanion-ai/pull/193)尽早建立；计划b16d3b4已推，源码Task1 ed197c2已提交，最终SHA／推送及两套CI须由最终PR回执核实。

[小结](../trial-readiness-summary.md)、[设计](../superpowers/specs/2026-12-03-trial-readiness-design.md)、[计划](../superpowers/plans/2026-12-03-trial-readiness.md)、[证据矩阵](../planning/restricted-trial-readiness/00-evidence.md)、[配置与恢复](../planning/restricted-trial-readiness/01-config-recovery.md)、[人工卡](../planning/restricted-trial-readiness/02-manual-acceptance.md)、[经营决定](../planning/restricted-trial-readiness/03-business-decisions.md)。

本任务负责上述独立文件、D1证据地图接续与旧11准备包顶部链接、表单提示及新虚构专项。公共handoff/progress没有明确整合者，本批不争写；PR提供入口，后续串行补索引。

## 实际变更

trial-form-copy为中英文只读文案及精确关闭分类；NEXT_PUBLIC_FORM_MODE沿Next16.4.5安装版指南保持静态访问，构建后不靠改运行env切换文案。InquiryForm的notice／consent、InquiryReceipt及Site隐私／条款当前环境段使用trial分支；local既有批准回复与其他preview行为保留。

/api/intake仅在原intakeEnabled拒绝、读取body／限流／保存前附加code=INTAKE_DISABLED，原error／503／no-store不改；旧客户端忽略附加字段仍兼容，新客户端遇旧server无码仍unknown。support不消费该码。原请求正文／键、attempted冻结不因关闭清理；先未知后关闭只能说明本次未处理，不能证明前次没保存。其他503／错码／500／坏JSON／网络失败不降格为已拒绝。

新trial-readiness mode复用scripts/test-crm.mjs守卫、D4c跟踪源码私有副本／回环preload和Chrome driver；HUA_CRM_ACCEPTANCE明确false，不给源库restore runID归属，不改变既有D4c mode语义。正式迁移仅在新随机虚构库，Next以trial构建／启动、强虚构Basic门禁、intake／邮件／AI关闭。只复制跟踪清单，不加载原工作区dotenv，不访问真实服务；finally按原拥有证明删本轮项目／随机库，保留私有日志回执，不停共享虚构PG集群。

审核包所有在线A卡未执行；候选／目标／部署许可待审核。E矩阵区分当前源码、已验历史和本批组合；B表不把Render公司归属、David技术职责或备份14天推导成经营主体／退款职务／材料期限。P2/P3仍待建设，D1/P1/D4不因材料存在整体验收签字。

## RED→GREEN与当前验证

Node24.22.1、既有锁定依赖复用，lock未变。基线check1284/1284实际退出0，lint0／439、type／1237文件行宽通过。新测试：原路由缺code、两语trial仍显示本地数据库、原onSubmit关闭提示不明确均真实RED；新runner原Unknown mode RED。修正后10条组件／路由测试通过，包含local／preview正控、空回执、通用503／错code／500／support／坏JSON及未知→关闭→未知的字节相同原键／正文。

测试夹具初稿React context在直接函数调用下无dispatcher、缺categories触发map、Request哨兵直接cast被TS拒绝；只修夹具，未作为产品RED证据。真实浏览器第一步缺挂载／选中就绪，增加实际Reactprops和chosen等待；随后诊断勾选已true、POST0，复用仓库原生Enter的CR text/unmodifiedText后成功，未加超时或自动重试。失败等待改为form错误区域，避免notice中的confirmed误匹配。截图用instant滚动与动画帧等待，已查看错误区域和控件完整，无溢出。

Task1完整check1294/1294、lint0错误／439继承警告、type和1243行宽无例外，实际退出0。首次完整check仅因诊断字符串216字符停下，拆字符串后重跑，未豁免。提交ed197c26715629457f178b0e2c6cfb1699c593a0后task-done专项实际退出0：两语390／原生Space／Enter、真实HTTP503／noindex／门禁、仅模拟失败transport、原正文原键／全部业务表指纹不变。

本批combined-check1294/1294退出0，完整combined-crm→combined-modules串行均实际退出0，含D4a／b／c、新就绪专项、既有桌面1440／390／键盘回归；27处相对链接无缺失、格式及git diff --check通过。一次fresh整分支复核及最终SHA两套CI在PR193补实际回执，不预写未来成功。本地subscriptions缺.local/demo/state.json未运行，本地Docker备份集成未运行，最终云端订阅／Docker另核，不冒充本地通过。

## 执行裁量与代价

一次fresh整分支复核ff77..b563：0严重／2重要／2轻微。两重要同轮RED→GREEN，不再复核：

- I1真实Chrome-ready时给随机库拥有者SIGTERM，旧实现拥有者退出但Next／Chrome／集成进程仍在，12秒条件失败；RED夹具仅对本轮nonce、PID、路径inode／UID验证后的资源强制收尾。新受控异步子命令、取消传递、Chrome可选AbortSignal、WebSocket关闭拒绝及finally清理后，相同真实探针通过，Chrome／Next／profile／私有项目／随机库均无残留。另有实际SIGINT转发单测；命令上限仍600000ms，仅取消有20秒收尾及本轮独立进程组升级终止，不证明强制断电全恢复。
- I2审核参考遗漏订阅例外。closed-controls.json与旧目标SUB开关true合并后，四个实际proxy调用返回200≠401，RED；补四开关false后四例GREEN，明确GET／HEAD／POST /email-subscription及POST /api/subscriptions/one-click无凭据空探针，不用真实邮箱／令牌。JSON只供审核／测试，不会加载到运行环境。

修正后review-check实际退出0：1299/1299、lint0／439、type／1247源文件行宽；修正后完整CRM→modules串行完成，两个runner均报告仅移除本轮库，含正常就绪及真实Chrome启动后取消专项。最终提交态专项／CI在PR193闭合，不借旧b563绿色。

提交26ee739的本地正常／取消专项均退出0并推送，push CI47109093804却在Linux取消回归的Chrome profile移除断言失败；该CI正常就绪已通过，不能把其余作业或本地结果抵作全绿。复现夹具让本轮后台子进程在主进程退出后重建目录，旧主进程收尾真实RED；Chrome改为本轮独立进程组，先清理仍存活的后台成员再移除目录，同一反例GREEN。tests/helpers/entry-browser-cleanup.ts由真实driver调用，未放宽断言／时限或重试整项；测试进程组与用户Chrome隔离。修正后的完整检查及最终SHA两套CI另记实际回执，旧26ee739不再作为最终候选。

上述进程树修正后profile-check实际退出0：1300/1300、lint0错误／439继承警告、type及1249文件行宽无例外；完整CRM→modules重新串行均实际退出0，真实Chrome-ready取消专项及既有权限／原键／1440／390／原生键盘回归均包含。最终提交、提交态专项和两套CI由PR193实际回执闭合，不借旧候选。

2f53315提交态取消专项又在父进程读取刚创建但未写完的检查点时报Unexpected end of JSON input，因此即使其CI通过也不作为最终候选。新增真实子进程反例在实际文件打开后暂停写入，旧发布方式能看见空文件，RED；publishTrialCheckpoint改为同目录独占.pending文件完整写入关闭后rename，正式路径不可见到半份JSON，同例GREEN。夹具对wx已打开文件二次独占的适配错误单独修正，不充当产品RED。只发布本轮nonce的测试元数据，不是持久业务日志、断电恢复或产品放行；未增加全项重试、放宽断言或时限。最新完整检查、CRM／modules及新SHA CI另核。

最新checkpoint-check实际退出0：1301/1301、lint0错误／439继承警告、type及1251文件行宽无例外；checkpoint-crm→checkpoint-modules串行均实际退出0，真实Chrome-ready取消清理和既有1440／390／原生键盘／权限／原键／HTTP回归包含。最终提交态专项和两套CI在PR193按新SHA实核闭合，不重用26ee739／2f53315结果。

本轮两轻微延期：关闭文字要求保留的原键只存在当前组件内存、未展示，后续需明确保留本页／同表单重试及离页丢失；E02仍用待记本批完整CRM措辞，实际结果已有本交接和PR入口，后续直接链接，不能因此重复旧任务。没有顺带做跨刷新持久化或润色。

1. 已确认建议细化后直接内联，不重复批准；代价新增部署或托管写入仍另审。
2. 关闭分支只加兼容码，未知仍原键；代价兼容字段和精确分类测试，不把所有503判拒绝。
3. 审核包不生成自动Apply模板；代价实际部署仍需核对资源、费用与候选SHA。
4. D4c单项负控留E12后续，产品gate未变；代价托管写入前仍须处理isolated／schema／APP_URL测试缺口。
5. grant跨重启专项留后续，不借apply／confirm；代价只能宣称grant同进程实测。
6. 实际平台／资源／托管恢复／多角色／实体手机不执行；代价后续须独立授权、目标与人员，不能由本地结果代填。
7. 不新增跨刷新持久草稿及原键；代价离页后不保留，新增客户端资料保留需独立产品决定，当前轻微提示缺口已明示。
8. 最终SHA推送、两套CI和PR状态仍本轮实核；代价等待实际回执，不借静态复核或旧CI。
9. 重要取消缺陷增加受控进程生命周期和真实中断回归；代价源码243超220软目标23行但低400硬限，增加一次隔离构建；不压缩、不跳测或提高业务命令上限。

## 未完成边界与恢复

无依赖／schema／迁移／实际env／部署配置变化；本批src/scripts增删243（超220软目标23行，400硬限不变）。不改D4c产品授权gate、全局开关、Blueprint或线上资源，不部署、不自动合并、不发送邮件／支付／供应商调用、不操作用户库。取消探针HUA_TRIAL_CANCEL_PROBE只由本地测试CLI传递本轮nonce，绝非产品放行变量，不配置到平台。

本地截图及原日志.local/trial-readiness、复用夹具日志.local/d4c-runs仅本机忽略归档，未上传；原始报告不进Git。不声称另一电脑已同步。原worktree和历史副本保留。

下一批先明确候选SHA／配置／目标及部署授权，再在线执行A卡；真实经营按B表及P2→P3→P4。D4c延期两轻微：无p单开关单测未独立覆盖isolated／schema push／APP_URL；grant只验同进程恢复，跨重启已验的是apply／confirm，未新增grant跨重启。保持登记，不能写成已补齐。

发现错误版本、越权、非预期外发／写入、媒体或恢复差异先停验收和写入，保留原键／回执／证据；后续恢复先证明schema兼容或在新隔离目标恢复，不清表／覆盖原库。本批无需数据库回退；若仅撤回提示改动，新server对旧客户端兼容，旧server对新客户端无码仍unknown。
