# 01 项目现状与差距清单

## 核对基线与证据等级

【事实】2026-12-01执行git status、git branch -vv和git fetch origin成功后，
初次origin/main为`4292d2927b506a6297cef4ab038eaad5414d846e`（PR167）；
交付前再次fetch发现PR168已合并，最新为`6cadb319dfe52c03dcda73c5538fab586c5d3f53`，
已将最新main整合到本规划分支。
原工作区HEAD为`50870dc68675e4e3aa418fb5343e7426fe36994e`（展会循环分支），不能代表最新项目。
本规划分支`codex/shanghai-business-plan`从初次main建立，再合并交付前最新main。
原五份未跟踪设计稿与main同名文件冲突，已逐字节核对备份至忽略目录
`.local/planning-20261201-original-drafts/docs/`，未作为本批成果提交。

代码核对以本分支基线为准；历史测试只读交接／测试文件，不冒称本轮重跑。
运行环境未连接业务数据库、未查询真实开关、未打开线上功能，数据库实际内容与部署版本未知。
本轮测试结果只见docs/progress.md本任务条目，不用旧交接数字代替。

## 模块逐项判断

状态：A已实现可复用；B有实现但未开放或未完成验收；C仅设计；D未发现实现；E与新要求存在差距或冲突。
一模块可同时有多种状态。“未发现”限定已查集合、服务、配置及测试范围，不声称穷尽外部系统。

| 模块           | 状态及代码证据                                                                                                      | 配置／测试／历史与剩余差距                                                                                                                                    |
| -------------- | ------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 内容           | A：cms/content/collections.ts、server/content/service.ts；草稿、审核、正式快照、版本及来源                          | content集成及权限测试存在；实际发布数据未查。C/E：外聘按单篇授权、版权许可及商业披露需补合同与字段契约                                                        |
| 服务目录       | A：lib/catalog.ts、lib/catalog-options.ts、内容service-project                                                      | 多城市七语字典存在不代表均已运营；E：首期仅上海，价格与能力版本不应硬编码页面                                                                                 |
| 服务商         | A：cms/collections.ts providers、server/provider-review.ts；申请、核实、签约、暂停、展示许可                        | provider相关集成与历史PR43；C：申请补资料门户设计；D：任务门户。E：qualification文本不足以证明逐项能力及有效期                                                |
| CRM            | A：cms/crm、server/crm、components/crm；个人／企业档案、联系人、咨询关联、总览、转交、跟进                          | test:crm及迁移存在；A/B/C总体设计并非仍全是未实施。实际演示库版本未核                                                                                         |
| 客户登录       | A/B：cms/customer/collections.ts、server/customer/service.ts；邮箱挑战、会话、人工绑定                              | customer-settings默认关闭；邮件适配代码存在不代表实发通过；HTTPS与域名真实验收待做                                                                            |
| 客户授权       | A/B：access-collections、access-command、access-crm、access-cutover、access-projection及新控件                      | access-release.ts固定false；API新写503零写。PR168已补精确CRM来源授予；转换应用／咨询导航／D3b／D4未结束；不能把模拟成功当真实HTTP成功                         |
| 报价           | A：cms/business/collections.ts、server/business/quote-review.ts、quote-lines.ts；费用行、成本、审核、版本、客户确认 | business及报价测试存在；E：quote-lines服务把collects与managed绑定，自营固定签约／收款同方；旧模式兼容保留，不能据此推导三种责任；售后责任／华伴承诺须独立快照 |
| 工作流         | A：server/workflow、cms/workflow；通知、任务、去重、重试与投递前核权                                                | test:workflow、CRM通知与dispatch历史；外发开关及真实邮件另验，不重建队列                                                                                      |
| 客服           | A/B：server/support、cms/support、客服会话、语音及通话代码                                                          | support多组测试；trial限制、模型／外部通信能力待真实配置。首期人工客服，不默认开启语音AI                                                                      |
| 活动／展会     | A：内容activity／exhibition、展会日期、订阅提醒、日历                                                               | 现有提醒只生成受控本地待发；D：付费票库存、报名核销、退款闭环。展示不等于售票                                                                                 |
| 订阅           | A：cms/subscriptions、server/subscription*.ts；信息订阅、同意、营销抑制、活动邮件批次                               | test:subscriptions及本地模拟；D：付费会员及权益扣减。既有subscription不能改名当会员                                                                           |
| 收付款         | 报价行有payee与代收说明；D：独立到账核实账、付款分配及真实支付交易闭环                                              | 确认报价不是到账；未发现完整支付网关／对账验收。不得以备注替代资金账                                                                                          |
| 退款           | D：未发现额度预留、审批、退款核实及冲回账                                                                           | 服务单cancelled／aftercare不是退款成功；需并发上限与凭证                                                                                                      |
| 结算           | D：未发现供应商应付、结算批次、佣金冲回与人工核账闭环                                                               | 内部报价成本不是应付已结，也不是财务总账                                                                                                                      |
| 经营数据       | A：reporting、绩效／运营总览、咨询来源与事件；D/C：完整分段工时、CAC、贡献归集                                      | 旧员工绩效不可直接改作利润口径；缺失成本不能当0，需独立报表投影                                                                                               |
| 账号／主体扩展 | A：staff与customer-accounts分立、CRM档案与providers；C：外部服务商成员设计                                          | D：统一主体成员、外聘协作、推广伙伴门户；先按阶段适配，不一次合并认证集合                                                                                     |

表内src相对路径均位于仓库src/；源代码入口以本文件所在提交为准。

## 配置、环境和历史分开理解

- 配置事实：payload.config.ts采用Payload/PostgreSQL；通用email适配明确抛出“未配置”。
  workflow独立配置邮件适配，不与通用适配的存在性混淆；GraphQL全局关闭，私有集合通用端点关闭或拒绝。
- 语言事实：字典七语，SITE_LOCALES控制公开范围，历史试运行默认en,zh；本次未读取实际.env。
- 运行事实：.nvmrc为24.22.1，package scripts有check、test:crm、test:modules；
  本轮实际Node为v24.22.1；lsof检查3000／3100未见监听，不据此判断其他端口、worker或线上状态。未启动Web／worker、未重启CMS、未迁移库。
- 测试事实：测试文件和CI工作流存在，CI配置含checks/database；不证明当前HEAD的云端运行通过。
- 历史事实：最新交接明确D3a尚未结束、新写503；旧总体设计或页面状态不能覆盖后续交接。
  PR19／PR1–18条款保留为历史整合规则，本次不关闭、不重写、不合并任何PR；
  当前main日志已至PR168，后续顺序任务按新main执行，不再要求从旧PR19叠加。

免费账户收藏／个人清单：本轮未发现完整实现，列D；不可用已有关联订单视图替代该能力。

复核说明：一次只读builder check确认三项一致性缺口，已补齐价格版本对象／任务、
咨询及渠道期间成本锚点、无登录确认边界；这是设计复核，不是应用／线上验收。

## 核心差距与优先级

P1安全门槛：接完既有授权与真实验收；P2责任门槛：版本报价＋逐项责任；
P3经营门槛：人工资金账＋交付子项＋成本采集；P4真实开放门槛：环境、材料、渠道、恢复。
会员、市场化接单和多城市并不能解决当前首单门槛，全部后置。
