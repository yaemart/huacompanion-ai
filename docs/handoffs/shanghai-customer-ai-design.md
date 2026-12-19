# 客户分类、会员及 AI 售前设计交接

[经营者小结](../shanghai-customer-ai-design-summary.md) · [完整评审稿](../superpowers/specs/2026-12-18-shanghai-customer-ai-design.md)

- 最初设计基线为 `fae0667`。2026-12-19 已同步到 `a641ab37a774b2e6c6e2de265615df9542075ad4`，分支为 `codex/shanghai-customer-ai-design`。本批只新增上述两份文档及本交接，引用已合入的 [50 条题库](../demos/shanghai-presales-50-dialogues.md) 和 [P3a F02](shanghai-p3a-f02-protocol.md)。两个合并提交各自的 main push CI 已通过，见 [#1365](https://github.com/yaemart/huacompanion-ai/actions/runs/50419926597) 和 [#1362](https://github.com/yaemart/huacompanion-ai/actions/runs/50412750731)。公共索引由后续整合者按合并顺序串行更新。
- 评审核对 CRM 个人／企业字段与筛选、现有登录与显式关联历史、客服检索与同意边界、题库预期、经营手册、P1–P5d 与 F01／F02 位置。建议的经营参数与功能增量均待相应负责人确认。
- 初稿提交时，本机 Node 24.22.1 运行 `npm run check` 退出 0，单元测试 1553/1553，ESLint 0 错误、440 条警告，类型、格式和 1616 个源码文件行长通过。静态核对了三份文档的 17 个相对链接及对应题库提交内 28／22 的实际标注数量。本批没有运行数据库集成或真实模型评测。
- 2026-12-19 同步后的本机验证使用 Node 24.22.1。`npm run check` 退出 0，1574/1574 单元测试通过，ESLint 0 错误、440 条既有警告，类型、格式和源码行长通过。客服专项离线回归 10/10 通过，23 个相对链接全部可解析。题库 01–50 编号连续，28／22 仍为预期分流，真实模型评测另行验收。
- 本次只提供评审稿。没有改应用代码、依赖、数据库、环境变量或产品开关，没有部署或接触真实模型、客户及交易。本轮的下一份业务交付建议是隔离资料及来源映射，资金线的下一计划项为 F03 PG15 运行器与追加存储。
