# 临时云端恢复与告警验收交接

[一页中文小结](../trial-cloud-recovery-acceptance-summary.md)。本轮从最新 main `98b5201` 建立 `codex/trial-cloud-recovery-acceptance`，最初仅维护本文件及小结；公共索引由后续整合者串行补充，本批不争写公共文件。

## 授权和资源边界

用户批准临时隔离副本、24 小时窗口、一次性 10 USD；明确每日关闭、不创建 Cron。
PR185 已合并 `d024088fa34d48b07501e3687074dce66814887a`，树与已通过两套 CI 的 `9761d2b` 相同；合并提交 push CI 47015355018 实核成功。
本轮云端固定部署 d024088；记录分支继承的 PR186 及后续 main 源码不随本次发布。

| 临时资源 | 实际编号/名称                             | 规格/约束                                                        |
| -------- | ----------------------------------------- | ---------------------------------------------------------------- |
| Web      | srv-dc8fquqjnfac73dotqpg                  | Singapore，1CPU/2GB，25 USD/月，自动部署 Off                     |
| PG15     | dpg-dc8dan7f3r2c73ehlr3g-a                | 0.5CPU/1GB，5GB，20.50 USD/月，公网 0 个允许范围，扩容及 HA 关闭 |
| 图片盘   | 上述 Web 的独立盘                         | 1GB，/app/.local/content-media，0.25 USD/月                      |
| 私有桶   | huacompanion-trial-drill-dab7ce230e53c8ed | APAC，Standard，Public Access Disabled                           |

第一项收费资源窗口按创建前预检时间保守起算 2026-12-03T02:31:28Z，截止 2026-12-04T02:31:28Z（东京次日11:31）。
月费规格合计45.75 USD；30天折算约1.53 USD/24小时，不是实际账单或平台硬上限。R2、税和最终账单须另核。
两套 Account API token 各只限新桶：executor Object Read & Write，checker Object Read only；30天至2027-01-02，用户实际保存。检查器不注入Web，未复制原Web环境组。

## 部署与预检

用户提交首次创建时 main 已前进到 PR186 的98b5201；初始 dep-dc8fqvijnfac73dotu0g 在构建36.3秒时取消，未到迁移/运行阶段。
手动指定 d024088 的 dep-dc8frjflot8c73alm9v0 于05:31:24Z Live，空库迁移成功。
真实Shell预检通过：精确服务ID/SHA、内部DB主机和基础库名、28项独立环境键、trial门禁及功能关闭、PG15/108表、客户中心关闭、图片盘可写、真实R2列表请求200。
TRIAL_BACKUP_ENABLED=true；SCHEDULE_ENABLED=false、RUN_ON_START=false、TRIAL_WORKERS_ENABLED=false；邮件/AI/intake/noindex/门禁边界不放宽。

## 从已验证备份进行全新云端恢复

输入是原站44ad78d的完整批次auto/20261202T221258842Z-8071271ffd6d0fba06bff1f652110660。
在演练桶restore-input-20261203/放入五个输入对象，不改原桶或演练桶根latest。
complete.json固定SHA256为016fcd9843165d0374bc5f33a4e9a3eb0e3b1d7b4380562c16c0ae0149436041；清单/索引一致，三个数据对象逐项大小和哈希匹配，tar仅允许预期WebP成员。

仅连接新集群并CREATE随机新库hua_drill_restore_b1ea5c6809ba8bd6；不清空基础库、不覆盖已有库。
PG15 pg_restore --no-owner/--no-acl及独立媒体目录恢复后，108表/1图规范化摘要与输入完全一致。
先比较摘要，再在该恢复库创建虚构admin/editor，凭据仅私有文件且不打印。
原生Next与真实网关均绑定云端loopback独立端口10020/10021，八组HTTP通过：健康与门禁、双角色登录、编辑自身范围/原管理员隐藏、客户中心关闭、私有图片字节、英中页面、停用会话失效、退出失效。
临时HTTP进程已停止。副本临时账户不写源库，原管理员口令未使用。
成功回执在演练桶evidence/cloud-restore-FLhGaz/receipt.json及图片盘私有.backup-ops，备份及凭据未入Git。

过程失败如实保留：首个/tmp运维入口无法解析pg，改在应用私有目录执行同一已校验脚本；两个新空库因恢复工具环境PGSERVICE为空触发libpq服务查找失败，尚无表写入。
取消传入PGSERVICE/PGSERVICEFILE后，在另一全新目标恢复成功。失败库hua_drill_restore_854a7cd8fa17c402、hua_drill_restore_9239cd26a5877c5d保留在临时集群，不执行删除。
恢复运维脚本及其修正仅私有临时工具；仓库产品源码、schema、依赖和原站环境未改。

## 告警事件和实收

