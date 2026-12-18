# 客户分类、会员及 AI 售前设计交接

[经营者小结](../shanghai-customer-ai-design-summary.md) · [完整评审稿](../superpowers/specs/2026-12-18-shanghai-customer-ai-design.md)

- 设计基线为 `fae0667f3f6710634978a98402c468f39c175a62`，分支为 `codex/shanghai-customer-ai-design`。本批只新增上述两份文档及本交接，独立于 [50 条题库](https://github.com/yaemart/huacompanion-ai/pull/263) 和 [P3a F02](https://github.com/yaemart/huacompanion-ai/pull/264)。正文使用题库固定提交，不依赖未合并文件。公共索引由后续整合者按合并顺序串行更新。
- 评审核对 CRM 个人／企业字段与筛选、现有登录与显式关联历史、客服检索与同意边界、题库预期、经营手册、P1–P5d 与 F01／F02 位置。建议的经营参数与功能增量均待相应负责人确认。
- 本机 Node 24.22.1 运行 `npm run check` 退出 0，单元测试 1553/1553，ESLint 0 错误、440 条警告，类型、格式和 1616 个源码文件行长通过。静态核对了三份文档的 17 个相对链接及对应题库提交内 28／22 的实际标注数量。本批没有运行数据库集成或真实模型评测。
- 本次只提供评审稿。没有改应用代码、依赖、数据库、环境变量或产品开关，没有部署或接触真实模型、客户及交易。本轮的下一份业务交付建议是隔离资料及来源映射，资金主线继续按 P3a 计划实施。
