# P2c 分项交付分批实施计划

> 实施者按下列复选项逐批执行；沿用当前会话逐批实施与复核的方式（superpowers:executing-plans）。项目负责人决定各批合并。

**目标**　让负责人把已确认的格式 3 报价一次转为可分别安排、执行和验收的交付子项，保留原合同与客户确认。

**架构**　客户确认沿用 P2b 原事务。“待建项”由已提交的确认依据和现有交付记录派生；负责人另发建项命令。资源、执行、客户决定和正式变更各自存证，共用服务单授权、锁序和不可变合同引用。

**技术与依据**　Node 24.22.1、TypeScript、现有 Next.js／Payload、PostgreSQL 15、原生 HTTP 和 Chromium。本计划基于 #247 的 main 合并提交 `f10654a`。[详细设计与 DLV01–DLV10](../specs/2026-12-15-shanghai-p2c-delivery-design.md) · [设计交接](../../handoffs/shanghai-p2c-delivery-design.md)

## 已定规则与实施顺序

项目负责人已确认：新报价确认提交成功后，有查看权的员工首次读取即可看到“待建项”。此前已确认的有效格式 3 报价遵循同一规则。只有当前负责人核对并提交后才生成全部子项。客户确认成功与建项成功分别可核实；建项失败不能撤销客户确认。

C01–C11 是顺序评审边界，每批从上一批合并且 CI 通过的最新 main 开始。根据实际改动大小可拆小 PR。#248 已合并，main CI 六项通过。首批只做 C01。业务数据全为虚构，生产门禁、真实付款及对外派工另行批准。

- 各批先写表列失败断言，运行定点命令观察具体差异，再实现、复跑并提交。每批另跑 `npm run check`，记录 SHA、隔离回执、未验证项和环境变更。修改 Next 入口前，读安装包 `node_modules/next/dist/docs/` 的对应指南。
- C02 起拟新增 `node scripts/test-crm.mjs delivery` 聚合及 `delivery-<模式>` 定点命令，首次引入某模式时注册该模式。独立 CI 作业保留全部既有六项，运行专属随机库、核实实际 PG 身份、禁止真实外发。各批引入的写入能力默认关闭。
- 报价 1–30 行。以服务单、合同版本、原 lineId 和指纹确定来源；数量、单位与执行次数分开。同键同文须验证当前读权再回放，同键异文冲突。全程保留 P2b 客户原签名、原键和 B15 看板成交口径。

## 五个容易漏测的边界

| 情形                                               | 应观察到的结果                                          | 归属     |
| -------------------------------------------------- | ------------------------------------------------------- | -------- |
| 上线以前已确认，且没有新建项事件                   | 第一次授权读取就能找到，前后原确认及业务表零写          | C03      |
| 负责人通过列表核对后被转交，或报价在提交前换版     | 旧人／旧版本不能提交，原报价确认与兄弟单完整            | C04      |
| 建项已提交但客户端没收到响应，或执行到第 2 行故障  | 前者原键读回整批，后者零子项、零业务副作用，确认仍有效  | C04      |
| 同一实体同时以两种能力服务不同团队，时段相邻或重叠 | 半开区间首尾相接可用；最后一席重叠时只成功一方          | C05      |
| 原价退役、已做 3/10 小时，两个子项同时需要变更     | 保留原 3 小时，只对余量重报；第二份正式变更重新核对签认 | C08、C09 |

## 各批交付与定点验证

以下路径与命令为将来的实施位置，新增目录和模式在各自所属批次引入。

### C01　纯契约与状态判定

- [x] 在 `tests/delivery-contract.test.ts` 先写表驱动断言。例如同一份有效确认的零条绑定得出“待建项”，三行合同只有两条存储记录得出“需核对”，三条逐一匹配才算“已建项”。行顺序调换不改变对应关系，重复 ID、错父 ID 或错指纹均拒绝。
- [x] 新建 `src/lib/delivery-contract.ts`，定义无 I/O 的 `classifyItemization(source, bindings)`、`parseItemizeCommand(raw)` 及状态枚举。命令只收协议版本、caseID、quoteID／revision／fingerprint、预期服务单版本、预期操作者与 operationKey。客户端提交行、数量、责任或执行人时拒绝。
- [x] 定点运行 `node --experimental-strip-types --test tests/delivery-contract.test.ts`。覆盖 1 和 30 行、按小时数量保留、一项多次履行；提交纯函数与单测。覆盖 DLV01，后续批次才接读写。

[C01 交接与实测](../../handoffs/shanghai-p2c-itemization-contract.md)

### C02　可信存储、写门禁和隔离运行器

- [x] 新增 `tests/integration/delivery-storage.ts`，用真实 PG 验证同一 case＋quote＋lineId 唯一、跨服务单绑定拒绝、回执原键唯一、外部直接写和非空降级拒绝。故障下确认旧 P2b 表原样。
- [x] 在 `src/server/delivery/transaction.ts` 提供 `withDeliveryTransaction`；在 `src/cms/business/delivery-collections.ts` 和新注册迁移建立批次、子项、合同绑定、事件及回执，最小选择、隐藏直接写。沿用 726271→726281→726283→726272，需要时再取 726286。提交结果未知时保存可独立核实的签名，业务与回执同事务。
- [x] 修改 `scripts/test-crm.mjs`、`.github/workflows/ci.yml`、`src/migrations/index.ts` 并接入集合配置。运行 `node scripts/test-crm.mjs delivery-storage`，空库与前版库重复升级成功、旧业务指纹一致，错误实际库身份零写。覆盖 DLV02、07、09、10。