临时Web通知继承工作区Only failure notifications。
在固定d024088上临时设置可识别的预部署失败命令，打印HUA_DRILL_ALERT_dab7ce230e53c8ed并退出42。
dep-dc8gjpijnfac73dr7ij0于06:20:01Z明确Pre-deploy failed/Exited with status42；David Gao在当前会话实际确认对应Render邮件已收到。
之后已恢复npm run payload -- migrate。此为普通Web平台失败通知实收，不能扩写为Cron、独立检查器或备份过期邮件已上线；一次性任务失败也不因此视为支持Email。

## 实际监督器的云端故障验收

只在临时Web的私有运维入口调用d024088原main、真实nextSupervisor及真实PG15/R2；使用上述恢复库和独立媒体，不改产品文件。
首次夹具媒体根为软链接，capture.inventory安全拒绝；保留失败状态和链接，将已校验的1图复制到独立真实目录，未放宽安全检查。
单轮标记避免平台重启重复注入故障。修正后06:27:09Z—06:27:36Z实际通过：

1. 真正配套捕获、R2上传及逐对象读回哈希核对；新完整批次auto/20261203T062714817Z-5ce9401384ed7fb68a91b032d9e4cea0。
2. 控制读回损坏：publish阶段失败，旧latest和lastSuccess不变，恢复health200/admin401。
3. 控制未知PG客户端：freeze阶段拒绝，旧索引和成功时间不变，服务恢复。
4. 停止并重开原监督器：持久状态可读，继续提供health200/admin401。
5. 注入恢复就绪失败：原运行入口要求非零退出，状态failed/inProgress=false，旧完整索引不变；平台随后实际重新拉起，单轮标记阻止重复注入。

回执status=passed-and-platform-restarted，开始06:27:09.218Z，故障完成06:27:33.408Z，平台恢复06:27:36.103Z。只是本次受控样本，不是RTO承诺。
入口脚本SHA256为4ebdf4d3e1859647b8e07e4058eae1ca815487677e14a2f263500166e8595910，预先校验、私有持久文件、仅本演练ID/SHA/集群，未入Git。
实际日志来自dep-dc8gm1c9v7es73959p90及其同版本Restart service，云端私有证据保存到演练桶evidence/fault-*。
外部只读探针共1490组，确实捕获34组health200/admin503维护组合，也记录重启期间502；最终一组06:36:24Z为200/401，探针已结束。原始探针仅本机忽略归档。突发断电期间的中断恢复未另行注入，不把本轮就绪失败等同于所有中断情形。

## 收尾、验证和下一步

已将Docker Command改回node scripts/render-runtime.mjs web，正常迁移命令已恢复；固定d024088的dep-dc8go77lot8c73ao7he0于06:29:45Z实际Live。新实例czvp8实核正常render-runtime及trial-backup-runtime进程，故障入口不在运行，SHA/门禁/每日及启动触发/workers关闭均通过。临时站与原站外部health200、匿名admin401及noindex均实际核对。
每日关闭、不建Cron、不启用检查器或过期告警。原测试站hua-trial-web、原DB/图片盘和原备份桶未改。
验收时临时资源、失败库、恢复库及两套凭据尚未释放；后续用户已批准删除，实际释放结果见下节。演练桶证据至少保留14天至2026-12-17。
原始截图、终端日志、备份、凭据及验收脚本分存本机忽略目录、私有演练桶和临时盘，不提交Git。云端原始receipt位于上文私有R2 key，本机未下载；本记录及resource-plan是汇总记录。
本记录只改两份docs，无仓库依赖/env/schema变化；临时平台环境与数据库变化已在上文列清。

Node24.22.1完整npm run check完成：lint0错误/439条继承警告，Prettier通过，1202源文件行长通过，typecheck通过，1251/1251测试通过，无失败、取消或跳过。首次沙箱执行的loopback监听受EPERM限制；经授权重跑原检查后通过，没有为绕过限制修改源码或测试。
本地检查日志在.local/trial-drill-cloud-20261203/final-check-authorized.log；云端集成证据及测试范围见上文。
独立只读复核未发现Critical/Important问题；一项证据位置说明建议已补充，复核未独立读取私有R2回执、邮件正文或账单。
最终提交前fetch发现PR187已合并，已快进整合main b7a381c；两份文档无冲突，实际云端仍固定d024088。最终组合npm run check实际退出0，1264/1264测试通过（0失败/取消/跳过），类型、格式及行长通过，lint仍为0错误/439警告；日志final-main-combination-check.log。此前1251结果仅对应整合前版本。最终提交与草稿PR以当前PR实际回执为准；本次文档提交的云端CI尚待运行，不能沿用PR185的绿色结果。

## 用户批准后的资源释放（2026-12-03）

用户针对列明的临时Web、PG（含恢复库）、1GB图片盘及两套演练凭据明确回复“批准”；未扩大删除范围。

