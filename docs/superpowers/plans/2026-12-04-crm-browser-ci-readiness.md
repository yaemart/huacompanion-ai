# CRM浏览器CI就绪实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans，按用户指定内联；末尾一次fresh整体复核。

**Goal:** 消除PR198记录的503草稿就绪与Chrome目录清理竞态，保留业务断言。

**Architecture:** 撤权测试复用现有unknown条件等待，受控json屏障刻画真实响应头／正文边界；测试专用profile工具跟踪自建浏览器close和目录身份。只改测试及独立交接。

**Tech Stack:** Node24.22.1、TypeScript、现有Chrome/CDP与guarded CRM runner，无新依赖。

**Spec:** [设计与边界](../specs/2026-12-04-crm-browser-ci-readiness-design.md)。

## Global Constraints

- 基线4f13b504ecc78546b9bddc734825f0929d36b5d0，PR198已合并，源c5f947e树相同；main CI47290021672按实际终态登记。
- 分支codex/crm-browser-ci-readiness；产品关闭，不部署、不调用业务外部服务、不操作用户库、不自动合并。
- src／scripts／依赖／schema／.github与公共handoff/progress不改；公共索引由后续整合者串行补。
- 实际503及原键／正文／零写入断言保留；不重试业务请求以掩盖失败，不提高CI上限。
- profile仅本次私有新目录及自建ChildProcess，TERM宽限3000ms，只有自身句柄可KILL；关闭未知不删除目录、不猜成功；文件系统重试最多5次、100ms基数。
- 现有专用crm_owner身份核验后仅创建随机hua_crm_test库，不读旧业务数据、不停共享集群；原始日志截图不入Git。

## Review Focus

1. 真实503头先到／json悬挂：不得提前读unknown或伪造成功，原正文原键完整保留（任务1）。
2. 重载后重试的迟到正文／多请求：只等当前请求及当前槽，不能旧503使重试提前通过（任务1）。
3. 子进程error／exit与close分离，TERM超窗KILL：只有close后能删目录，清理不能提前结束（任务2）。
4. profile路径替换／符号链接／缺失：只删原私有目录，别的文件保持；非ENOENT错误不得吞掉（任务2）。
5. 清理重复、已退出浏览器、spawn失败：同次收尾、timer移除、真实异常仍暴露，不掩盖用例失败（任务2）。

## Task 1: 撤权503原请求就绪

**Files:** Modify tests/helpers/customer-revoke-browser.ts；Create本批中文小结及独立交接。

**Interfaces:** 复用tests/helpers/browser-readiness.ts的waitUnknownRecovery({until,record})；受控json只在原生fetch后持有response.json，保持原生status／正文，不造503。window.__releaseRevokeJSON解除测试屏障；每次setup/reload重新生成状态。

- [x] Step 1: 在real503用例持有json，旧检查点仍期待unknown；跑node scripts/test-crm.mjs customer-access-http，pending/unknown明确RED，其他真实断言不弱化。
- [x] Step 2: 明确断言屏障时pending，保存body/key；释放后用waitUnknownRecovery等unknown，核同body/key；reload及原键重试也等unknown，保留原生Enter、1440/390、零写入和POST次数。
- [x] Step 3: 同一专项重建HTTP退出0，完整npm run check1357/1357退出0；中文阶段记录、提交推送并尽早草稿PR。

## Task 2: 自建Chrome与profile实际收尾

**Files:** Create tests/helpers/browser-profile.ts、tests/browser-profile.test.ts；Modify tests/helpers/customer-access-ui-browser.ts替换仅该用例的mkdtemp／finally；更新独立中文文档。

**Interfaces:** ownedBrowserProfile()返回{directory,track(child,{graceMs=3000}?):close}，track须紧随本次spawn绑定一次；close返回同一Promise，等close再核inode/uid/realpath并rm私有profile，ENOENT幂等，文件系统重试5／100ms。无任意PID或任意目录删除入口。

- [x] Step 1: 写实际临时profile／受控close分离测试及真实Node子进程TERM/KILL回归；接口缺失RED，再刻画旧KILL后立即删除算法的提前删除RED。
- [x] Step 2: 实现close等待、timer清理与目录身份检查；替换单个CRM browser finally，保持错误抛出及原有业务断言。测试覆盖error未close、并发close、正常／强制退出、路径替换／symlink、spawn失败；双失败先RED后用AggregateError保留原断言及清理错误。
- [x] Step 3: 单元8/8、npm run check1365/1365及重建customer-access-http退出0，中文交接、提交及提交后task-done验证。

## 整批交付

任务2提交后一次fresh整批复核，重要问题单轮TDD修正，轻微延期登记；最终fetch核main，推送同PR并核精确SHA两套CI全部作业及订阅／CRM/modules关键步骤。日志仅本机，不自动合并。最终CI回执写PR，避免自述成功再改变SHA。保留worktree及其他资料，仅归档清理本计划scratch。

## 一次整体复核的单轮修正

3重要／1轻微／0严重；重要均按实际影响接受，不派第二次复核。目录最终rm边界替换测试先删错资料RED，改私有隔离路径后GREEN，并验证移动瞬间替换保留资料及位置。SIGKILL false会无界等待、throw会逃逸以及原始进程错误丢失均先RED，现捕获原因；closeMs默认3000ms（1–3000）配合原graceMs，未确认close有界失败留目录，不延长CI或业务测试等待。track返回close.assertHealthy供启动等待抛原错误。
原文档已满足textarea的native反例先RED；修正用performance.timeOrigin证明新文档，空请求数组／可用重试按钮，并在本次重试原生json屏障内核pending同正文同键，释放后等unknown。轻微延期：unit exists()对非ENOENT也返回false，测试断言工具以后单独收口；实际清理非ENOENT仍抛出。
