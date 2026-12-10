# P2b B05b 签名回执与独立提交核实交接

## 合并门禁与范围

2026-12-10（北京时间）。PR221已合并main `656138dd831144b8e1a71eb97335b5f5da0a585f`，包含`3fb3524`且文件树一致；[main CI run1133](https://github.com/yaemart/huacompanion-ai/actions/runs/48533944681)工作流completed/success、6/6（CRM主回归及fresh modules均success）后，才从最新origin/main创建`codex/shanghai-p2b-receipts`。起始工作区干净，按既有根工作区偏好继续；本分支串行整合公共短索引，保留其他分支／worktree。

本批补B05a按400行硬限拆出的签名回执及提交后独立核实，不复制早期事务原型覆盖B05a的请求生命周期保护。整体B05须本批实际验证后才能闭合；B06仍须用户合并本批、实核新main CI并从最新main开新分支。本批无业务报价命令、审核证明签名器（B08）、HTTP或UI开放。

## 实现

- `readQuoteV3Receipt`／`writeQuoteV3Receipt`要求原始完整锁序req。先核当前原生员工或真实Cookie WeakMap客户证明，再核当前case范围；客户按当前授权轨核confirm-quote及view（原helper递归核view），legacy轨核咨询归属。伪造／复制身份、跨账号正文、失去当前范围／能力、注销均在回执查找前拒绝。
- 继续使用Payload secret，独立`quote-v3-receipt-input`、`quote-v3-receipt-epoch`、`quote-v3-receipt-result`三个HMAC域；输入绑定身份、键及规范请求字节，结果按固定字段数组绑定原始结果、物理case/quote/event/principal/key、公开指纹与实际事件安全锚点。严格结果白名单，客户内部原结果另含原合同指纹；不存原正文、Cookie、token或私有成本，不带duplicate。使用timingSafeEqual；坏epoch／HMAC／形状／锚点统一503，合法同键异正文409。B04b仍负责SQL完整绑定及不可变性，旧customer-access回执不升级。
- 原始事务owner保持私有，`quoteV3Session`仅返回冻结的只读信息，不能改写内部id／提交验证数组。新增专用提交核实注册入口，拒绝复制／只读／失效req。B05a原transactionID不可删除／改绑、实际锁／隔离／read_only和生命周期检查保留。
- 签名写入注册独立核实：真实COMMIT结束且父上下文关闭后，用新的完整同序共享只读事务重验当前身份／范围、签名及实际锚点，结果须等于原结果。已知成功也要读回；真实提交后响应丢失，只有匹配证据才返回原结果。无证据或独立读回不可用统一`QuoteV3CommitUnknown`503，保原正文原键。回调／约束预检失败直接回滚，不执行提交核实；实际COMMIT失败且无持久证据仍unknown，不猜可重新创建。未签名事务保留B05a原行为。

## 当前实际验证

Node24.22.1、锁文件b1d46025不变，复用精确依赖镜像。最初沙箱禁止localhost监听，基线HTTP夹具报EPERM；获准原命令重跑1478/1478、0失败／跳过。该环境错误不计产品失败或功能RED。Docker首次image inspect报不存在，实际清单确认原镜像仍在，未盲目拉取或清理其他资源。

首轮真实RED：既有核心及20项B05a复核通过后，断言签名回执reader缺失。随后四项实际RED→GREEN：外部修改session证明会改坏owner、已知签名提交未独立读回、真实提交后丢响应仍unknown、独立读回不可用却返回成功。core-green-1退出0。后续覆盖纯补测不冒称全部曾RED。

core-green-3退出0：三个HMAC域独立计算比对、同键原结果、异正文409、逐项篡改epoch/input/result/principal/域/物理键/事件及结果白名单503；新进程用真实员工登录重新读取原键且quote/event/receipt行数不变；复制员工／客户、账号正文不符、团队变更、真实注销／能力撤销在receipt lookup前拒绝且全表零写；轮换secret503；复制／只读req注册拒绝，证明改绑无效；已知提交新事务读回、真实提交后丢响应恢复一次、不可读unknown、签名后回调回滚不读回、实际原生COMMIT23514后零行且不能恢复。并保留全部旧核心、B05a二十项回归。

扩展权限夹具第一次没有携带管理员修改staff.team，被现有guardStaffChange正确403；修正为真实管理员写入、重登当前原生会话，未改生产守卫，不计产品RED。初次类型检查暴露adapter原始TypeWithID及两份Drizzle类型，使用生成类型泛型和测试故障注入边界的Reflect.apply纠正，不改适配器或放宽运行校验。check-2退出0：1478/1478、0失败／跳过、lint0错误／440既有警告；完整报价aggregate、旧customer-access-core／confirm、staff-session-race已成功，modules／build仍在串行执行。业务增删293行（含事务接缝），生成0，无压行／豁免／业务搬移。唯一全分支复核与最终精确SHA两路CI另核，当前不宣称全部完成。

## 裁量与后续边界

1. 沿用已接受整计划、手工B05b任务单和根工作区，台账保留至B15；代价是后续继续读子批交接，不重做B01–B05a。
2. 提交核实使用专用注册入口，收窄session返回值；这是本批新消费者所需接口，不把旧可变State当安全证明。代价是内部调用者只依赖校验／readOnly信息，不复用旧owner字段。
3. 回执消费已由B02解析器产生的规范正文；此基础核稳定JSON字节、身份／键／动作／目标，不替代完整业务命令解析和资格判断。B07/B08/B09/B11须在执行／回放前完成各自当前动作、成本权限与资格核验；代价是原始回执服务不能直接当HTTP业务入口。
4. 有签名写入的已知提交也独立读回，权限在期间失效或无法核实均unknown；代价是增加一次共享完整事务及查询，不能靠“COMMIT看似成功”返回未核结果。注册钩子为受信内部服务接口，整个协调器不是任意服务端代码／另建SQL连接的沙箱。

当前价格、精确能力、收款与代收资格留B06/B09/B11；旧send/stage/AI对格式3封口留B07/B09/B15；审核HMAC及原原因／事件／外发白名单留B08/B10；新HTTP、unknown成本界面、双槽与跨页恢复、实机及人员验收留B12–B15。签名回执基础与虚构stage/confirm事件不能当真实业务动作已完成。S01独立HTTP实际DB身份拒绝、S02、生产配置／分支保护和真实自然人独立验收继续保留。

## 环境与交接

无新依赖、集合字段、生成类型、迁移或环境键；既有报价目的flag仅隔离runner子模式，生产继续关闭。手工迁移库继续HUA_DEMO_SCHEMA_PUSH=false并重启CMS。只用自有无宿主端口PG15／Node24和随机run-owned库，不复制.env/.git/.local，不碰宿主55443或其他worktree数据库。跨进程夹具仅虚构凭据、0600本机临时文件且finally删除；日志与原始报告仅忽略目录`.local/b05b-runs/20261210`，未上传或入Git。不部署、不真实外发、不自动合并。
