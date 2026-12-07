# 目录版本维护阶段小结

2026-12-07状态更新：[PR212](https://github.com/yaemart/huacompanion-ai/pull/212)已合并至main `893a980872bd205d6adbe30ebdd2f9f2179504b8`；独立复核已完成，门禁顺序问题已在合并前修正。合并提交CI及仍待补强项见[P2a收口小结](shanghai-p2a-closeout-summary.md)和[验收对照](handoffs/shanghai-p2a-closeout.md)。未部署、产品写入继续关闭，P2b尚未接线。

以下保留合并前阶段记录，其中“草稿／未合并／复核待完成”为当时状态，以本节及收口交接为准。

在PR #211合并后的`d71b0b4`基线上，新建`codex/shanghai-version-maintenance`继续P2a Task 5。已实现默认关闭写入的受限HTTP、经理/管理员工作台、价格/成本版本维护和隔离随机CRM库门禁。PR前复核新增并修复取消草稿修订后新表单残留旧值的问题；空白草稿不预填经营数据，开关仍关闭。

上海新机已准备独立PostgreSQL 15.15/`crm_owner`/`127.0.0.1:55443`，真实目录为本worktree忽略目录`.local/crm/pgdata`。专用集群保持运行；最终定点HTTP/Next构建/Chromium验收、`npm run check`（1436/1436）退出0；完整`npm run test:crm`及`npm run test:modules`此前也通过。所有runner随机虚构库已清理，未触碰其他数据库或真实资料。

实现提交`1a2f7519791146c3c9d7382c1a24ad951fa49e70`及其后的文档回执提交`e9987f4526a2a478dbab2fc025ce1d0469dcaedc`均已推送到`codex/shanghai-version-maintenance`。两提交各自的push/PR CI均attempt 1、4/4作业成功，精确回执见[独立交接](handoffs/shanghai-version-maintenance.md)；当前head与最新检查以草稿[PR #212](https://github.com/yaemart/huacompanion-ai/pull/212)为准。PR仍未合并；未部署、未开放功能。Render真人验收不在本轮范围。独立复核和用户合并决定仍待完成；真人经营依据、正式价格及P2b责任快照仍未核实。
