# D3b2c 旧轨严格确认与原键恢复交接

[一页中文小结](../crm-d3b-legacy-recovery-summary.md)、[设计](../superpowers/specs/2026-12-03-crm-d3b-legacy-recovery-design.md)、[实施计划](../superpowers/plans/2026-12-03-crm-d3b-legacy-recovery.md)、[草稿PR186](https://github.com/yaemart/huacompanion-ai/pull/186)。

## 基线与协调

GitHub实核PR183 merged3874c5065ca20b0ac69501db8cc564aca4ebb74c，包含84371210d63f39e27b587be54b6efcaf129786b0；fresh fetch后最新origin/main同3874c50，开始时工作区干净。新建codex/crm-d3b-legacy-recovery，复用原生linked worktree，未新建或清理其他任务目录。
Node24.22.1与既有npm-ci锁定依赖；锁未变。基线check1215/1215、lint0／440、1195文件行宽退出0。
PR186早建草稿，说明本轮负责报价／旧轨恢复文件；不写公共handoff/progress，两者仅由后续明确整合者补简短索引。本独立交接与PR入口不依赖公共文件更新。

## 最终行为与兼容

旧轨公开报价附updatedAt。六字段包括confirmationTrack:"legacy"，复用严格事务／回执；完整锁后检查当前客户会话、真实track和当前旧关联，回执前仍检查权限。marker进入canonical，不能跨轨重释UUID。隐藏与不存在报价保持相同404；原子记录、通知队列与回执共同提交。
旧三字段路径保留服务兼容；五字段legacy拒绝、三字段v1拒绝、六字段v1即使有残留旧关联也拒绝。没有扩大旧轨或新轨权限，没有打开转换入口。
客户端草稿track标记仅legacy可选，v1旧格式和五字段正文保持；原始正文／键／版本和revision所有权复用，跨轨存储只冻结隐藏不改意图。原生身份及原目标重核后才重试，unknown遇409不弃键，known409明确重读再同意。
旧轨一个共享控制器、每版本行同意；局部重读先清业务／咨询／会话／通知资料，但保留身份stamp与退出，避免失权原目标反复重挂载。身份刷新／换号仍新代次。通知已读沿当前已核验portalStamp，不让无关通知写入屏蔽同会话确认401；忙碌门禁保留。

## 实际验证过程

- 原六字段草稿缺失8反例RED，公开updatedAt为undefined RED，UI target未绑定track RED，同legacy刷新误清键RED；修后核心及服务专项通过。
- 不可见报价曾出现Inquiry unavailable而不存在报价为另一404，实测RED后仅将当前关联404映射为统一报价404，依赖异常不统一吞掉。
- 读取存储失败时native200轨道拒绝曾吞回调，RED后按当前请求／原槽保护独立撤页面，保留原键；已知新槽仍隔离。
- 父busy控件未冻结、通知已读误推进身份epoch两反例RED→GREEN；父会话及新协议37/37通过。
- PG专项验证当前关联／原生会话、同键精确回放、link-revoke及logout真实281等待后零写、四处原子故障、同键并发以及v1残留旧关联不降级。
- 首次HTTP编译因新fixture links[]隐式any失败，补类型；下一轮合法长scope溢出视口RED，补旧轨article换行，390图片实际核对通过。
- 键盘测试仅keyDown/keyUp无Enter click，捕获原键null及无核验请求；采用仓库既有text/unmodifiedText回车序列，实际click且恰好一次POST通过，没有手动调用onClick替代。
- 完整重建customer-access-http实际退出0：原生GET／403／404／409及全表零写，MOCK严格六字段回放／丢响应重载／fresh及unknown409／迟到403和200 A→B→A／退出／同客户重复刷新及实际切轨冻结。1440／390、原生Space/Enter通过。
- 首轮完整CRM停在旧轨精确快照新增updatedAt，更新完整期望白名单，其余字段断言不放宽。新增真实旧轨commit丢响应后全新进程回放已在本轮完整CRM实核通过，全部表指纹一致。
- check第三轮实际1229/1229，lint0／439（较基线少1）、类型及1200文件行宽通过；其后通知epoch反例修正及新增夹具须本轮再核，不沿用。
- 通知epoch修正后的check第四轮实际1230/1230、lint0／439、类型和1200行宽通过。旧父内联确认的2项单测已改为父controller拒绝撤资料断言，真实按钮由新HTTP覆盖；受控React辅助补函数setter和真实共享锁语义，不放松身份断言。
- 修正后完整npm run test:crm和npm run test:modules均实际退出0，包含新增旧轨全套及既有全部检查。一次独立复核、提交后重建及精确SHA两套CI仍待实际完成；最终SHA／CI回执写PR186，防止为回填CI形成循环提交。

当前业务src／runner增删395行（含新48行LegacyConfirmation），不压缩语句或加豁免；测试／文档不计。已移交的旧轨历史服务测试继续运行，旧三字段请求不自动生成新原键。

## 边界与未完成

产品release literal false，客户配置未对真实环境操作；只有guarded随机虚构库临时fixture配置。无部署、真实邮件／支付／服务商、用户库、自动合并、依赖、环境或数据库schema变化。D4真实产品成功、丢响应及并发放行独立，本批UI成功和丢响应仅模拟；服务PG成功不当作产品放行。
本地subscriptions缺demo state未运行，本地Docker备份集成未运行，最终精确SHA的两套CI各自四作业和订阅步骤另实核。原始日志、截图及诊断在 `.local/d3b2c` 忽略归档未上传；临时重放夹具仅本轮自建目录清理，不动其他任务文件。
全部裁量与代价见一页小结；PR183两轻微提示继续延期，不混入本批。旧轨仍按原关联，完整授权分权与产品开放不由本批自动完成。
