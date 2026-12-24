# 2026-12-24 剩余开发与上线排期复核

[经营者小结](../shanghai-release-roadmap-summary.md) · [第 18 章](../planning/shanghai-first-orders/18-release-roadmap.md) · [前次交接](shanghai-release-roadmap.md)

从 PR301 的 main `5ecdc4952684f9753647f098d9aec13fa2e3aa5b` 新建 `codex/shanghai-release-calendar-1224`。[主线 #1544](https://github.com/yaemart/huacompanion-ai/actions/runs/51443722752) 八项成功。本分支已整合 [#303](https://github.com/yaemart/huacompanion-ai/pull/303) 合入 `ba349e5`，[main CI #1551](https://github.com/yaemart/huacompanion-ai/actions/runs/51565687216) 8/8 通过。余额回放已通过，剩余 05–18 共 14 批。

资金任务串行维护公共索引、第 13 章、总计划和第 18 章资金基线。本批仅改第 18 章排期等其他段落、经营者两处摘要、手机状态及本交接。公共索引已随 #303 补录。复核手机证据仍为 PR291 草稿 bf43ac9，未合并。

本次将 P3b 余下 14 批、G3–G5、并行专项、经营确认和 P5 候选月份纳入同一日历。1 月中旬重估。未验证实际营业、真实模型或 Android，未部署，无代码、依赖、环境变量和数据库变更。

## 本地验证

原分支在 Node 24.22.1 下 `npm run check` 退出 0，1,619/1,619 通过，无跳过。ESLint 0 错误、437 条既有警告，类型、格式及 1,781 个源码文件行长通过，无例外。5 份 Markdown 的 50 处本地链接、排期覆盖、diff 空白检查通过。用 main 和 04 工作树的第 18 章只读预演合并无冲突，后续提交仍需复核。纯文档未另跑本地数据库或真机集成。日志仅在本机临时目录，最终提交与云端 CI 见 PR。

整合 #303 后重新核对日历、手机进度、经营资料和验收责任。相对新主线仅 5 份 Markdown 有差异，保留 1 月中旬重估与 2 月 24 日至 3 月 5 日条件式窗口。复跑 `npm run check` 退出 0，1,619/1,619 单测、类型及格式通过，ESLint 0 错误、437 警告。51 处本地链接和 05–18 排期覆盖通过。
