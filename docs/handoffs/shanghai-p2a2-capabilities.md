# P2a2服务能力基础交接

2026-12-04东京。[小结](../shanghai-p2a2-capabilities-summary.md)、[详细设计](../superpowers/specs/2026-12-04-shanghai-p2a2-capabilities-design.md)、[实施计划](../superpowers/plans/2026-12-04-shanghai-p2a2-capabilities.md)。

## 基线、授权及本批范围

已读AGENTS、公共handoff入口、PR201独立交接和多电脑规范，检查status／branch -vv并fetch。工作区起始干净，旧任务及已有linked worktree保留；GitHub实核PR201 merged f3cd38f7e4d66de012dbe404824b5f06f9664884，含d16a35a2b960e8a0b6212b78965e5409de488647，从该最新main新建codex/shanghai-p2a2-capabilities。main合并CI[47317967578](https://github.com/yaemart/huacompanion-ai/actions/runs/47317967578)首查运行中，后已实际核实同SHA／attempt1 completed/success、四作业全部成功（含订阅步骤）；不借旧源CI。Node按.nvmrc显式24.22.1，锁未变复用依赖；基线完整check1392/1392实际通过。

用户授权明确P2a2范围后按计划内联；本批按原任务3先交能力数据与资格基础，仍不做权限／原键命令、价格成本版本持久化、员工界面、真实接单或P2b报价。400行业务源码约束保持。公共handoff/progress没有本轮整合者，保持不改，PR提供独立交接入口，后续由整合者串行补索引。

## 已实施与测试

任务1：normalizeCapability规范化字段及关系ID，verified必须核实信息齐全；capabilityUsable只校验传入的当前最小投影和显式请求，返回固定原因码。主体、owner及team匹配；staff active、provider verified/contracted；同动作／城市／语言；新动作在未来且结束早于有效期和复核日；需要替补时核确切引用、非自身、同team及同一请求，一层核验不自动派单。publicApproved不参与放行，owner、主体和资格各自独立。

模块缺失先RED，再实现；状态对象toString伪装verified实际复现为true，补失败用例后改严格值比较；未改数据真实性边界。旧年份规范化算法单独复现Missing expected exception的RED，再以同域catalogInstant补UTC0001–9999并GREEN，无损毫秒保持，旧quoteTime未改。

新8项＋P2a1专项22项共30项通过；完整Node24.22.1 check1400/1400实际退出0，lint0错误／440继承警告，类型、格式与源码行长通过。任务2及最终组合后按实际追加，不把阶段结果当整批完成。纯函数不查库、不读取系统时钟或业务环境；传入ID和状态不是真实权限／资质证据。

## 隐藏集合与迁移验证

任务2：注册隐藏provider-capabilities集合及20261204_120000_provider_capabilities增量迁移；六个关系ON DELETE RESTRICT，整数revision、语言／动作／主体／时间及verified完整性由SQL约束；默认CRUD、count、历史、REST与GraphQL均关闭。内部Symbol仅可信fixture／后续授权服务可用，默认LocalAPI override不能无令牌写，删除一直拒绝；不存在员工授权命令。payload-types实际生成，importMap未变。

先在runner随机库实际RED“capability migration must create the hidden table”，再注册迁移。PG15隔离集成已实际通过：空表down/up两轮、有旧行升级、旧表逐字段指纹、旧lineFormat1/2确认摘要及金额保持、重复migrate不重写、非空down拒绝；SQL负控必须23514，六FK查询确认RESTRICT；普通角色／匿名／伪令牌／跨team与depth2读取拒绝。机构经原审核服务变verified且publicApproved=false时资格可用，暂停后最新投影失效；亚毫秒有损输入LocalAPI拒绝。

新增真实HTTP helper并入原CRM测试，在任何后续零写入快照前建立纯虚构能力；匿名／admin／operations／editor／manager逐请求检查列表、搜索、count、历史、已知／未知ID及创建修改删除拒绝，正文不含依据，全表指纹不变。最终实际运行结果与整批复核收尾后另录，不预记成功。首次check发现测试fixture缺必填status及泛型循环推断，按生成类型补齐fixture与ServiceQuote注解后重跑，不修改业务规则或跳过检查。

首次完整CRM到D4c副本时因新增文件未暂存，git ls-files复制副本漏文件而中断；加入本批新文件后原命令全量重跑，不修改runner保护／不跳过检查。完整check含回环端口单测，沙箱EPERM后在允许本机端口的同一边界重跑通过；测试不调用真实业务外部服务。数据库集成最终按规范顺序重跑，早期不同随机库并行结果不作为最终串行证据。

真实HTTP首次命中新断言时得到501而非误写的404；查安装版Payload handleEndpoints及既有crm-http同类用例，endpoints:false规范就是501。仅将新测试绑定精确501，继续检查正文和全表零写入，不改产品路由或放宽门禁；原始失败日志保留于本机忽略归档。

最终本地组合：Node24.22.1完整check1400/1400，lint0错误／440既有警告，typecheck、Prettier及1281个源码文件行长通过。完整npm run test:crm实际退出0（含真实D4c局部放行的既有隔离验收、旧升级／恢复及新增HTTP精确501／正文／全表零写入）；之后顺序npm run test:modules实际退出0，新增provider-capabilities先在独立随机库通过再运行旧模块，不共用其fixture。src/scripts相对基线总增删362行，生成payload-types65行单列；无压缩、搬源码或检查豁免。

本地未运行test:subscriptions（缺.local/demo/state.json），也未运行Docker备份镜像集成；后续只以最终SHA的CI实际回执核销这些云端检查，不把本地未执行写成已通过。草稿[PR202](https://github.com/yaemart/huacompanion-ai/pull/202)，整批fresh复核及最终提交CI尚待收尾，按实际追加。

## 裁决与仍待实施

1. 原任务3在隐藏能力基础拆批，不把权限／原键命令或整个P2a2一次交付；错误理解会将候选资格当授权／营业。
2. 预约结束必须早于reviewDueAt及validUntil，所需替补按同请求核一层；较宽松需求需先续核，不能默认未来复核必通过。
3. 新catalog时间只支持规范化后UTC0001–9999，保证存取往返及PG兼容；极端年份被拒绝，旧报价时间不迁移。

实际主体、角色和team范围查找、并发撤权／审批、原键回执、资格审核服务和资源确认留后续；当前无普通业务写入口。具体经营值、材料／资质保管与支付渠道仍待各自批准，不补造人名或价格。

## 环境、数据与恢复

所有集成只允许既有runner验证专用PG15集群身份后新建随机虚构库，完成只删该库；不操作已有用户数据或真实备份／云资源。新增一张能力表、三个枚举、两校验函数及增量迁移；只在本轮随机虚构库执行。真实站点／用户库未迁移，不以模拟升级冒充线上升级或R1恢复。无新增依赖或业务环境变量，产品门禁不改，不部署、不调用真实服务、不自动合并。

非空能力历史不得破坏性down或删除，停止新入口／选择并保留历史；旧报价和客户授权不变。原始日志仅本机忽略留存，最终SHA、远端对齐、CI与PR按实际回执核销；Git勾选不当通过证据。
