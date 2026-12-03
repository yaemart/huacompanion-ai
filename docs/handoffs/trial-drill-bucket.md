# 独立演练桶兼容交接

[一页中文小结](../trial-drill-bucket-summary.md)；[PR185](https://github.com/yaemart/huacompanion-ai/pull/185)。

## PR185 整合最新main

继续codex/trial-drill-bucket及同一PR185；整合前HEAD／远端4a14e871a5c47465b4049bf1649b56cd936352c7，最新main3874c5065ca20b0ac69501db8cc564aca4ebb74c已合并PR183。
双方共同基线895a64e；冲突只在handoff／progress顶部新增块。双方均以共同基线全文结尾，机械核对后将本任务原新增块逐字保留在下方。
main两份公共文件的全文保持，仅各补本交接链接和简短状态；PR185为本次单一公共索引整合分支，不改PR183独立交接或其他任务内容。
读取并沿用已合并的新AGENTS／多电脑规范，后续详细结果只写本文件；不批量迁移既有历史。
备份配置、测试及原设计与4a14e87不变，传入CRM代码、测试及规范保持main原样；锁和依赖未变化，不重新安装或升级。
旧4a14e87的push／PR两套CI实核success，不能充当当前合并组合通过。合并树check、重建HTTP、PG15备份集成及新SHA CI另行实核。
不部署、不操作真实库或R2、不创建收费资源；每日继续关闭、不建Cron，24小时／10 USD授权保留且计时未开始。
冲突快照和保留性manifest只在本机.local/pr185-conflict-sync，未上传、不入Git。

## 合并前公共handoff新增记录原文

# 独立演练桶兼容（2026-12-03）

[一页小结](trial-drill-bucket-summary.md)、[设计](superpowers/specs/2026-12-03-trial-drill-bucket-design.md)、[计划](superpowers/plans/2026-12-03-trial-drill-bucket.md)。
PR184实际合并895a64ed1635c602c18a3a38ec3c7a6d36b34944，含fce1354；从最新main创建codex/trial-drill-bucket，复用独立工作区，不动根目录CRM分支。
用户批准B、24小时／一次性10 USD，先兼容再建临时副本；每日关闭、不建Cron，尚无临时资源或新增费用。
可选TRIAL_BACKUP_DRILL_ID严格16位小写hex；演练桶名须精确匹配，调度显式false，执行器／检查器共同拒绝原桶及错配。
默认原桶规则及原SHA／HTTPS／worker／检查器秘密隔离不变；新键不是平台权限边界，仍须仅限演练桶的新凭据。
RED→GREEN、备份专项25项、重建及本机PG15／真实Next／签名S3集成退出0；最终check1171/1171、lint0错误／440警告、类型／格式／1192文件行长通过。
[PR185](https://github.com/yaemart/huacompanion-ai/pull/185)已建草稿；源码5e41f1f已核对push。fresh复核0严重／0重要／1轻微，初始化异常清理项延期；最终记录提交和CI见progress及PR实际回执。
无依赖／schema或原站配置变更；尚未部署，原站仍44ad78d。源码合并、实际新SHA核对后再建资源、配独立秘密及做云端恢复／邮件实收。
原始日志仅本机忽略归档未上传，不能用本机集成当云端验收；预算窗口从首个收费资源创建起。

## 合并前公共progress新增记录原文

## 独立演练桶兼容 2026-12-03

用户批准B临时隔离副本、24小时窗口及一次性10 USD预算，要求先解决桶兼容；每日继续关闭，不创建Cron。资源计时未开始，本轮不部署或创建收费资源。
实核PR184 merged895a64ed1635c602c18a3a38ec3c7a6d36b34944含fce1354；从最新origin/main创建codex/trial-drill-bucket，根目录CRM工作区不操作。
已读当前Next环境变量指南；沿用已有独立工作区和锁定依赖，Node24.22.1。基线npm test退出0，1164/1164。

新TRIAL_BACKUP_DRILL_ID仅运维可选，严格16位小写hex；演练桶必须huacompanion-trial-drill-加相同ID，调度显式false。
未设ID仍仅原桶；空／畸形／非字符串、错配、原桶和未禁调度均在外部操作前拒绝，执行器与只读检查器共用规则，错误不打印值。
原SHA、HTTPS endpoint、worker关闭及检查器无Web秘密约束不变，无依赖、schema、业务权限或原站env变更。
先补配置测试实际3项RED（合法演练不被接受、坏ID未拒绝、演练ID仍允许原桶）；最小实现后6/6 GREEN。
增加真实SDK签名回环请求断言，PUT正文／latest、GET和HEAD全部演练桶；只读实例无写接口。备份专项25/25退出0。
本地APP_ENV=build、假连接127.0.0.1:1与构建占位secret重建退出0；没有连接真实数据库或R2。
PG15集成使用全新本机集群、虚构数据及真实Next，S3仅回环；createStore只覆盖endpoint，桶来自真实校验结果，任何原桶请求会被拒绝并记录为失败。
重建后npm run test:trial:backup:integration退出0：配套恢复、登录／媒体、上传损坏保留索引、未知连接、重启及恢复失败退出1。
这不是云端恢复／邮件实收；尚无独立检查任务，不声称漏跑告警已上线。
整体check、一次最终独立复核及实际提交／推送／CI结果待本块后续回执；不自动合并。
首次完整npm run check退出0：1171/1171，lint0错误／440继承警告，类型／格式及1192源码文件行长通过。
另补畸形ID匹配同样畸形桶的严格校验断言（含末尾换行／回车／Unicode换行），新测试7/7退出0，未扩大实现。
追加严格ID断言后的最终完整check也退出0、1171/1171，lint0错误／440继承警告、类型／格式／1192文件行长通过。
源码提交5e41f1f560614455eac96a6c4d94d07a716c5bba已push/fetch实核一致；[草稿PR185](https://github.com/yaemart/huacompanion-ai/pull/185)面向main，尚未合并。
一次fresh最终只读复核：0 Critical、0 Important、1 Minor；无需实现修正，不做第二轮复核。
轻微项延期：新签名测试的HTTP监听先于客户端构造；若未来构造回归抛错，可能未进入finally清理而延迟CI退出。当前成功路径已关闭，未影响产品行为。
复核搁置项裁决：实际云端桶权限、云恢复、邮件实收和账单必须在下一阶段实核，本批不作通过承诺；若跳过，可能误写目标／漏报／超预算，因此未据本机测试创建资源。
最终记录提交及对应两套CI以PR185实际回执为准，不能把5e41f1f的CI当后续记录提交结果；本轮未本机运行Docker，镜像专项待云端实核。
原始日志/private/tmp/hua-drill-{baseline,red,unit,build,types,integration}.log仅本机，未上传；备份及凭据不入Git。

## 当前组合验证回执

文档冲突标记已清空；本任务原两个新增块逐字保留，main两个公共文件移除新增索引行后逐字等于原main版本。
全部非冲突传入文件逐字等于main3874c50；备份配置及两个相关测试逐字等于4a14e87。没有实现或测试逻辑修正，不重复源码复核。
Node24.22.1的npm run check退出0：1222/1222，lint0错误／440继承警告、类型／格式及1196文件行长通过。
本机未运行CRM重建HTTP专项：本工作区没有自有CRM集群，专用55443端口已有其他进程监听，未复用或干扰其他任务库；该组合的CRM步骤由最终SHA的CI另核。
当前合并树使用构建专用占位配置重建退出0，随后全新本机PG15／真实Next／签名回环S3备份集成退出0，包含配套恢复、登录／媒体、坏上传保留索引、未知连接、重启及恢复失败退出。
构建和集成日志均在.local/pr185-conflict-sync，仅本机未上传；所有测试目标均虚构隔离，不连接真实服务。
最终提交两套CI另行实核，不沿用旧绿；PR185通过后仍由用户决定合并，未自动合并。

## 订阅关停信号CI修复

8f5e00f的[push CI](https://github.com/yaemart/huacompanion-ai/actions/runs/47003962855)在作业143903882710的“Verify private subscription consent and credentials”失败：exhibition-schedule-signals.ts的shutdown SIGTERM实际退出0，断言143。
同SHA的[PR CI](https://github.com/yaemart/huacompanion-ai/actions/runs/47003965215)及其余七项检查成功，但不能因此忽略失败或仅重跑取绿。
夹具在请求process.kill前发送的signal消息不代表原生信号已经被处理；进程可在真正送达前显式退出。

先以延后120ms的真实操作系统信号稳定复现0对130／143。初稿Pool.end屏障经一次fresh复核发现不在真实CLI路径上；另发现新回归依赖.local预先存在，共两项Important，0 Critical／0 Minor。
按实际锁定依赖核对：Payload.destroy调用Drizzle.destroy，后者不调用Pool.end。修正用真实BasePayload／Drizzle销毁及原drainScheduleSignals，四个用例先全部RED，再移至真实必经的setImmediate排空入口。
屏障仅存在于受保护的本机验收preload，且只在shutdown阶段启用，等待一次原生信号回调后释放；父进程另外要求signal-delivered消息。保留原退出码130／143、原30秒总截止，不增加重试或放宽断言。
新增回归先创建0700的.local；在全新临时检出目录单跑由ENOENT RED到四项GREEN。复核两重要均在同一轮修正并用反例验证，不做第二轮复核；原SDK测试初始化清理轻微项仍延期。
src、scripts、备份实现及原生产CLI与8f5e00f逐字相同；无依赖、环境变量或schema变化。

修正后四项真实适配器／Payload关停回归通过，完整check退出0、1226/1226，lint0错误／440继承警告、类型／格式／1197文件行长通过。
本机新建仅127.0.0.1的PG15及源码隔离副本运行完整订阅套件，实际CLI的shutdown SIGINT和SIGTERM已通过；其余结果待完整命令完成回执。
首次空集群因Unix socket路径过长启动失败并保留；禁用Unix socket的新目标启动成功。首个订阅源码软链接副本的TSX配置范围不匹配导致React未定义，未到目标信号验收；改用源码复制副本，未修改产品来绕过环境错误。
源码复制副本含同一原生屏障；之后仅将已判非空的Promise捕获为局部常量以满足类型收窄，最终捕获版本另跑四项回归及完整check，精确最终提交的完整订阅CI另核。
原始回归、清洁目录、复核快照、临时测试库和日志只在.local/pr185-ci-signal及本次/private/tmp临时目录，未上传；不复用其他任务数据库。
复核未判范围由本任务裁决：旧演练桶逻辑与SDK轻微项保持原结论；完整订阅与新SHA CI必须实测，不能用夹具单测放行；云端权限／恢复／邮件／账单仍留资源阶段核对，跳过可能漏报或误放行。