- Render在逐项核对名称并提交最终确认后，删除srv-dc8fquqjnfac73dotqpg及dpg-dc8dan7f3r2c73ehlr3g-a。PG集群删除包括基础库、成功恢复库及两个失败空库；随Web移除其附属1GB图片盘及盘内私有运维文件。平台返回资源列表，收费明细将两项资源标为Deleted，Web明细含Disk。
- Cloudflare逐项删除hua-drill-dab7ce230e53c8ed-checker和hua-drill-dab7ce230e53c8ed-executor；刷新Account API Tokens后，只剩原hua-trial-backup-checker/executor，演练两项均消失。没有读取、复制或显示密钥值。
- 保留huacompanion-trial-drill-dab7ce230e53c8ed；控制台实核Public Access Disabled，evidence/cloud-restore-FLhGaz/receipt.json以及fault-1796279253409-1.json、fault-1796279256103-1.json仍在。原备份、输入对象及新成功批次未删除。David Gao负责至少保留至2026-12-17，没有设置自动删除。
- 06:50:05Z（东京15:50）前实核原站/api/health=200、匿名/admin=401，二者noindex,nofollow；演练地址两路径均404。原Web、PG、盘及原R2桶未修改；每日调度/启动触发仍关闭，无Cron。
- 当前Render未出账页面显示临时Web0.05 USD、临时PG0.12 USD，共0.17 USD；附属盘显示1.35 GB-hours、0.00 USD（显示精度），PG计算4.21小时。此为当时界面金额，非最终账单；R2/税及结算延迟须另核，不能把显示0.00解释为盘免费。

本次仅追加这两份文档；仓库代码、依赖、env及schema无变更，平台环境随临时服务删除，原站配置未改。本机忽略归档继续保留；云端原始回执仍仅在私有R2，未下载到本机。PR188保持草稿，不自动合并。

释放记录追加后重新运行npm run check实际退出0：1264/1264通过，0失败/取消/跳过；lint0错误/439继承警告，类型、格式和1207文件行长通过。日志.local/trial-drill-cloud-20261203/resource-release-check.log。没有运行新的数据库迁移或部署。最终推送的CI以PR188新提交实际结果为准。

## PR188后续CI导航就绪修正

用户要求继续处理未合并PR；在同一任务分支接手，保留PR190独立分支，无合并/部署授权扩大。最新origin/main仍b7a381c。
旧b8260b0的push CI 47053265003成功，PR CI 47053271194仅CRM作业失败；具体job144070376020，堆栈在customer-inquiry-entry-browser.ts的open等待谓词中，document.body.innerText遇到null提前抛TypeError。此时等待循环未到原30秒上限；不是数据库权限断言失败。

最小测试辅助变更：在原inquiry-entry-browser-driver导出文本读取函数并由该调用点复用，仅正向open导航等待允许body缺失时返回空字符串；其余text读取保持原有严格失败，防止否定等待将缺body误判为隐私正文撤除。没有捕获/忽略其他异常，没有提高超时、增加自动重试、移除数据库指纹或业务权限断言；业务src、runner、CI工作流及产品开关均未改。
新增inquiry-entry-body-readiness.ts以真实无凭据的独立无头Chrome验证：稳定移除body时返回空字符串，实际body出现后能读到指定标记，其他Runtime.evaluate异常仍失败；接入原inquiryEntryBrowser起点，保证CRM CI实际执行。同一回归修正前退出1，出现与云端相同TypeError；修正后退出0。原始RED/GREEN日志在本机.local/trial-drill-cloud-20261203/inquiry-body-{red,green}.log，不入Git。

本机55443已有PostgreSQL，PID39129、cwd为另一工作区crm-phase-a-core的.local/crm/pgdata；没有停止、接管或连接其数据库。当前工作区没有匹配runner身份守卫的独立集群，因此本机完整CRM未运行；不改固定端口/realpath守卫来借用别人的集群。完整CRM与额外modules、备份镜像和构建检查以新提交两套CI实际回执为准。

该修正只涉及三个测试辅助文件和两份已有验收记录，不叠加PR190的工作稿；PR188保持Draft，不自动合并。临时云资源释放和原站开关状态不因测试改动变化。

首次测试辅助复核有两项建议，按实际影响归为重要并同轮修正：全局宽容读取会削弱否定隐私断言，新增严格缺body必须拒绝的真实Chrome回归先RED（Missing expected rejection），再将宽容限定open正向等待；异常回归改为通过entryBodyText本身读取真实DOM中受控抛错的body getter，验证严格/等待两模式均不吞错。没有二次复核，以同轮RED→GREEN及完整检查验证，不留延期项。修正后日志inquiry-body-review-{red,green}.log保存在本机忽略归档。

复核修正后npm run check再次实际退出0：1264/1264，lint0错误/439继承警告，类型/Prettier/1208源文件行长通过；日志pr188-navigation-final-check.log。真实Chrome严格/等待边界回归退出0。最终提交及完整云端两套CI将以PR188实际回执更新，不声称本机完整CRM已通过。
