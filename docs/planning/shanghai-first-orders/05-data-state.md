# 05 数据模型、状态流转与模块边界

【建议】保留service-cases为服务单，保留inquiries为需求、CRM为关系档案、
service-quotes为版本报价。新建交付子项而非第二套订单。以下英文对象为逻辑契约建议，
物理集合名及迁移版本在各批详细设计锁定；不能据本文直接建表。

| 对象                          | 关键字段／约束                                                                                                         | 主责模块                      |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------- | ----------------------------- |
| 账号与会话（复用）            | staff／customer-accounts原ID、验证、停用、会话摘要                                                                     | customer认证                  |
| 主体／成员适配                | 现有CRM／provider引用、主体类型、账号、关系、能力、证据、起止及撤销版本；唯一稳定映射                                  | CRM／customer，后期外部协作   |
| 需求（复用）                  | 原文、需求类目、来源、联系人、团队／负责人；提交幂等键                                                                 | intake                        |
| 服务单（复用）                | 咨询、当前报价、业务阶段、责任人、revision；沿用一咨询唯一服务单                                                       | business                      |
| 报价版本（扩展）              | 固定费用行ID、价格版本、币种、范围、责任快照、条款版本、有效期与确认摘要                                               | business                      |
| 交付子项DeliveryItem          | caseID、quoteID／lineID、约定动作、六方责任快照、时间、执行人、供应方、资源版本、状态、完成证据                        | delivery                      |
| 服务能力ProviderCapability    | providerID、类目／具体动作、地区语言、资质依据／有效期、核实人、供应价版本、容量、替补                                 | provider管理                  |
| 付款PaymentRecord             | 付款方／收款方、金额最小单位、币种、交易参考、时间、凭证、pending／verified／rejected、核实人                          | finance                       |
| 资金分配PaymentAllocation     | paymentID、case／line、服务费／代收／押金／第三方款分类、分配金额；总和≤核实付款                                       | finance                       |
| 退款Refund                    | 原付款／分配、子项、原因、申请额、预留额、审批、退款渠道／参考、核实时间、状态                                         | finance／aftercare            |
| 应付及结算Payable／Settlement | 供应方／伙伴、合同或佣金版本、已交付依据、金额币种、到期、结算分配、凭证、核实                                         | finance                       |
| 价格PriceVersion              | 产品／能力、售价币种、税费说明、预计成本及工时、有效期、审批与版本；报价引用并冻结快照                                 | catalog／business             |
| 工时TimeEntry／CostEntry      | 来源类型inquiry／case／delivery-item／channel-period及ID、人员、阶段、分钟、单价版本、预计／实际、审计                 | operations／reporting         |
| 成本分配CostAllocation        | costEntryID、目标咨询／订单／期间、分配规则版本、金额或分钟；分配总量不超原项，costEntryID＋目标＋用途唯一，防重复计入 | reporting                     |
| 归因Attribution               | 首触来源、推荐码、证据、首触日、归因规则版本、人工改动前后与原因                                                       | marketing，伙伴无客户读取     |
| 权益Entitlement（后期）       | 产品版本、有效期、次数／分钟、预留／消费／回补、业务引用、幂等键                                                       | paid-membership，独立信息订阅 |

金额用带币种的安全整数最小单位，不能浮点相加；时间存UTC、运营展示明确北京时间。
不跨币种直接相加，换算仅分析层保留汇率、来源、日期与版本，财务原币账保留。
私有附件用文件ID＋分类＋所属主体／业务＋保留期限，不存可公开下载URL。

## 独立状态轴

- 咨询：沿用现有咨询状态并记录核实／不承接原因，不由付款自动改成交。
- 报价：保留draft→sent→accepted，superseded／withdrawn；审核是独立pending／approved／rejected。
  新版报价必须重审、重确认，不能继承accepted。
- 付款记录：pending→verified或rejected；已核实更正用反向记录及复核，不覆盖原凭证。
  订单资金汇总派生unpaid／partial／paid／overpaid，退款轴另算，不用paid表达交付。
- 资源：unconfirmed→reserved→confirmed；失效／供应商取消转needs-replan，保留原安排。
- 子项：pending→ready→in-progress→delivered→accepted；例外paused／cancelled／disputed。
  delivered指协助动作完成，目标achieved／not-achieved／unknown单独记录。
- 售后：open→investigating→proposed→customer-agreed→resolved，争议可重开留历史。
- 退款：requested→approved（锁内预留）→processing→verified；rejected／cancelled释放预留，
  unknown保留预留待渠道核实，不盲目重发。
- 应付：draft→approved→due→partially-settled→settled；差异disputed、冲回adjustment。

现有service-case阶段received/discovery/quoting/awaiting-confirmation/accepted/scheduled/
in-service/completed/paused/cancelled/aftercare保留兼容。accepted仍只表示报价已确认；
新增付款条件和资源门禁后才允许进入scheduled／in-service。不能批量将历史accepted视为paid。
完成是全部必需子项已完成或经客户同意取消且售后说明已留档；资金未清另显示未结，不造到账。

## 事务、接口与审计约束

所有命令携带operationKey、expectedRevision、当前actor和对象；重放同键同正文返原回执，
同键不同正文拒绝；提交结果未知保留原键与原正文，先查回执，不重建资金命令。
使用既有事务与锁序基础，详细设计先绘锁序，不在既有281／283等锁中跨网络请求。
付款分配、退款预留与已退金额校验同事务，净可退余额不得为负；并发只允许额度内成功。
状态写、审计、账目和必要站内事件同事务，审计失败回滚；外部支付采用提交后幂等任务。
本期无网关，不建立虚假支付成功回调。撤权／停职与写竞争须锁后重核当前身份。

模块边界：内容只发布服务说明；目录声明可售能力；CRM不拥有资金状态；
customer只授权与返回白名单；business拥有合同范围与报价；delivery拥有执行结果；
finance拥有事实核实与资金账；reporting只消费授权投影，不能修源数据。
所有新模块调用现有授权，不复制staff／customer判权函数到新门户。
