# 受限测试站就绪准备：一页小结

2026-12-03；用户已批准本批内联准备。结论范围是“材料与必要提示可评审”，不是部署、功能开放或营业批准。

基线main ff77f7112572a97af565b5c4eb7581e56a645200含PR191 ed2d084；已重新fetch核实。其[push CI47099204659](https://github.com/yaemart/huacompanion-ai/actions/runs/47099204659)由开始运行中到本轮实核attempt1／success、4/4，订阅步骤成功。新分支codex/trial-readiness-preparation，复用原worktree，保留其他任务；草稿[PR193](https://github.com/yaemart/huacompanion-ai/pull/193)。

- [证据矩阵](planning/restricted-trial-readiness/00-evidence.md)：D1及D4a/b/c、PR188云端和PR190内容证据分别标版本／范围，不按历史未勾选项重复开发。
- [配置与恢复审核包](planning/restricted-trial-readiness/01-config-recovery.md)：候选SHA／镜像／目标／迁移／预算／签字字段、环境与后台双重关闭、更新及隔离恢复步骤；历史Blueprint不直接Apply。
- [人工卡](planning/restricted-trial-readiness/02-manual-acceptance.md)：A01–A09有前提、动作、通过／停止条件和证据字段；全部在线卡保持未执行，不把本地390视口当实体手机。
- [经营决定表](planning/restricted-trial-readiness/03-business-decisions.md)：B01–B08映射D01–D04；保留上海三类服务、预算、David管理员／备份职责等确认，不猜签约收款主体、人员、价格、退款或材料期限。

必要提示已修正：trial表单／同意／成功回执／隐私不再称本地数据库；trial回执不带真实业务回复SLA。local原批准回复和preview不保存行为保留。关闭API仅附加精确INTAKE_DISABLED码，不改变503或开关判断；前端只识别自身intake路径的该503组合，仍保留原正文原键，不推断此前未知提交未保存。

Task1提交态真实Next trial／HTTP／Chrome专项退出0：中英390、原生Space／Enter、真实关闭503、失败transport原键重试和全表零写。仅失败transport模拟，无模拟成功；产品门禁保持false。中英文截图已本机查看，文案／控件无横向溢出，未上传。完整check1294/1294、lint0错误／439继承警告、类型和1243文件行宽通过；本批完整CRM→modules串行均实际退出0。一次fresh复核及最终SHA CI在后续PR193补实际回执，不预写未来成功。

一次fresh复核提出2重要／2轻微。两重要同轮修正：Chrome-ready时真实SIGTERM原先留下进程／库，受控异步转发与取消后Chrome／Next／profile／项目／随机库均清理；订阅旧值true导致四个代理例外匿名放行，审核关闭参考补四开关false、具体探针及真实proxy反控后401。修正后check1299/1299、lint0／439、type／1247行宽通过，完整CRM→modules重新串行完成，含正常就绪和真实取消专项；最终提交态及CI结果见PR193。不做二次复核。

本批无依赖、数据库schema／迁移、实际环境或部署配置变化，src/scripts增删243行，重要收尾修正超220软目标23行，低400硬限。没有连接Render／R2、发送真实邮件或支付、操作用户库、创建人员／资源、开放功能或部署。原日志和截图仅本机忽略归档；私有测试项目按原拥有证明清理。closed-controls.json只是审核／测试输入，不是部署配置。

本轮两轻微延期：提示中的原键仅在当前页内存，尚无刷新持久化／可展示键，后续改为保留本页重试的明确指引；E02旧待记结果措辞留后续整理，实际组合结果按交接和PR回执核对。均未借此宣称跨刷新恢复或重新执行已验项。

26ee739推送后的push CI取消回归在Linux暴露Chrome后台成员可重建已删除profile，旧候选未全绿。本轮用真实主／子进程目录写入反例RED→GREEN，Chrome独立拥有进程组先收尾后台成员再删目录；不改变业务源码、断言或时限。最终修正提交的本地组合和两套CI由PR193实际回执闭合。

进程树修正后最新check1300/1300实际退出0，lint0／439、type及1249文件行宽通过；最新完整CRM→modules重新串行均退出0，包含真实Chrome-ready取消及既有权限／原键／1440／390／键盘回归。最终SHA、提交态专项及两套CI以PR193实际回执为准。

后续需单独批准候选部署，执行人工卡；在线客户授权写入需另行托管虚构环境准入设计，不能复制D4c本地标志。正式接单仍需P2责任与交付、P3资金与工时、P4真实接入及适用经营决定批准。旧D4c两轻微测试缺口保持登记，本批不扩大成托管写入。

[独立交接](handoffs/trial-readiness.md) · [设计](superpowers/specs/2026-12-03-trial-readiness-design.md) · [计划](superpowers/plans/2026-12-03-trial-readiness.md)
