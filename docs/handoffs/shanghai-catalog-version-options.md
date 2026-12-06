# 上海运营可用价格版本查询交接

日期：2026-12-06

## 变更范围

按[设计](../superpowers/specs/2026-12-06-shanghai-catalog-version-options-design.md)实现了服务端内部只读查询：严格解析服务团队、产品动作、币种、单位、城市、语言与完整时段；在只读事务及共享锁序`726271 → 726281 → 726272`中核对唯一有效价格，并实时检查能力、主体、所有人和审核人状态。无可用价格返回空，重叠价格及异常失败关闭；返回字段白名单不含成本、资格依据、人事资料或审批理由。

本批没有增加HTTP/API、UI、报价接线、迁移、依赖、环境变量、seed或产品开关变化；未部署或操作Render。

## 分支与验证

- 分支：`codex/shanghai-version-selection`
- 基线：`a244b0b90f43246231c96cd74ce06dc7bd84ddfb`（实施开始时已核对`origin/main`）
- 本机Node：`fnm exec --using=24.22.1`，实际版本24.22.1。
- 最终`fnm exec --using=24.22.1 npm run check`退出0：lint 0错误、440条仓库既有警告；Prettier和1335个源码文件行宽通过；TypeScript通过；单测1434/1434通过。
- 独立代码复核后将已核实能力的失效团队引用改为通用失败；补充随机库用例验证该行为。该新增集成用例尚未实际执行。
- 配置替补时也实时核验其审核人、主体和完整服务时段；缺失的跨队替补引用通用失败。集成fixture包含两份虚构能力与一条配置替补的主能力，可验备份过期边界。
- `node scripts/test-crm.mjs catalog-version-options`未运行集成测试：runner在连接前发现本worktree缺少`.local/crm/pg-password`并退出。没有创建凭据、没有连接普通PostgreSQL/个人数据库、没有伪称随机库验证通过。
- 未在本机运行`npm run test:modules`；须在独立`crm_owner`、PG15、127.0.0.1:55443且data_directory匹配本机`.local/crm/pgdata`的runner准备后执行。
- PR #211首轮精确SHA `198dfb1eb0d8996d04d55cab2de661da67945c01` 的push与pull_request CRM作业在新增专项集成处因共享fixture已占用版本1–101而失败；版本改为102后，精确SHA `76c939b0c7134609b6b7e828eb15efa902751e81` 的`test:crm`阶段通过，但`test:modules`内同一专项在将草稿转为review时失败。完整scope字段是review状态校验必需项，原夹具含空scope值；现已替换为完整虚构scope内容。修正后的本机Node24 `npm run check`退出0（1434/1434），新提交的CRM/CI结果待核验。
- 本次未连接真实业务库；测试fixture只设计为runner自建随机虚构库。没有部署、启动产品服务或启用产品开关。

## 待完成

1. 推送夹具修正后核对该精确SHA的push与pull_request CI；再在满足CRM runner守卫的独立环境运行专项集成及modules，不更改目标库守卫。
2. 独立复核后检查最新`origin/main`和本任务最终SHA的CI，再完成草稿PR交接；合并由用户决定。
3. P2b报价接线、实际业务批准/资格、业务价格事实和Render验收不属于本批。
