# P2b B10b 私有成本／审核证明读取交接

2026-12-12（北京时间）。分支`codex/shanghai-p2b-private-projection`，BASE`fb3067daaad0bd442ba1f96ec4cd6d700b82bfd3`。本分支串行整合私有读取、验证及公共索引，用户决定合并。

## 合并门禁与范围

PR229最终源f136d74225b243a93a6fdebe6f76c859f1e16a2f已合并，祖先关系与同树实核。[main1177](https://github.com/yaemart/huacompanion-ai/actions/runs/48941440151)已completed/success、6/6，CRM主回归及独立新库modules两步均success后，才从fresh origin/main开本分支、写测试／代码、启动容器。再fetch核main未前进、工作区干净。沿已接受的根目录任务分支与内联执行方式，不触碰其他worktree。

独立`readQuoteV3Private`严格接收expectedActorID／caseID／expectedCaseRevision／quote四字段。在既有默认关闭门禁及271→281→283→272完整只读事务内，核当前原生身份、case／咨询／团队及版本；现职经理／管理员通过后才查私有材料。复用私有bundle、原成本定义与实际签名证明，逐行核quote／lineId／快照／定义；未知保持NULL且整单预计成本／毛利无数值，明确免费0与未知分开，不回退旧internalCostMinor。

私有返回绑定case／quote／revision／公开指纹、成本快照及定义、预计汇总和实际proof。证明核审核事件／人／决定／原因／摘要／四集合／HMAC，不从reviewStatus拼造。新增材料读取独立要求经理权限；原`verifyQuoteV3ReviewProof`仍返回void，运营发送核验不获得私有record。旧1/2、B10a公开投影／事件白名单及旧界面授权／恢复保护沿原实现。本批不新增HTTP、UI、客户写、迁移、CMS字段、生成类型、依赖或产品环境变量；普通／托管／生产仍默认关闭。

## 当前实际验证

Node24.22.1，主机锁与依赖缓存匹配。baseline-check退出0：1492/1492、0失败／跳过、440既有warning；新专属环境baseline-projection退出0，24个B10 PASS组及启动门禁通过。

先写私有测试，red-types退出0；private-red退出1，五组真实失败为合法经理未知成本／实际proof、坏参数分类、运营／复制actor／stale／外单／旧格式目标分类、完整已知成本、明确免费0，均被503占位阻止，不是缺模块或库准备错误。只将B10a阶段closed503占位断言改为本批已批准契约，原B01–B09断言未删。

green-types、private-green-1、check-1均退出0：专项26个PASS组及启动门禁，check1492/1492、0失败／跳过、0 error／440既有warning，无行长豁免。已知成本独立手算五项ceil(10000/60)＝835／单位，quantity2＝1670／行；报价20000的预计毛利18330，明确免费0预计毛利20000，任何未知整单两项均NULL。当前业务156行。

尚待：权限先于私有查询、同req／四锁／只读观察、30行有界读取、历史退役／更名、实际proof／事件／快照篡改与错绑、经理注销／撤权两序；完整报价aggregate、CRM后新库modules、最终49页build、一次全新整批复核及单轮必修、精确最终提交push／PR各六作业、远端一致性与环境清理。草稿PR不等于本批完成，B10整体尚未核销。

## 环境与剩余事项

仅用hua-b10b-pg-20261212／hua-b10b-node-20261212无宿主端口的虚构PG15／Node24。未复制.env／宿主.git／用户数据库，不挂Docker socket；完成后核完整ID、零遗留库及无活动任务，归档并正常清理，只保留依赖缓存。原始报告仅本机忽略目录`.local/b10b-runs/20261212/`，未上传、不入Git。

各机仍须应用既有B09私有原因列迁移并保持`HUA_DEMO_SCHEMA_PUSH=false`，结构变更后重启CMS。B10-M01普通员工dedupe含操作键、B10-M02读取ids分支无调用方及此前Minor继续开放，不自动修Minor。B11–B15、S01独立HTTP实际数据库身份不符断言／S02、真人／设备／经营／生产验收后置；CLI拒绝不替代HTTP验收，不部署、不真实外发、不自动合并。保留整份计划工作区至B15。
