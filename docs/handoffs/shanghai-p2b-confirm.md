# P2b B11 格式3客户确认与持久化回放交接

2026-12-12（北京时间）。分支 `codex/shanghai-p2b-confirm`，BASE `0381a406b75a27c67753895ca1fc6dbc9ab3caa9`。本分支串行整合代码、测试、独立交接及公共索引；用户决定合并。

## 前置合并门禁

PR230 源 `5560dce55522b425cb43426f2a5715be71064f4e` 已合并到 main `0381a406b75a27c67753895ca1fc6dbc9ab3caa9`，祖先与同树核对成功。[main1184](https://github.com/yaemart/huacompanion-ai/actions/runs/48956115944) completed/success、6/6，CRM 主回归和独立新库 modules 两步均 success 后，才建立任务分支、写 B11 测试／代码、启动专属容器。fresh fetch main 未变化，沿已接受的根目录任务分支、内联实施及同一计划工作区，保留至 B15。

## 本批行为与范围

`confirmQuoteV3(p, principal, raw)` 使用原 Cookie 的不透明证明、严格七／八字段和 271→281→283→272 完整事务。当前身份、轨、view／confirm 权限先于回执读取。首次确认核最新 sent／awaiting、ETag、公开指纹、批准与实际签名发送回执、原价格定义、当前能力／六方责任／收款及代收开关；正常价格退役不替换冻结价格，当前成本退役不影响客户确认，无应用层私有成本／审核证明读取。

报价 accepted、确认人／时间、case 版本与 acceptedQuote、确认事件、既有工作流和签名回执在同一事务；resourceConfirmed 保持 false，不表示到账。原回放先核当前权限与不可变原结果，跳过当前 ETag／资格，返回 case／quote／duplicate。独立 COMMIT 核实失败保持 unknown，保留原请求和原键。安全事件投影支持确认且隐藏原始客户 ID。无新 HTTP／UI、依赖、迁移、CMS 字段、生成类型或产品环境变量。

## 当前实际验证（实施中）

Node 24.22.1；baseline check 1492/1492，0失败／跳过，440 既有 warning。B05 核心基线46组、B10投影53组及启动门禁通过。首次缺模块属于准备失败；补 closed503 边界后合法 native7／legacy8 等12组真实 RED，初版13组 GREEN。当前资格／来源／签名／确认元数据12项真实 RED 后补守卫，26组 GREEN。首次共享工作流复用后类型检查及26组仍 GREEN。

`initial-check` 退出0：1492/1492、0失败／跳过。旧 B05 模拟确认原先在草稿上写回执，按新确认元数据守卫补受保护的 accepted／confirmedBy／confirmedAt 测试准备后，`core-coherent-green-2` 退出0，原断言保留。新增实际 COMMIT 丢失加独立核实失败已实测 unknown；新 PID 使用同一 Cookie／原 body／原 key 回放成功，全表指纹不变。

事务故障、并发、资格变更、原键未来状态回放与实际 PG 双顺序锁等待矩阵仍在运行；最终全套、唯一整批复核、资源清理和精确最终 SHA 双 CI 尚未完成，不据此宣称交付完成。

## Rulings 与准备问题

1. 已发布计划使用 Bxx 标题，task-start11 退出3。保留批准计划和解析器，以精确 B11 加全局约束的手工 brief 接续；代价是接手者须读取手工 brief，不能以解析器空结果推断完成。
2. 旧 B05 合成确认从未走真实 B11 命令，缺 accepted／确认人／确认时间。只补测试准备并使用既有事务写标记，保留签名域、全部原断言及旧1/2行为；不生产回填。代价是测试准备更严格，不能把旧合成草稿证明当真实客户确认。

不支持的测试夹具命令、错误字段、泛型和漏事务写标记只计准备错误。工作流 unique 会恢复已写成功的返回错误；故障测试使用同一连接上实际 SQL 失败，验证真实事务中止和回滚，不把未触达故障当通过。

## 环境与剩余

仅本任务无宿主端口的虚构 PG15／Node24：PG `893232ec052650857a1b2d2ee004324fdbf6d3cd071626cc6002382edefb2d8b`，Node `65974d6218034002889fb484f7cd6f20155287fe48d25dc3229f4a3cc6e64881`，依赖缓存 `37572954a239e8f04f8f2edeca700b35603352fb92c830ff4d6450e55722b90a`。未复制真实 .env／宿主 .git／用户库，不挂 socket，不触碰其他 worktree。原始报告留本机忽略目录 `.local/b11-runs/20261212/`，未上传。

各机仍需应用既有 B09 私有原因列迁移，保持 `HUA_DEMO_SCHEMA_PUSH=false`，结构变更后重启 CMS。本批不新增环境变量或数据库结构。B12–B15、S01 独立 HTTP 实际数据库身份不符断言／S02、真人／设备／经营／生产验收及此前 Minors 仍开放；不自动合并、部署或真实外发。
