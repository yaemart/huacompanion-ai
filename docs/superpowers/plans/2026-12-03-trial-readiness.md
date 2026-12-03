# 受限测试站就绪准备实施计划

> 用户已确认范围与内联实施；使用superpowers:executing-plans，不重复等待同一批准。

**Goal:** 形成可审核的受限站候选准备包，修正trial提示且不开放任何业务。
**Architecture:** 复用原表单／路由、D4c私有源码夹具、CRM随机库和Chrome driver；新增只读文案，无新权限体系。
**Tech Stack:** Node24.22.1、Next16.4.5、Payload3.92、PG15。
**Spec:** docs/superpowers/specs/2026-12-03-trial-readiness-design.md。

## Global Constraints

- BASE ff77f7112572a97af565b5c4eb7581e56a645200；分支codex/trial-readiness-preparation，原native worktree，其他成果保留。
- 不部署／真实服务／用户库／开功能／自动合并；不改依赖／schema／部署配置，源码220目标／400硬限。
- 独立小结／handoff，公共索引留明确整合者串行补；最终SHA CI回执写PR，不能预写未来通过。

## Review Focus

复核修正新增文件：scripts/lib/crm-run-child.mjs、tests/integration/trial-readiness-cancel.ts、tests/crm-child-cancel.test.ts、tests/trial-review-controls.test.ts及docs下closed-controls.json；修改共享测试Chrome driver的可选取消接口，不改产品权限。修正后的源码243，超220软目标23但低400硬限，原因见交接。

- 第一次未知已保存后，下一次关闭503不能宣称此前未保存或丢掉原键。
- 其他503、错误code、support响应不能误判确定关闭；失败必须原正文原键。
- trial提示／同意／回执／隐私一致，未保存不报成功，local批准回复不回归。
- 新私有runner不能读取工作区dotenv或开放产品gate；HTTP拒绝业务表零写。
- 旧云端恢复／旧复选框不变成新SHA或多角色／手机实测；D01–04未定不填造。

## Task 1: trial文案与确定关闭提示

**Files:** Create src/lib/trial-form-copy.ts、tests/trial-form.test.ts、tests/intake-closed-route.test.ts、tests/integration/trial-readiness.ts、tests/helpers/trial-readiness-browser.ts；Modify InquiryForm.tsx、InquiryReceipt.tsx、Site.tsx、api/intake/route.ts、scripts/test-crm.mjs。
**Interfaces:** trialFormText(locale,key):string只读中英文；intakeClosed(status,result):boolean只检查精确503/code；路由原关闭分支返回附加code。新runner trial-readiness复用私有项目，产品开关false，与既有acceptance模式分开。

- [x] Step1 RED：实际SSR／组件测试trial无本地数据库、无回复SLA、local兼容；原POST关闭先缺code失败，正文／保存调用计数0；失败原键测试与真实trial runner未知模式先失败。
- [x] Step2 GREEN：最小文案／分支修正；NEXT_PUBLIC变量静态读取；明确关闭仍保留原请求，unknown不被降格。
- [x] Step3 专项：node scripts/test-crm.mjs trial-readiness；实际Next／HTTP／Chrome中英及390，原键重试、失败transport与表指纹。Expected退出0、产品gate关闭、无真实外发。
- [x] Step4 Commit：check后提交，提交态task-done重复专项。Expected工作区本任务变更明确。

## Task 2: 审核包、人工卡与经营待确认

**Files:** Create docs/planning/restricted-trial-readiness/{00-evidence,01-config-recovery,02-manual-acceptance,03-business-decisions}.md、docs/trial-readiness-summary.md、docs/handoffs/trial-readiness.md；Modify docs/crm-d1-release-evidence.md及旧11准备包顶部接续链接。
**Interfaces:** 引用Task1的精确关闭契约、构建变量和新专项；E证据／A人工卡／B经营决定ID一致；不把待填部署字段作为可执行配置。

- [x] Step1 核对：main／PR191／PR188／PR190及经营工作稿；区分当前源码、历史云端、未执行、待确认。Expected不重复建设资源／权限。
- [x] Step2 成文：版本与配置矩阵、关闭／恢复顺序、人员／数据／材料限制、逐步验收卡和D01–04表，保留已有确认。Expected每卡有前提、动作、通过、停止、证据字段。
- [x] Step3 验证：npm run check；完整npm run test:crm→npm run test:modules串行；链接／状态人工复核，提交文档。Expected实际退出0、无旧结果替代。
- [ ] Step4 交付：一次fresh复核，重要项单轮修正；推送fetch一致，草稿PR，最终SHA两套CI／全部作业／订阅步骤与Docker实际核实。最终云端结果由PR回执闭合，不循环提交预写自身CI。

补充验收：真实Chrome已启动后SIGTERM原库拥有者、SIGINT外层受控调用，等待本轮进程／profile／随机库／项目收尾；四个订阅代理例外用旧值true正控、关闭参考覆盖后401反控，以及真实本地HTTP无令牌探针。两重要均须RED→GREEN，再跑完整组合；不派第二位复核者。最终Step4云端部分由PR193精确SHA回执闭合，未发生不预写。

CI实核修正：tests/entry-browser-cleanup.test.ts与tests/helpers/entry-browser-cleanup.ts复现主进程退出后后台成员重建profile，driver使用本轮独立Chrome进程组先收尾再删目录。26ee739的push失败不能作为最终通过；保留原profile断言及命令时限，修正后完整检查、CRM／modules和新SHA两套CI重新核实。

提交态专项修正：tests/trial-checkpoint.test.ts以真实子进程暂停在打开未写边界，tests/helpers/trial-checkpoint.ts完整写同目录独占临时文件后rename发布，原有trial-readiness生产者调用它；父进程不得读半份JSON。不扩展到业务持久化，2f53315不作为最终候选；重新核实完整组合与最终提交CI。
