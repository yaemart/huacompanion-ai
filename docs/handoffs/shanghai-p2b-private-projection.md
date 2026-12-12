# P2b B10b 私有成本／审核证明读取交接

2026-12-12（北京时间）。分支`codex/shanghai-p2b-private-projection`，BASE`fb3067daaad0bd442ba1f96ec4cd6d700b82bfd3`。本分支串行整合私有读取、验证及公共索引，用户决定合并。

## 合并门禁与范围

PR229最终源f136d74225b243a93a6fdebe6f76c859f1e16a2f已合并，祖先关系与同树实核。[main1177](https://github.com/yaemart/huacompanion-ai/actions/runs/48941440151)已completed/success、6/6，CRM主回归及独立新库modules两步均success后，才从fresh origin/main开本分支、写测试／代码、启动容器。再fetch核main未前进、工作区干净。沿已接受的根目录任务分支与内联执行方式，不触碰其他worktree。

独立`readQuoteV3Private`严格接收expectedActorID／caseID／expectedCaseRevision／quote四字段。在既有默认关闭门禁及271→281→283→272完整只读事务内，核当前原生身份、case／咨询／团队及版本；现职经理／管理员通过后才查私有材料。复用私有bundle、原成本定义与实际签名证明，逐行核quote／lineId／快照／定义；未知保持NULL且整单预计成本／毛利无数值，明确免费0与未知分开，不回退旧internalCostMinor。

私有返回绑定case／quote／revision／公开指纹、成本快照及定义、预计汇总和实际proof。证明核审核事件／人／决定／原因／摘要／四集合／HMAC，不从reviewStatus拼造。新增材料读取独立要求经理权限；原`verifyQuoteV3ReviewProof`仍返回void，运营发送核验不获得私有record。旧1/2、B10a公开投影／事件白名单及旧界面授权／恢复保护沿原实现。本批不新增HTTP、UI、客户写、迁移、CMS字段、生成类型、依赖或产品环境变量；普通／托管／生产仍默认关闭。

## 当前实际验证

Node24.22.1，主机锁与依赖缓存匹配。baseline-check退出0：1492/1492、0失败／跳过、440既有warning；新专属环境baseline-projection退出0，24个B10 PASS组及启动门禁通过。

先写私有测试，red-types退出0；private-red退出1，五组真实失败为合法经理未知成本／实际proof、坏参数分类、运营／复制actor／stale／外单／旧格式目标分类、完整已知成本、明确免费0，均被503占位阻止，不是缺模块或库准备错误。只将B10a阶段closed503占位断言改为本批已批准契约，原B01–B09断言未删。

green-types、private-green-1、check-1均退出0：专项26个PASS组及启动门禁，check1492/1492、0失败／跳过、0 error／440既有warning，无行长豁免。已知成本独立手算五项ceil(10000/60)＝835／单位，quantity2＝1670／行；报价20000的预计毛利18330，明确免费0预计毛利20000，任何未知整单两项均NULL。首轮业务156行。

后续真实完整性RED：同定义但错误quote／lineId的目录link、同定义但错误ID的成本版本均未拒绝。补实际返回身份核对后，private-matrix-green-2退出0，十组快照／原定义／link身份／成本版本身份／签名／原因／事件actor篡改均整份503且零写。该阶段业务增删160行，无压行／行长豁免。观察器初读宿主顶层pg副本未捕获查询，属于测试准备错误；改为实际Payload适配器pg.Client后才认定SQL证据。并发夹具修正为合法operations角色及负责人资格，未把夹具失败当产品RED。

同轮真实SQL验证30行精确成本50100／预计毛利549900，私有查询有界、同一只读req及后端连接，四锁由实际session校验；运营／复制actor／错主体／stale／外case／缺case／外报价／旧报价／多字段及嵌套事务拒绝均先于私有查询。历史报价退役价格／成本、暂停履约能力及公司更名后私有结果逐字不变；运营不能直接读取私有材料，普通证明核验保持void。

实际PG经理降权和注销均验证两种阻塞顺序：读先完成则读成功，撤权先提交则拒绝；后续读取零私有SQL且全表指纹不变。待审返回无proof，现职管理员与经理取得相同成本；实际退回证明含原始原因及确认集合，伪approved／pending元数据及缺审核事件均整份503。完整报价aggregate已退出0，覆盖既有存储／审核／发送及本批全部专项；旧毛利渲染回归退出0。check-3退出0，1492/1492、0失败／跳过、440既有warning。草稿[PR230](https://github.com/yaemart/huacompanion-ai/pull/230)已建立。复核前本地全套已通过；唯一整批复核及单轮必修见下文，修正后全套及资源清理已完成；精确最终提交的push／PR双CI与远端一致性见PR230最终回执，用户决定合并。

## 独立整批复核与裁定

唯一一次全新只读复核覆盖fb3067d..0fd7dd6三次提交，由gpt-6.2-astra／high执行；在计划要求的本地全套通过后开始。0 Critical、4 Important全部保留必修：第三方款项误作华伴毛利、物理来源关系漏检、已发状态缺实际批准、原请求case与实际scope未对齐。未再派第二次复核。

复核RED实证：第三方直收／华伴代收各返回错误毛利20000，混合三行错误毛利60000；link的price／capability／staff／provider及已知／未知快照的costVersion共六种错绑均漏拒绝；待审或已退回在sent／accepted／曾发superseded／曾发withdrawn八种矛盾状态成功返回；同团队同版本的另一case错scope也读成功。分别补最小守卫，四项定向RED→GREEN；完整报价aggregate306组／私有投影53组及启动门禁退出0，真实未发草稿撤回和未发superseded仍无证明可读。修正后check1492/1492退出0，业务增删184行；随后修正后的CRM419组、独立新库modules49组及最终49/49构建均退出0。新增夹具的操作键重复和TypeScript联合类型修正只记准备错误，不计产品RED。

本批Rulings（对应复核Declined to judge，逐项保留代价）：

1. 未变更B01–B10a不重做全面审计，本批核触及的调用链并跑全套回归；代价是既有裁定与此前Minor继续开放，回归不等于重新证明全部机制。
2. B11–B15首次确认、原Cookie、跨标签恢复、新HTTP／UI及组合验收按已批准顺序后置；代价是本批只能交付内部安全读取，不能宣称完整新客户链路已验收。
3. 实际收入、会计利润和经营贡献归P3；任一第三方直收或代收行即保留已核成本、预计毛利NULL并说明“包含第三方对价，暂不估算毛利”；代价是混合报价暂不能输出华伴贡献毛利，须有明确分配依据后另行实施，不将第三方款计作收入。
4. 精确源双CI、远端对齐与环境清理由实施者独立实核；S01/S02、真人／设备／经营／生产仍开放；代价是静态复核及CLI数据库拒绝不能替代这些外部或HTTP验收。

Deferred minors：B10b-M01关闭环境畸形wire先400而合法wire503，门禁与参数错误优先级暂不统一；B10b-M02适配器返回错归属／格式／ID实体仍404而非完整性503。两项均安全拒绝、不暴露私有数据，本轮不修。B10-M01普通员工dedupe操作键、B10-M02未用ids路径及此前Minor继续原延期记录。

## 环境与剩余事项

修正后最终本地验证：`npm run check`1492/1492、0失败／跳过、0 error／440既有warning；`node scripts/test-crm.mjs quote-snapshot`退出0，306个PASS组、9个顶层模式（含递归共11个完成回执），投影53组及启动门禁；`npm run test:crm`退出0，419组／24个完成回执，包含旧customer-access-business、真实Native HTTP／Chromium／PG15备份恢复；随后`npm run test:modules`在独立新库退出0，49组／9个完成回执；最终`node scripts/test-crm.mjs build`退出0，49/49页面。旧毛利渲染退出0，旧quote-read／margin单元在check通过。实际运行源1502个源码／锁文件与最终工作区逐一哈希一致，0差异，后续仅交接文档变化。日志为本机忽略目录的review-check.log／quote-aggregate-final.log／crm-final.log／modules-final.log／build-final.log／margin-render.log／validated-source.json。review-green.log曾因新增正例误走普通受保护读取而退出1，修正测试夹具后在完整aggregate末模式真实通过；未删除或跳过原断言，未将准备失败冒充产品RED。原始报告未上传。

仅用hua-b10b-pg-20261212／hua-b10b-node-20261212无宿主端口的虚构PG15／Node24。最终核完整ID：PG d248e22d503e82b77c6975b8f49527a8e3454938ef9d1f651f710306c52dd0cc、Node b50f14a2f7b38d42c1b93c873782c037325fe2252c0b3b2f501162a0c5331f31；非默认数据库0，Node非僵尸进程仅sleep／ps。报告归档后正常stop10／rm-v，独立inspect确认两者均不存在，依赖缓存image37572954保留。未复制.env／宿主.git／用户数据库，不挂Docker socket、不触碰其他worktree。原始报告仅本机忽略目录`.local/b10b-runs/20261212/`，未上传、不入Git。

各机仍须应用既有B09私有原因列迁移并保持`HUA_DEMO_SCHEMA_PUSH=false`，结构变更后重启CMS。B10-M01普通员工dedupe含操作键、B10-M02读取ids分支无调用方及此前Minor继续开放，不自动修Minor。B11–B15、S01独立HTTP实际数据库身份不符断言／S02、真人／设备／经营／生产验收后置；CLI拒绝不替代HTTP验收，不部署、不真实外发、不自动合并。保留整份计划工作区至B15。
