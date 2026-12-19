# 上海售前引用错段与误转人工交接

2026-12-19，分支 `codex/shanghai-presales-citations-clarification`。GitHub 确认 #268 的 main 合并提交为 `55fe5023c6bedc79a8138e81704c10b80fc8ac45`。独立 push CI #1374 首次运行完成，7/7 作业成功。此后再次 fetch，核实 origin/main 仍指向该提交，再开本分支。[main CI](https://github.com/yaemart/huacompanion-ai/actions/runs/50492806961) · [本批一页小结](../shanghai-presales-citations-clarification-summary.md) · [上一批基线](shanghai-presales-private-handoff.md)

## 修复与边界

- **02、07 的引用。** 原适配器把“落地”和“账户”、“机场”和“等待时间”分别打成平手，原段落顺序决定了答案。文字接待现在用最新问题的中英文词与已发布段落匹配，给模型优先展示相关段并附原位置。相同分数保留原顺序。只处理能完整放入既有长度预算的纯段落资料。结构化文章、超出预算的内容与仅凭主题取资料的语音入口沿用原投影。检索的来源 ID、修订号和发送前版本检查继续使用原机制。
- **03 的隐私判断。** 当整句只问落地初询需要提供哪些类别的资料，接待和员工摘要使用固定的一般问句。原消息仍在原会话权限范围内。附加证件号、图片、自由文本或其他陈述会回到原隐私检查。翻译检查原文。该规则仅覆盖明确识别的中英文句式。
- **13 的澄清。** 在有 AI 同意的文字接待会话中，第一条消息如果只是笼统地问用车，系统本地问一次租车、驾驶资格或其他事项。无引用、无外部调用、记零 token。消息、员工看到的会话版本与任务完成在同一事务更新。后续回复走正常检索与引用检查。等待人工或已接手的会话保留原状态。
- 通用保护另以虚构的中英文改写、混入实际资料字段、等待中再次留言、旧翻译任务及过期员工操作版本验证。服务端不读取题号、预期段号、评分器或客服示例。

## 复跑记录

使用 `.nvmrc` 的 Node 24.22.1。首次重新运行严格模式实际退出 1，分流 48/50，严格判卷 46/50。修复后的 `--strict` 退出 0，50/50 分流正确、50/50 通过全部自动条件。28/28 可答题引用匹配，22/22 必须人工的会话均未自动分派。20 个有业务事项的接手摘要仍通过各自断言。

```sh
node scripts/check-presales-offline.mjs --strict
node --experimental-strip-types --test tests/support-presales.test.ts tests/support-privacy.test.ts tests/support-handoff.test.ts tests/shanghai-presales-offline.test.ts
node scripts/test-crm.mjs support-handoff
npm run check
node scripts/test-crm.mjs modules
```

逐题对比只有 02、03、07、13 改变了最终答复、分流或段落。第 13 题首轮澄清没有引用，次轮得到带当前修订号的公开答复。第 46 题仍因无适用依据进入人工队列，第 47 题撤回的来源未送出，第 49 题撤回同意后旧答复被丢弃。数据和原始日志仅保存在本机忽略目录 `.local/shanghai-presales-citations-clarification/`。

本机专项单元测试 11/11，通过完整 `npm run check`，1583/1583 项单元测试成功。类型、格式与 1649 个源码文件行长通过，ESLint 为 0 错误、439 条警告。专用 PG15 的 `support-handoff` 退出 0，测试使用运行器自建的随机虚构库，覆盖员工版本冲突、本地零用量、原文可读、模型输入最小化、翻译守卫和等待中再次留言。

完整 `modules` 退出 0，包括相同的客服断言、语音、通话、运营权限与保留策略，以及目录维护页面的 Chromium 键盘和移动宽度验证。运行器已清理本次专属测试库。

## 恢复与并行交接

本批无依赖、业务环境变量和数据库迁移，未部署或改变营业开关。若后续受限测试出现资料外发、已撤回同意仍生成答复或引用错误，暂停对应环境的 AI 接待，保留人工队列、原消息键、会话版本和任务记录。可恢复前一兼容版本，在虚构环境复验原用例后再评估。已经完成的任务不得自动重发。公共 handoff/progress 索引沿现有约定，由指定整合分支在合并后串行补入。