### C03　授权列表和存量单的即时读取

- [x] 在 `tests/integration/delivery-pending.ts` 用同一个新确认、一笔上线前确认、一笔仅已发送、一笔损坏确认及跨团队同名询盘，验证列表、详情、总数、翻页和当前用户范围。下一次读取可见，刷新与排序前后全表指纹不变。
- [x] 新建 `src/server/delivery/pending.ts`，实现 `listPendingDeliveries(actor, filter, cursor)` 和 `readItemizationState(actor, caseID)`。先筛有权服务单，核对当前 acceptedQuote、签名和行集，再判定是否已建全。缺证据或局部绑定可提示负责人复核且无建项按钮；只有旧格式的单列入兼容核对。清单分页以稳定游标计，不依赖上线日期、队列或新的确认事件。
- [x] 在 `src/app/(frontend)/api/business/delivery/route.ts` 接 GET，用新确认和存量单分别跑 `node scripts/test-crm.mjs delivery-pending`。确认 API 重放仍为零写，查看者不会因读取而接单。覆盖 DLV01、07、09。

[C03 交接与实测](../../handoffs/shanghai-p2c-delivery-pending.md)

### C04　负责人一次建全与父级写保护

- [x] 在 `tests/integration/delivery-itemize.ts` 先断言：三行合同一次建三项；写入第 2 行或审计时失败，子项、映射、事件和建项回执全为零，原报价签名可按原键读取。完成提交后丢响应，重启用同一正文、原键拿到同一批 ID。
- [x] 在 `src/server/delivery/itemize.ts` 实现 `itemizeConfirmedQuote(actor, command)`。锁后核当前负责人、服务单版本和原确认，再从服务器取全体动作行。单事务创建批次、子项、绑定、审计及结果。不同键对同一完整来源重复提交返回既有批次，不再写一份业务审计；来源已变或出现局部绑定须重新核对。已结案历史不因建项被自动重新排期。
- [x] 在员工入口接 POST；同步拦截普通格式 3 的换版发送、退回询价、整单取消和旧 stage／arrange／AI／CMS 的越界写，覆盖正常业务入口及集合级更新。锁内保护与首次建项同批，确认事务保持原协议。跑 `node scripts/test-crm.mjs delivery-itemize` 与 `node scripts/test-crm.mjs quote-snapshot-lifecycle`。两会话、转交及换版各测两种顺序，至多一套完整子项。覆盖 DLV01、02、06、10。

[C04 交接与实测](../../handoffs/shanghai-p2c-delivery-itemize.md)

### C05　资源、容量与开工条件

- [x] 在 `tests/integration/delivery-resources.ts` 写两团队同实体争最后一席、过期预留、相邻窗口、资格暂停、缺替补及资金凭据失效的正反例。无资格、仅有截图或缺少条款依据时不得开工。
- [x] 新增 `src/server/delivery/resources.ts`、`payment-gate.ts` 及配套迁移，提供 `reserveResources`、`confirmArrangement`、`startItem`。排序锁定资源池父行和子项；按 UTC 半开区间、有效预留、实体和容量计算。开工重核已落实的人、时、地、依据及授权。付款读取只消费可验证来源；P3 前的正向放行仅在自建虚构库模拟。
- [x] 运行 `node scripts/test-crm.mjs delivery-resources`；失败不占位，取消只释放未来区间，其他团队无法读取占位对象。覆盖 DLV03、05、07。

[C05 交接与实测](../../handoffs/shanghai-p2c-delivery-resources.md)

### C06　分次执行、暂停、争议与结案

- [x] 在 `tests/integration/delivery-execution.ts` 断言材料项完成、翻译项暂停、车辆项继续，记录动作已做而客户目标未达。部分取消须核对已做与余量，未验收、未决争议或缺售后说明时不能结案。
- [x] 新增 `src/server/delivery/execution.ts`、`case-progress.ts`，实现 `recordWork`、`pauseItem`、`readCaseProgress` 及显式结案。按次用整数次、按小时可记录整数分钟；拒绝超量。保留分次证据、状态版本和公开摘要，区分全取消与全部完成。复工重新经过资源及资金门槛。客户决定只能消费 C07 验证的原生事实，到位前相应写口关闭。
- [x] 运行 `node scripts/test-crm.mjs delivery-execution`；用受控测试事实验聚合规则，并在 C07 用真实会话重跑正向结案。覆盖 DLV04、05、10。

[C06 交接与实测](../../handoffs/shanghai-p2c-delivery-execution.md)

### C07　客户交付决定与独立授权

