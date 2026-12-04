# CRM浏览器CI就绪交接

2026-12-04东京。[中文小结](../crm-browser-ci-readiness-summary.md)、[设计](../superpowers/specs/2026-12-04-crm-browser-ci-readiness-design.md)、[计划](../superpowers/plans/2026-12-04-crm-browser-ci-readiness.md)。
已读AGENTS／handoff索引／PR198交接及多电脑规范，status干净、branch -vv保存并fetch；PR198实际merged4f13b504ecc78546b9bddc734825f0929d36b5d0含c5f947e且树相同。既有linked worktree新建codex/crm-browser-ci-readiness，不覆盖旧分支或资料。main合并CI47290021672初查运行中，终态另核；基线Node24.22.1 check1357/1357退出0，锁未变按规范复用现有依赖。
本批只修PR198记录的两个测试竞态；B0/B4现场／R1及经营签认不前移，PR198另两轻微仍后置。产品开关关闭，不改src/scripts/CI/env/schema/依赖；不部署、真实业务服务、用户库或自动合并。
本地相关集成只由既有guarded CRM runner核专用crm_owner集群身份后创建随机测试库，结束只删自建库，不停共享集群、不操作旧数据。公共索引未指定整合者，只在PR提供独立交接链接；后续整合者串行补链。实现、RED→GREEN、实际测试、一次复核及精确SHA CI随后按事实追加，原日志截图仅本机忽略留存。

## 任务1实际结果

真实fetch503仅持有json后，旧unknown检查点稳定RED：actual pending / expected unknown；不是造失败status。修正复用waitUnknownRecovery，屏障中先断言pending，释放后等unknown，核正文与operationKey，再重载及按原键重试也等unknown。原生Enter、1440/390、一次POST及全表零写入断言保留。
Node24.22.1完整check1357/1357退出0（lint0错误／440基线警告，类型／格式／1270文件行长通过）；同一customer-access-http重建原生Next/Chrome专项退出0，runner确认只删该次随机库。任务2及整批复核／精确最终SHA CI尚待，不借此阶段结果外推。

## 任务2实际结果

测试专用ownedBrowserProfile紧随本次spawn绑定ChildProcess，TERM仍3000ms宽限，必要时只KILL该句柄；error／exit不当close。只等真实close后核私有目录dev／inode／uid／realpath再删除，ENOENT幂等，其余异常不吞；文件系统5次100ms基数有限重试。并发close加入同一Promise，timer及时清除。原用例失败与清理失败同时出现时保留两项AggregateError，不用清理覆盖原断言。
先接口缺失RED，再用旧exit/KILL/rmSync算法复现profile已删而未close的RED，修正后8项GREEN：受控error／exit／close分离、真实Node协作TERM／忽略TERM后KILL、目录／symlink替换、spawn失败、原断言与清理双失败、参数及重复绑定／缺失目录。双失败先非Aggregate RED后修正；首次完整check因Next ProcessEnv要求NODE_ENV缺失而阻断，补虚构子进程最小env后通过，没有扩大继承秘密。
最终本地check1365/1365退出0，lint0错误／440基线警告，类型／格式及1272源码文件行长通过；整合两项修正后的重建customer-access-http退出0，原生Chrome、1440/390／键盘／原键／零写入均保留。8文件／7个相对链接范围检查通过；src、scripts、CI、环境、schema／依赖及公共索引无差异。仅接回已暴露缺陷的accessBrowser，不承诺所有旧浏览器夹具或系统后代进程均已覆盖。
草稿[PR199](https://github.com/yaemart/huacompanion-ai/pull/199)已尽早建立，最终提交／一次fresh复核／精确SHA两套CI按实际在PR补录。本地CRM完整test:crm、modules、subscriptions及Docker未运行，相关CI单列，不借历史结果。

## 整体复核与单轮修正结果

一次gpt-6.2-astra/high只读复核4f13b50..d6a2ded：0严重／3重要／1轻微，重要均按影响接受并单轮修正，未派第二轮复核。
目录核验后、最终rm边界替换实际导致无关marker被删，先RED；现先移入独占0700隔离目录、移动后再核原inode再删隔离位置，边界替换及移动瞬间替换两例GREEN。移动边界身份不明则只保留资料并在错误报告隔离位置，不覆盖原位置恢复；并非恶意同UID进程隔离机制，也不保证原公共路径随后永不出现新目录。
SIGKILL返回false导致无界等待、throw逃逸timer、原始进程error不暴露均先RED；现原TERM宽限3000ms加3000ms确认close，未close有界报错并保留profile，所有信号异常受控；assertHealthy让启动核验直接报告原spawn错误。只有实际close才可回收原profile；报错不是已停止证明。底层进程错误、原断言和清理错误保留去重原因；实际CI／业务测试上限未调整。
重载旧文档已满足textarea条件的原生反例先RED（old document cannot prove reload readiness）；现核首轮唯一POST／503，以performance.timeOrigin跨文档且空数组／可用重试按钮为就绪条件，重试再持有原生json核pending同正文同键，释放后等unknown，不借旧unknown或旧503。首次该反例预备运行曾因新测试API／boolean推断缺失在build中断，不当目标反例；修正类型后才取得上述真实RED。
修正后profile13/13、完整check1370/1370退出0，lint0错误／440基线警告、类型／格式及1272源码文件行长通过；最终重建customer-access-http退出0，真实Chrome／原键／键盘／响应式／全表零写入断言保留。8文件／7链接范围检查通过。main4f13b50的合并CI47290021672已实际completed/success；最终本分支SHA两套CI在PR逐项核对，不能借main结果。
轻微延期1项：unit exists()把非ENOENT访问错误也当缺失，实际清理仍抛非ENOENT；后续单独收口断言工具。其他旧浏览器夹具、系统后代、截图／CDP诊断自身失败沿原范围，不外推全部收尾。B0/B4/R1及经营签认、PR198另两轻微均未因此放行或混入；最终CI回执只写PR，不再制造自述成功的新SHA。
