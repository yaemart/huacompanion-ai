# D3b2c 旧轨严格确认与原键恢复交接

[一页中文小结](../crm-d3b-legacy-recovery-summary.md)、[设计](../superpowers/specs/2026-12-03-crm-d3b-legacy-recovery-design.md)、[实施计划](../superpowers/plans/2026-12-03-crm-d3b-legacy-recovery.md)、[草稿PR186](https://github.com/yaemart/huacompanion-ai/pull/186)。

## 基线与协调

GitHub实核PR183 merged3874c5065ca20b0ac69501db8cc564aca4ebb74c，包含84371210d63f39e27b587be54b6efcaf129786b0；fresh fetch后最新origin/main同3874c50，开始时工作区干净。新建codex/crm-d3b-legacy-recovery，复用原生linked worktree，未新建或清理其他任务目录。
Node24.22.1与既有npm-ci锁定依赖；锁未变。基线check1215/1215、lint0／440、1195文件行宽退出0。
PR186早建草稿，说明本轮负责报价／旧轨恢复文件；不写公共handoff/progress，两者仅由后续明确整合者补简短索引。本独立交接与PR入口不依赖公共文件更新。

## CI期间整合最新main PR185

再次fetch实核main已前进到d024088fa34d48b07501e3687074dce66814887a；[PR185](https://github.com/yaemart/huacompanion-ai/pull/185)实际于01:54:09Z合并，源9761d2b0b075e889def1ae6a909f4cbf988abcac。已阅读[该独立交接](trial-drill-bucket.md)，backup配置／桶隔离测试及订阅shutdown验收preload变化需要纳入当前组合；没有D3b代码重叠。
以merge提交d20020be21327b8c152b771224c1f467f61754d4无冲突整合最新main。PR185所有文件逐字保留，公共handoff／progress原索引仅随main带入，本任务没有另写索引；D3b业务源码与4002bdb逐字相同，对最新main的本批src／runner增删仍400。不是把本PR自动合入main。
组合check1251/1251、lint0／439、类型及1202文件行宽通过，完整npm run test:modules和npm run test:crm均实际退出0。5cb6fed的提交后task-done重建customer-access-http实际退出0，含受控旧轨identity门禁、原生排队退出及全部既有浏览器场景；日志为check-main185、modules-main185、crm-main185和taskdone-main185-final。本次仅补中文结果记录，业务源码未变；最终记录提交后的HTTP及精确两套CI逐作业／订阅步骤回执写PR186，避免回填CI形成循环提交。原3874基线、1a及4002的结果各按其原版本记录，不当作最新组合已通过。
4002bdb的pull_request CRM attempt1另暴露未改动的旧咨询导航探针：Page.navigate后body暂为空，读取innerText抛TypeError。原拟只补跑该失败作业，GitHub因整套运行未结束而拒绝；随后发现main前进，安排改为整合后新SHA完整CI，没有实际补跑旧SHA。该旧探针等待body的加固延期，代价仍可能偶发失败；首次失败记录保留于[原运行](https://github.com/yaemart/huacompanion-ai/actions/runs/47014070921)。不修改旧咨询用例来追绿。
没有配置TRIAL_BACKUP_DRILL_ID或其他实际环境、没有部署／创建资源／启动预算；PR185运维可选项仅保留已合并源码。用户本批不部署、无真实服务或用户库的边界保持。

## 最终行为与兼容

旧轨公开报价附updatedAt。六字段包括confirmationTrack:"legacy"，复用严格事务／回执；完整锁后检查当前客户会话、真实track和当前旧关联，回执前仍检查权限。marker进入canonical，不能跨轨重释UUID。隐藏与不存在报价保持相同404；原子记录、通知队列与回执共同提交。
旧三字段路径保留服务兼容；五字段legacy拒绝、三字段v1拒绝、六字段v1即使有残留旧关联也拒绝。没有扩大旧轨或新轨权限，没有打开转换入口。
客户端草稿track标记仅legacy可选，v1旧格式和五字段正文保持；原始正文／键／版本和revision所有权复用，跨轨存储只冻结隐藏不改意图。原生身份及原目标重核后才重试，unknown遇409不弃键，known409明确重读再同意。
旧轨一个共享控制器、每版本行同意；局部重读先清业务／咨询／会话／通知资料，保留身份stamp与退出，并新增独立read generation保护所有成功、拒绝、坏正文及catch，避免同会话旧读覆盖新范围。身份刷新／换号仍新代次。通知已读沿当前已核验portalStamp，不让无关通知写入屏蔽同会话确认401；忙碌门禁传至真实恢复面板和行控件，捕获的旧handler也用当前ref核验。
显式退出排队获取native exclusive认证锁，不能因本页shared读未结束就漏发。失焦／聚焦不取消本页认证意图，跨页认证storage变化仍隔离；原键直到native匿名／换号证据才清理，退出503仍为原客户时保键。无超时自动提交，等待当前持锁读取结束；原生请求仅发一次。
复用QuoteRead替换旧轨重复的未校验金额展示，坏币种／不一致明细只显示单报价错误，免费合法历史和其他服务／退出保留。新五／六字段strict在历史回执／事件分支之后、任何新写入前validateQuote＋合计／正安全整数revision核验，不可读新报价409且全表零写；旧三字段兼容不重写，已确认回执不因后来坏条款／金额被重做。

## 实际验证过程

- 原六字段草稿缺失8反例RED，公开updatedAt为undefined RED，UI target未绑定track RED，同legacy刷新误清键RED；修后核心及服务专项通过。
- 不可见报价曾出现Inquiry unavailable而不存在报价为另一404，实测RED后仅将当前关联404映射为统一报价404，依赖异常不统一吞掉。
- 读取存储失败时native200轨道拒绝曾吞回调，RED后按当前请求／原槽保护独立撤页面，保留原键；已知新槽仍隔离。
- 父busy控件未冻结、通知已读误推进身份epoch两反例RED→GREEN；父会话及新协议37/37通过。
- PG专项验证当前关联／原生会话、同键精确回放、link-revoke及logout真实281等待后零写、四处原子故障、同键并发以及v1残留旧关联不降级。
- 首次HTTP编译因新fixture links[]隐式any失败，补类型；下一轮合法长scope溢出视口RED，先补旧轨article换行，末尾复核改为复用QuoteRead自带换行，390图片实际核对通过。
- 键盘测试仅keyDown/keyUp无Enter click，捕获原键null及无核验请求；采用仓库既有text/unmodifiedText回车序列，实际click且恰好一次POST通过，没有手动调用onClick替代。
- 完整重建customer-access-http实际退出0：原生GET／403／404／409及全表零写，MOCK严格六字段回放／丢响应重载／fresh及unknown409／迟到403和200 A→B→A／退出／同客户重复刷新及实际切轨冻结。1440／390、原生Space/Enter通过。
- 首轮完整CRM停在旧轨精确快照新增updatedAt，更新完整期望白名单，其余字段断言不放宽。新增真实旧轨commit丢响应后全新进程回放已在本轮完整CRM实核通过，全部表指纹一致。
- check第三轮实际1229/1229，lint0／439（较基线少1）、类型及1200文件行宽通过；其后通知epoch反例修正及新增夹具须本轮再核，不沿用。
- 通知epoch修正后的check第四轮实际1230/1230、lint0／439、类型和1200行宽通过。旧父内联确认的2项单测已改为父controller拒绝撤资料断言，真实按钮由新HTTP覆盖；受控React辅助补函数setter和真实共享锁语义，不放松身份断言。
- 修正后完整npm run test:crm和npm run test:modules均实际退出0，包含新增旧轨全套及既有全部检查。一次独立复核已经完成，发现1严重／4重要／0新增轻微，以下单轮修正；提交后重建及精确SHA两套CI仍待实际完成；最终SHA／CI回执写PR186，防止为回填CI形成循环提交。

## 末尾一次复核及单轮修正

整分支3874c50..413bb39 fresh只读复核1严重／4重要／0新增轻微，全部接受，未做第二轮复核：

1. 严重：同stamp旧聚合成功可恢复已撤资料，旧401／503／坏正文可撤新页面。四个RED→GREEN用实际h3文本正控断言，现有A→B→A空断言也改为真实文本匹配；独立read generation约束全流程。
2. 重要：本页shared读中退出没POST且先丢键。own-reader与503反例RED→GREEN，显式退出排队、匿名证据前保键。追加捕获旧reload在排队时遗留scope hint的RED→GREEN，无参refresh在首await前消费提示，即使authPending也清理；失焦／聚焦不吞排队意图。
3. 重要：旧轨坏币种RangeError及错误合计。坏历史父页面RED→GREEN，复用QuoteRead；浏览器另注入坏币种、坏合计、合法免费历史，断言单报价提示、其他服务和退出保留，不向数据库存坏币种。
4. 重要：后端strict新确认没完整核验报价。PG金额不一致仍确认的RED→GREEN，补新写入全校验；两轨金额／空条款／revision0均409、全表指纹零写。共享测试夹具由空lines／非零total改为有效明细，不删除旧测试；已提交回执在后来坏条款／合计时仍精确重放。
5. 重要：父busy只锁行，恢复面板仍能重试／弃冲突／核验。unknown、conflict和empty三反例RED→GREEN，实际panel及旧闭包都禁止动作；provider只传busy至共享hook，不旁建门禁。

纯测60/60，完整customer-access-confirm退出0；check1240/1240、lint0／439、类型／1200文件行宽通过。单轮全部修正后的完整npm run test:crm、npm run test:modules均实际退出0（check-review-final／crm-review／modules-review日志），包含最新生产构建和浏览器测试。新增浏览器以native WebLocks实核本页shared读持锁时logout排队，释放后恰好一次POST、匿名证据前原键保留；注入坏币种和坏合计均单报价提示，合法免费历史、其他服务及退出保留。最终390截图已重新实际查看。最终提交后HTTP与精确SHA两套CI逐作业／步骤回执写PR186，避免回填SHA导致循环提交。

当前业务src／runner增删400行（含新36行LegacyConfirmation），不压缩语句或加豁免；测试／文档不计。已移交的旧轨历史服务测试继续运行，旧三字段请求不自动生成新原键。

## 边界与未完成

产品release literal false，客户配置未对真实环境操作；只有guarded随机虚构库临时fixture配置。无部署、真实邮件／支付／服务商、用户库、自动合并、依赖、环境或数据库schema变化。D4真实产品成功、丢响应及并发放行独立，本批UI成功和丢响应仅模拟；服务PG成功不当作产品放行。
本地subscriptions缺demo state未运行，本地Docker备份集成未运行，最终精确SHA的两套CI各自四作业和订阅步骤另实核。原始日志、截图及诊断在 `.local/d3b2c` 忽略归档未上传；临时重放夹具仅本轮自建目录清理，不动其他任务文件。
全部裁量与代价见一页小结；PR183两轻微提示继续延期，不混入本批。旧轨仍按原关联，完整授权分权与产品开放不由本批自动完成。

## 最终CI暴露的测试时序修正

提交1a26633的push CRM attempt1实际失败（[运行](https://github.com/yaemart/huacompanion-ai/actions/runs/47012138567)），停在既有customer-confirm-ui-http旧轨尾部：报价文字已显示，原生身份核验尚未结束，直接点击disabled复选框后找不到可用确认按钮。不能称该SHA全绿或用另一套CI代替。
受控暂停旧轨原生identity，断言核验前控件禁用及零POST；原无等待点击在本机稳定重现同一AssertionError RED。仅改用已存在的agree()原生Space辅助，按实际ready等待并确认勾选后点击，不加延时重试、不放宽断言、不改业务代码，源码预算仍400。新版完整node scripts/test-crm.mjs http实际退出0，check1240/1240、lint0／439、类型及1200文件行宽通过；前述完整CRM／modules对应同一业务源码，最终新SHA提交后重建HTTP并重新实核两套CI。最终提交与回执以PR186为准，未沿用1a或413的结果。