- [x] 在 `tests/integration/delivery-decisions.ts` 测仅 view、仅 confirm-quote、撤权、最后有效查看来源撤销、员工冒充、旧轨授权、跨门户双提交；先列拒绝，再验有权客户明确同意、争议或取消余量。
- [x] 新增 `src/server/delivery/decisions.ts`、`decision-grants.ts` 和客户原生路由 `src/app/(frontend)/api/business/customer/delivery/route.ts`。记录 delivery-decision 独立授权，主管或管理员按范围核证授予，撤销级联但重新获得 view 不自动恢复。决定绑定客户、子项、版本、方案与本次明确选择，私有证据只供受权人员。
- [x] 运行 `node scripts/test-crm.mjs delivery-decisions` 与 C06 定点模式；重复同意仅一条决定和事件，原确认权限、旧回执及普通 DTO 兼容。覆盖 DLV04、07、08。

[C07 交接与实测](../../handoffs/shanghai-p2c-delivery-decisions.md)

### C08　履约变更报价、映射与审核

- [x] 在 `tests/integration/delivery-amendments.ts` 固定例：10 小时原单价 100，已做 3 小时，新执行人余下 7 小时单价 120，展示 300＋840＝1140、差额 140；不产生资金流水。测试旧价退役、名称相同、行调序、公共条款变化和无法用原单位表示的余量。
- [x] 新增 `src/server/delivery/amendments.ts`、`amendment-review.ts` 及受限变更存储。每份绑定基础合同、上次生效指纹和全量对应关系；已做部分保留，新增／变更余量重核并重审。履行 B08 的自审例外、原因与逐行未知成本规则，正式变更按服务单唯一，其他草稿需重新基于现行版本审核。
- [x] 运行 `node scripts/test-crm.mjs delivery-amendments`，同一单并行送审只能进一份；普通格式 3 报价接口不能更改已履约绑定。覆盖 DLV05、06、10。

[C08 交接与实测](../../handoffs/shanghai-p2c-delivery-amendments.md)

### C09　客户签认变更与原子生效

- [x] 在 `tests/integration/delivery-amendment-confirm.ts` 测发送、客户拒绝／撤回、签认与另一项执行竞争、过期预约和原键恢复。仅变更项暂停；拒绝不会恢复已失效资源。
- [x] 新增 `src/server/delivery/amendment-confirm.ts`，实现 `confirmAmendment`。复用原生客户签认依据；含取消余量时同时验证 delivery-decision。在同一事务推进当前生效指针、映射、签名和审计；原 acceptedQuote、原已做数量、他项新进度及原 B15 成交事实保留。
- [x] 运行 `node scripts/test-crm.mjs delivery-amendment-confirm` 与 `node scripts/test-crm.mjs quote-snapshot-acceptance`；两种竞争顺序只允许一致结果，重放零重复业务写。覆盖 DLV02、05、06、09。

[C09 交接与实测](../../handoffs/shanghai-p2c-delivery-amendment-confirm.md)

### C10　员工工作台、两个客户入口与原生 HTTP

- [x] 在 `tests/integration/delivery-http.ts` 验证确认后首次打开待建项列表就可找到、存量单可找到、只读员工能看但不能代负责人提交。网络丢响应后原键恢复；明确冲突需重新读取和核对。
- [x] 接入 `src/components/business/BusinessDesk.tsx`、`src/components/customer/CustomerPortal.tsx`、`ScopedPortal.tsx` 及同目录交付组件。前端只提交意图，允许客户查看公开安排、明确验收／选择方案；普通页面、通知、CSV 不显示主管成本和原始证明。两个客户入口共用交互与回放，撤权／换号丢弃旧响应。
- [x] 运行 `node scripts/test-crm.mjs delivery-http`。实测桌面、窄屏、键盘、双标签和原生 HTTP 拒绝；同一子项只出现一次有效决定。覆盖 DLV01、02、07、08。

[C10 交接与实测](../../handoffs/shanghai-p2c-delivery-http.md)

### C11　组合验收、兼容与恢复

- [x] 在 `tests/integration/delivery-acceptance.ts` 串起存量单、混合套餐、供应商取消、替补重报、余量签认、受权结案。另在构造的前版库上跑批次预览、续跑、重复升级及备份恢复。无稳定 ID 的旧单只列核对清单；原合同、签名、B15 报表和回执保持可验证。
- [x] 跑 `node scripts/test-crm.mjs delivery`、`node scripts/test-crm.mjs quote-snapshot`、`npm run test:crm` 后全新库 `npm run test:modules`、生产构建与 `npm run check`。逐项登记 DLV01–DLV10 的真实观察、测试库清理和仍待经营验收的事项。
- [x] 核实最终提交的全部 CI 以及合并后的 main CI。工作区交接记录应能区分实际通过的功能、只做过虚构演练的门禁、仍由 P3 提供的资金依据及实体设备／生产验收。

[C11 交接与实测](../../handoffs/shanghai-p2c-delivery-acceptance.md) · #259 最终提交 `73d6b60` 的两轮 CI 及合并后 `08733bc` 的 [main CI #1335](https://github.com/yaemart/huacompanion-ai/actions/runs/50175715594) 均七项通过。[技术收口](../../handoffs/shanghai-p2c-closeout-p3-design.md)
