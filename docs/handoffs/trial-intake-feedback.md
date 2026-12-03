# 试运行表单反馈修正交接

日期：2026-12-03（东京时间）。[一页中文小结](../trial-intake-feedback-summary.md)。

## 基线与范围

用户已合并PR188、190，并要求继续下一步。从最新origin/main a259d6538631c17294b575e8932ee0453db3144e建立codex/trial-intake-feedback，复用独立工作区.local/trial-account-confirmation，保留根工作区及其他CRM任务。
本任务负责InquiryForm、InquiryReceipt、form-copy、公开intake关闭回执及配套测试；不修改权限、报价、客户资料模型或迁移。公共handoff/progress索引留待明确整合分支串行补，本轮只维护独立交接及PR链接。

线上原站仍按上轮实核44ad78d记录；本轮没有访问或部署云端，没有新资源、费用或真实资料提交。签约主体及编辑/独立审核人员继续待定。INTAKE、客户中心、外发、AI、worker、每日调度和Cron的既有限制没有改变。

## 原因和最终行为

此前local/trial共用“保存到本地测试数据库”文案；客户端又将关闭入口的503与保存未知的503混为通用失败。本轮不以编译期NEXT_PUBLIC_FORM_MODE推断服务端开关，而使用适用于本机和云端的条件说明：仅用虚构资料，只有启用提交才保存到测试数据库，不构成服务预约。同步修改同意文字、成功回执及预览结果，不再声称预览所在数据库没有接通。

- 真实/api/intake在intakeEnabled拒绝、读取请求或保存前，返回503及code=INTAKE_DISABLED、saved=false；原error保留，no-store保留。
- UI只对公开intake路径的上述完整组合显示“入口已关闭，本次提交未保存”，停用本页继续提交；不将通用503或旧文本错误当作明确未保存。
- 网络中断、JSON异常、缺失/空白回执继续显示未知；保留同一请求key/body并冻结编辑，原提交可重试，不建议另建提交。
- 先未知后关闭时，仍明确早先保存状态未知；先未知后400不清键、不解冻。首次已知400仍允许纠正字段。
- support会话不会套用公开intake关闭语义。没有收据时不显示成功或业务承诺。
- 七语文案补齐；本轮实际视觉/浏览器检查范围为中英。未改变服务端实际启用判断、保存事务或业务履约规则。

## 验证与证据

Node24.22.1，既有依赖复用；锁文件未变。

- 修复前单元基线1279/1279。首次沙箱运行因本机listen权限EPERM中断，使用获准的隔离回环监听权限重跑通过，没有改测试规避错误。
- 新的真实组件渲染回归先因LOCAL TESTING/本地库文案断言失败，修正后通过。真实route在测试内部指定死端口DB、假secret及/dev/null dotenv路径后动态导入，关闭时返回明确回执且请求body读取次数为0，不依赖本机秘密或用户库。
- 独立临时Next夹具编译真实客户端和现有CSS，无Payload或数据库；无头Chrome验证中英request/apply 390×844布局，Space确认、Enter提交、闭门无成功回执与禁用重试。
- HTTP传输边界使用测试响应，验证通用503、旧文本闭门、矛盾code/saved、异常200、坏JSON、网络失败、空白收据的未知/原键重试；先未知后闭门/400保持原请求；首次400可修正；support路径相同闭门组合仍未知且保持同一key/body重试。
- 临时破坏closed marker比较后，真实浏览器因未出现明确关闭反馈而断言失败；finally恢复源码。初期浏览器夹具的hydration等待及Enter事件构造问题已修正，失败不记为产品缺陷或通过。
- 完整npm run check已通过1279/1279，lint0错误/439既有警告，类型/格式及源码行长检查通过；最终文件状态已重跑通过，源码行长检查1220文件通过。新增两项集成检查已加入CI的Unit tests and types作业。

原始日志及中英虚构截图仅在本机忽略目录.local/trial-drill-cloud-20261203/intake-*，未上传Git或作为远程产物链接。截图经目视检查标题、说明、同意、错误反馈与按钮可读，无横向溢出；不是实体手机、线上部署或完整多角色验收。

## 独立复核与后续

一次fresh只读复核：0 Critical，2 Important（测试需自身隔离假配置、support排除需行为测试），1 Minor（空白回执回归）；已单轮补齐，源码逻辑无重要缺陷。最终本机验证、提交与CI状态见本文件后续记录及PR实际回执，不能将旧SHA绿色结果当作新提交通过。

合并由用户决定。本轮不部署；要上线仍需单独核对选定已合并SHA、相对44ad78d的完整变更与迁移，并明确部署范围。多人草稿→独立审核→发布→下架→撤权验收仍等人员确认，不创建假员工代替。

无依赖、环境变量配置或数据库/schema迁移变化；没有开启真实邮件、支付、服务商调用、每日调度或Cron。

## PR192同步已合并PR191

[草稿PR192](https://github.com/yaemart/huacompanion-ai/pull/192)原提交d4cf08267b927efe7e918e70cdece8477baa413f的[push CI](https://github.com/yaemart/huacompanion-ai/actions/runs/47082175663)及[PR CI](https://github.com/yaemart/huacompanion-ai/actions/runs/47082241829)均已实核completed/success，合计8/8作业；新增真实渲染/关闭route及浏览器步骤均success。

随后fetch发现PR191已合并为main ff77f7112572a97af565b5c4eb7581e56a645200。核对其36文件与本任务文件无重叠后，在原任务分支合并最新main为ce2a28f，无冲突，保留双方实现和交接。产品表单及本任务测试内容没有另行改动。
新组合npm run check实际退出0：1284/1284，lint0错误/439继承警告，类型/格式及1240源码文件行长通过；真实关闭route/渲染及Next夹具浏览器回归均重新退出0。本机未占用其他任务PG或运行完整CRM，组合的完整CRM、迁移及容器检查由新提交CI验证，不能借原d4cf082的8/8代替。
本次仅同步已合并main及补充记录，没有部署或修改云端开关；最终推送SHA及新CI以PR192实际回执为准。公共索引仍未争写。
