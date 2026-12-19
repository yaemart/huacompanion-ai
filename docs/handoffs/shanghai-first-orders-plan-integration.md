# 上海首批订单总计划调整与阶段进展整合交接

2026-12-20 · [方案 C 总计划](../superpowers/plans/2026-12-01-shanghai-first-orders.md) · [阶段与逐次合并证据](../planning/shanghai-first-orders/13-implementation-position.md) · [一页小结](../shanghai-first-orders-plan-integration-summary.md)

## 本次整合

- 从 [#269](https://github.com/yaemart/huacompanion-ai/pull/269) 合并提交 `f74935e8871b5f57f311b563e2b6f2acf2658a65` 建立 `codex/shanghai-first-orders-plan-integration`。[main CI #1377](https://github.com/yaemart/huacompanion-ai/actions/runs/50535588343) 七项成功。已核对第一父提交顺序 #266 → #264 → #263 → #265 → #267 → #268 → #269，七次合并各自的 main push CI 均为 7/7。证据表逐行链接原交接与工作流。
- 由本分支统一更新总计划、实施位置、[P3a 接续说明](../superpowers/plans/2026-12-18-shanghai-p3a-funds.md)及两份简短公共索引。既有详细设计、20 批编号、任务正文与验收勾选保持原样。历史记录以原交付日期解读。当前进度按实施位置和新证据核对。
- 业务方已接受工作顺序。客户与 AI 可并行准备评测，经营负责人继续核实 B01–B08。共享权限、报价、资金和运行器按主线串行合并，客服改进另批。草稿建单、企业差异验收、陌生题和 33／42 人工意见均未在此批实现或核销。

## 交接给下一批

本次文档整合 PR 由用户决定合并。合并后核对该合并提交自己的 main push CI，全部成功再从最新 `origin/main` 单独开 F03 分支。若合并窗口内主线再次前移，核实包含关系和最新组合。F03 只建隔离 PG15 运行器与追加存储，保留 #266 的离线恢复检查和 #268 的客服入口。不得把虚构备份恢复作为财务库身份或真实备份的验收依据。

F04、F05 继续独立人员与授权。F05 后、F06 前由运营、客户权限和财务按总计划记录企业三人两晚、自费、改期及复订差异。F06–F07 保留先完成后补签的时间边界，F20 复跑整案。

## 本机核实

Node 24.22.1，使用仓库锁定依赖。原 50 题的受控适配器不访问外部模型。命令和结果如下。

- `node scripts/check-presales-offline.mjs --strict` 退出 0，分流 50/50，严格自动判卷 50/50。
- `node --experimental-strip-types --test tests/finance-amounts.test.ts tests/finance-protocol.test.ts tests/support-presales.test.ts tests/support-privacy.test.ts tests/support-handoff.test.ts tests/shanghai-presales-offline.test.ts` 通过 32/32，零跳过。
- `npm run check` 退出 0，单元测试 1,583/1,583，零跳过。ESLint 零错误、439 条既有警告，格式、类型和 1,649 个源码文件行宽检查通过。
- 比对 Git 与 GitHub 后，七条证据的 PR、合并提交、工作流编号和链接均匹配。核对 101 处相对链接，公共索引历史完整。P3a 的 20 批正文及 100 个步骤与基线一致，仅 F01、F02 共十步已勾选。

只修改 Markdown。未改代码、数据库、依赖、环境变量或产品开关。未在本机执行数据库、HTTP、浏览器或真实模型验收，未部署。原始日志仅留本机忽略目录 `.local/shanghai-first-orders-plan-integration/`，未上传。整合提交的两轮 CI 以本 PR 精确 SHA 的记录为准。
