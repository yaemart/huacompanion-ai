# 目录版本维护阶段小结

在PR #211合并后的`d71b0b4`基线上，新建`codex/shanghai-version-maintenance`继续P2a Task 5。已实现默认关闭写入的受限HTTP、经理/管理员工作台、价格/成本版本维护和隔离随机CRM库门禁。PR前复核新增并修复取消草稿修订后新表单残留旧值的问题；空白草稿不预填经营数据，开关仍关闭。

上海新机已准备独立PostgreSQL 15.15/`crm_owner`/`127.0.0.1:55443`，真实目录为本worktree忽略目录`.local/crm/pgdata`。专用集群保持运行；最终定点HTTP/Next构建/Chromium验收、`npm run check`（1436/1436）退出0；完整`npm run test:crm`及`npm run test:modules`此前也通过。所有runner随机虚构库已清理，未触碰其他数据库或真实资料。

最终提交`1a2f7519791146c3c9d7382c1a24ad951fa49e70`已推送到`codex/shanghai-version-maintenance`，并建立面向main的草稿[PR #212](https://github.com/yaemart/huacompanion-ai/pull/212)。该精确SHA的push CI [47706809603](https://github.com/yaemart/huacompanion-ai/actions/runs/47706809603)和pull_request CI [47706852538](https://github.com/yaemart/huacompanion-ai/actions/runs/47706852538)均attempt 1、4/4作业成功。PR仍未合并；未部署、未开放功能。Render真人验收不在本轮范围。独立复核和用户合并决定仍待完成；真人经营依据、正式价格及P2b责任快照仍未核实。详见[独立交接](handoffs/shanghai-version-maintenance.md)。
