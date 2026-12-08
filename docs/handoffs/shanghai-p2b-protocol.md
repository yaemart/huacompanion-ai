# P2b B02b：审核／确认纯协议交接

2026-12-09，北京时间。分支`codex/shanghai-p2b-protocol`串行整合本批及公共索引；上一批B02a不重做。

## 合并基线与范围

[PR216](https://github.com/yaemart/huacompanion-ai/pull/216)实核已合并至`5956444012de6d90a19756e91989aa26d2a9dfa3`，包含源提交`ebbfca1`且合并树相同。[main CI run1106](https://github.com/yaemart/huacompanion-ai/actions/runs/48174826740)已实核completed/success，五作业全部成功后才从最新origin/main新建本任务分支。原工作区干净，其他分支／worktree保留。

消费[B02a](shanghai-p2b-frozen-contract.md)的冻结结构与公开指纹，补员工六动作严格wire、客户新七／legacy八字段确认、四类审核集合、规范私有引用／成本bundle及私有摘要。统一类型仍归`quote-v3-types.ts`；PrivateBundle由严格校验函数的返回类型推导，type-only依赖不形成运行时循环。B02纯协议范围由两子批共同完成，P2b端到端尚未完成。

## 已实现与接口裁量

- 员工quote委托B01创建解析；submit-review/send绑定quote及规范UTC毫秒updatedAt，withdraw另需原因；review显式decision、selfReview、原因和四集合；stage只收discovery/quoting/paused/cancelled。未知字段、强制转型、getter、空披露、重复／稀疏集合均拒绝。普通起草人不得自审、管理员显式确认且填写原因的例外仍由B08实际身份授权实施，解析不冒充授权。
- 客户确认严格七字段，legacy轨只增confirmationTrack=legacy；confirmationVersion固定2。保留旧3/5/6字段运行时和旧槽正文，不能自动升级或混轨。新canonical JSON字段顺序固定，UUID规范小写，时间仅UTC毫秒形式，指纹严格小写64位hex。
- 审核集合从完整bundle计算：所有责任行、实际调价行、实际代收行、实际unknown成本行。UUID集合排序且精确相等；批准需B08按真实bundle比对，拒绝可为空，但四集合字段仍完整。unknown成本须经理明确确认，永不算零／利润。
- 私有bundle包含冻结quote、teamID和一对一行。各行规范固定price/capability版本与定义摘要、实际执行主体ID、六责任来源ID／basisRef、内部调价／代收原因及独立代收受益方来源。代收受益方可以不同于六责任方，代收时必须provider ID／basis，非代收为null。成本显式complete或unknown；unknown版本／定义／scenario／金额全null并列missing代码；complete钉住成本版本、定义摘要、场景、币种／单位／scope及数量乘积，允许有依据的已知零成本。
- 私有行按公开行顺序规范化，私有摘要编码`[quote-private-intent-v3, publicFingerprint, teamID, privateLines]`，不对原始任意JSON直接hash。私有来源／原因／成本变化影响私有摘要，不改变公开合同指纹。固定新黄金向量`dee2e1d3e3e65cb551e89ab6a10a0f4e17e9d692610c8754ca83ef4e2b564128`；公开及旧格式向量未改。该格式在首次持久化前确定，后续不能静默改变编码。

上述ID／定义摘要是纯绑定结构，不能证明真实数据库来源、资格、未篡改定义或权限；B04/B06必须核实际不可变定义与主体，B08另建HMAC审核证明。模块使用Node crypto及服务器纯领域依赖，B14浏览器恢复须消费共享类型／固定wire向量并做浏览器安全本地校验，不能直接导入此服务器模块。B05/B07合法原键回放须先授权查原回执，再作新意图时间校验；不得用创建时间限制阻断历史恢复。

## 实际检查与失败记录

Node24.22.1，`npm ci`锁定依赖沿用本机已安装基线；无依赖变更。基线1462/1462。先写协议反例，缺模块RED后实现；独立代收受益方反例先RED再补绑定。初次完整check因测试黄金正文单行276字符失败，拆字面量拼接保留相同字节后通过，无行宽豁免。复核前受限环境复检的两个既有网关测试因127.0.0.1监听EPERM失败，lint／类型／协议专项通过；允许本机监听后重跑完整check，不能把环境失败写成产品修正。

专项16/16；B01/B02a及旧审核／确认相关回归44/44；`npm run check`最终退出0，1478/1478、0失败／跳过，lint0错误／440条既有警告，类型、Prettier与源码行宽通过。业务源码新增317行（protocol266、types40、复用守卫导出11），未超350目标／400硬限；无搬移／压行。没有DB/API/UI调用者，本机数据库／HTTP／浏览器集成未运行；云端最终SHA的五作业终态另按PR回执核实，不能借main或本机绿色。

## 延期与接续

独立整批复核已完成，原提交b24635d专项14/14，发现两个Important并在一次修正轮完成：现有目录估算器实际产生labor.presale.hourlyMinor等混合大小写缺项码，原小写规则误拒，先用真实估算结果往返反例RED再保留原字节；原实现只核逐行乘积，漏累计成本上限，先以两行各600000000反例RED，再对全部已知行累计检查1000000000上限，包括存在其他unknown行的情况，恰好上限可用。修正后专项16/16、相关44/44及完整check1478/1478退出0，未派二次评审。固定编码／黄金向量不变。[草稿PR217](https://github.com/yaemart/huacompanion-ai/pull/217)承载本批，精确最终SHA的push／PR CI仍按PR实际回执核实。

新增Minor延期：仅改变合法complete成本金额、同时断言私有摘要变化与公开指纹一致的专门不变量用例留B04；当前隔离测试覆盖内部原因／来源／团队，测试名称已准确收窄，不能声称该成本单变量反例已验。代价是后续消费前仍需补此独立证据。

复核逐条裁量：原Cookie／原键／commit未知／跨页在B05/B07/B11/B13/B14；旧send/stage/AI封锁与双竞争顺序在B07/B09/B15；私有原因／成本在事件和普通DTO的隔离在B04/B08/B10；实际价格／能力主体／分项成本定义来源及已发退价在B04/B06/B09/B11；主管unknown／管理员例外／拒绝空集／批准精确集合及HMAC在B08；B14用共享类型／固定字节实现浏览器恢复；B01支付联合和负零保留原延期。前五项因无运行时调用者留相应消费批，代价是纯协议不证明授权、来源、并发、恢复或运行时隐私；浏览器裁量的代价是不能直接导入Node领域模块。reviewer未核远端CI／合并，由执行者另核，用户决定合并。继承Minor：B01支付意图编译期联合收窄、进程内-0显示规范化，当前运行时守卫／JSON规范正确，保留后续消费批处理。P2a S01实际DB身份错误的独立HTTP负控、S02、实体手机、真实经营值、目标环境放行及分支保护管理权限均未自动销项。

无环境变量、schema／迁移、数据库操作、业务开关或部署。下一批B03公开合同／引用存储与隔离runner，须用户合并本批后重新核main CI成功再另开分支；私有成本／证明在B04、事务与身份B05以后、API B12、UI B13/B14，不能把纯协议称作可用报价服务。
