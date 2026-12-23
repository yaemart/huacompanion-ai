# 上海 P3b 退款与结算规划交接

2026-12-23 · [一页小结](../shanghai-p3b-settlement-plan-summary.md) · [分批计划](../superpowers/plans/2026-12-23-shanghai-p3b-refunds-settlements.md) · [F20 验收记录](shanghai-p3a-acceptance.md) · [第 18 章](../planning/shanghai-first-orders/18-release-roadmap.md)

## 基线与顺序

- [F20 分支 #1524](https://github.com/yaemart/huacompanion-ai/actions/runs/51201887812) 与 [PR #1525](https://github.com/yaemart/huacompanion-ai/actions/runs/51201894310) 均为 `ee186ad` 的 8/8。复核 #297 无冲突、无待处理评审意见后按用户决定合并。
- [#297](https://github.com/yaemart/huacompanion-ai/pull/297) 合入 `a0b5c5f`，[main CI #1526](https://github.com/yaemart/huacompanion-ai/actions/runs/51305248017) 8/8 通过。父提交依次为 `c1ec988`、`ee186ad`，合并树与 F20 分支一致。核实该版主线通过后开 `codex/shanghai-p3b-settlement-plan`，本分支串行整合总计划、P3a 接续说明、第 13／18 章及两个公共索引。未修改独立手机分支。
- 仅 Markdown。无代码、依赖、数据库、迁移、配置、环境变量、部署或真实业务变化。本轮无截图或原始报告上传，检查日志仅留本机忽略目录。推送提交、草稿 PR 和该提交云端结果随 PR 更新。

## 接手重点

P3a 的 coverage 已区分毛额、占额、净覆盖和可补，balances 与 transfer-balance 实际仍传零值。先做版本拒绝和明细回放，复验 F09、F11–F13、F20 后才允许新增退付写入。F20 只证明 180 分钟报工和签认保留 300 元，供价和独立验收缺项保留。P3b-10 与 T18 的完整证据分支分开验证。拟新增的 16 组集成模式尚未注册，P3b-01、02 为单元测试批次。

计划待用户审核，未执行 P3b 功能测试。按用户决定合并计划并核实该提交 main CI 后，下一批从最新主线另开 `codex/shanghai-p3b-01-settlement-math`，仅做金额规则。未确认的 B02–B06 资料继续单列，沿用第 18 章候选日期。

## 本轮验证

- 使用 Node 24.22.1 执行 `npm run check`，退出 0。ESLint 0 错误、437 条既有警告，Prettier、1,774 个源码文件行宽及类型检查通过，单测 1,594 项通过、0 失败、0 跳过。
- 本轮校验改动行中的本地链接、主线文件树、批次顺序、每批五步及对应的测试入口。核对 18 批、90 步、已有 18 个资金模式，拟新增 16 个不重名的集成模式。只改文档，未在本机另跑数据库或浏览器集成，实际分支与 PR 的 CI 结果见 PR。
