# D3a2h 咨询独立普通授权入口：实施范围与验收计划

> 2026-12-02：用户已确认D3a2h并要求内联实施，PR171已合并；本批基线99728e4，草稿PR172。
> 当前本地完整检查／CRM／modules通过，末尾复核及最终交付结果见[小结](../../crm-d1d-inquiry-entry-summary.md)，不放行D4。

**目标：** 有权员工可从咨询进入独立授权工作区，不依赖服务单，不为授权造服务单。
**架构：** 在现有business-center中增加独立咨询模式；服务端最小上下文先核权，
复用CustomerLink／AccessManager／useAccessRecovery，旧轨只读说明，新轨仅咨询view。
**技术：** Node24.22.1、Next本机指南、Payload、PostgreSQL15、现有隔离CRM runner。
**设计：** [已确认上海方案](../specs/2026-12-01-shanghai-first-orders-design.md)、
[既有D1设计](../specs/2026-11-29-crm-phase-d1-design.md)、
[接续小结](../../crm-d1d-next-scope-summary.md)。

## 一、基线、保留与替换

基线main 6e96f85，包含PR169／170；PR170的recoverInquiry只恢复原请求，完整保留。
不把恢复专用参数改成普通新授予参数，不删除原服务单／所属咨询切换模式。
新增入口与PR170互补，替换的仅是P1旧计划“咨询导航尚未实现”的过时描述：
现在已完成服务单导航，剩余独立咨询入口，不重复交付前者。
上海P2责任／价格版本、P3资金／工时、P4营业门禁、P5扩展保持原顺序。

## 二、范围选择及约束

方案A先做转换应用准备：复用度高，但不解决咨询尚无服务单时缺入口；保留为随后批次。
方案B咨询独立模式：复用现有页与鉴权，不新增门户／认证，直接覆盖首单前咨询场景，推荐。
方案C新建完整咨询工作台或改造所有CMS页面：扩大范围，本批不做。
本计划选择B作为下一批建议范围，技术入口细节随本文件评审确认。

- product release保持literal false，不新增环境变量／迁移／真实邮件／支付／服务商调用。
- 普通URL可携带定位ID，但ID从不代表授权；未核权前不显示客户或需求资料。
- 不让“先查有没有服务单”成为权限判断，不要求咨询归档CRM后才获得员工原有咨询范围。
- 咨询授权只有view；其当前／未来服务单、报价确认及共享历史消息均不自动继承。
- 同一sessionStorage唯一恢复记录继续与服务单工作区共享，不造第二个独立恢复槽绕互斥。
- 新轨写真实HTTP仍503零写，模拟成功／409／丢响应测试必须标明，不能计D4验收。
- 业务源码及runner增删≤400；超预算拆独立可验收批，不压行、不删检查、不混入D3b。

## 三、建议文件与接口边界

以下是下一批应触及的文件范围，均未在本批修改。

| 文件                                                | 职责                                                             |
| --------------------------------------------------- | ---------------------------------------------------------------- |
| src/app/(frontend)/business-center/page.tsx         | 严格解析独立咨询定位参数，与服务单／recoverInquiry模式互斥       |
| src/components/customer/InquiryAccessDesk.tsx（新） | 最小咨询上下文、核验／授权／恢复工作区，不挂报价与AI业务写控件   |
| src/components/customer/CustomerLink.tsx            | 增加显式的独立咨询模式，legacy只读，不复用旧link的未来单授权语义 |
| src/server/customer/access-staff.ts                 | 复用现有三锁只读事务及requireAccessTarget返回最小上下文          |
| src/app/(frontend)/api/customer/access/route.ts     | 增加严格只读inquiry-context资源，保留所有写门禁                  |
| src/cms/InquiryCase.tsx或IntakeCasePanel.tsx        | 在已有咨询／服务单入口旁增加受控链接，不新增记录选择器           |
| tests/integration/customer-access-api.ts及新helper  | 真HTTP权限／只读／并发和入口浏览器覆盖                           |
| scripts/test-crm.mjs                                | 新增场景挂入现有guarded mode，不单独连用户库                     |

建议URL为`/business-center?inquiryID=N`，拒绝数组、非int32、重复及与id/access/recoverInquiry混用，
不静默降级为服务单或恢复模式。实际参数契约在实施设计锁定后同步测试。
独立咨询模式不挂BusinessDesk服务单写操作，不显示无权服务单编号、数量或创建建议。
咨询后来建服务单仍保留同一个咨询目标，不自动跳目标、补授权或改恢复正文。

只读接口建议：

- GET `/api/customer/access?resource=inquiry-context&inquiryID=N&expectedActorID=N`。
- `readStaffInquiryContext(p,actor,inquiryID)`返回`{target:{kind:"inquiry",id:number},reference:string,features:{customerCenter:boolean}}`，
  在现有READ COMMITTED三锁事务、currentAccessStaff及requireAccessTarget后构造，no-store。
- 不返回需求正文、客户列表、账号、CRM档案、服务单存在性或全站咨询搜索。
  features.customerCenter在同一受控读取中读取既有customer-settings.enabled，不新增开关。
  false时不挂普通客户核验／授权／转换预检表单，只显示未开放；不得绕过既有UI门槛。
- 无登录401、失职／expectedActor错403、无权／不存在统一404、无效参数400、读取故障503。
- 当前员工有咨询范围是正例；跨团队、同团队其他负责人、仅内容角色均按既有规则拒绝。

入口本身不创造新的读取能力；客户邮箱核验和来源分页继续用原接口，且每次重核当前咨询。
旧轨当前授权语义仍在原业务入口；新独立入口只展示旧轨提示和管理员只读转换预检，
不提供旧link／revoke按钮，避免为“咨询view”实际授出未来服务单及确认权。
转换预检仍不能应用；不按邮箱或同域名自动转换账户。

## 四、交互、恢复与拒绝语义

1. 新文档加载先核当前员工和最小咨询范围，customerCenter为true才显示CustomerLink；
   关闭时普通入口不可用，已有未知请求仅可经原请求专用恢复路径核权处理，不出现新授予表单。
   空态不展示业务敏感信息。
2. 每次进入／换目标重新核验客户，能力／证据／确认零选择；咨询不渲染confirm能力。
3. useAccessRecovery先读唯一原记录：有其他目标unknown时仅显示原目标恢复导航，
   新咨询普通表单保持冻结；存储损坏／读取失败闭门，不能清记录后开始新命令。
4. 原目标导航继续进入原业务／recoverInquiry专用恢复路径；未核权前隐藏原正文。
   不能把recoverInquiry改成同目标下的普通新授权捷径。
5. 上下文401／403撤下资料并按原内核处理身份失效；404持续撤下目标，原键保留；
   503显示不可读不当无记录；旧／迟到请求不能在A→B→A后重显旧资料。
6. 新授权503或丢响应保留原body／key；重试不替换版本，不重复保存冲掉后来记录。
   真实请求状态码与DB指纹逐次绑定，不仅断言页面提示。
7. InquiryAccessDesk独立负责父上下文活性：blur／pagehide／隐藏／换员工／换目标立即隐藏
   并作废上下文及在途请求；回焦重新GET inquiry-context且成功前不挂普通表单。
   无恢复记录时内核会直接ready，不能据此跳过该次范围复核。
   其他页／身份切换、重载及原生Enter也必须重查上下文与必要恢复范围。
   页面隐藏与明确退出的清理语义保留，不能凭前端导航宣告原授权已撤销。

## Task 1: D3a2h 实施与验收（2026-12-02用户已确认，执行中）

- [x] 核对该批执行时最新main及本计划差异，读Next路由、searchParams、缓存与客户端边界指南；
      从最新main另建实施分支，尽早草稿PR，确认没有其他电脑同时写该分支。
- [x] 先写失败用例：无服务单咨询入口不存在；GET不支持inquiry-context；
      来源控件不能凭未授权父页挂载。运行guarded customer-access-http，必须观察行为断言RED。
- [x] 实现最小上下文与严格参数：测合法当前咨询200／其余400、401、403、404、503，
      全表只读指纹与字段白名单；真实281锁等待期间转交／logout后重核拒绝；
      customerCenter开／关分别验证，关闭时不出现普通核验表单。
- [x] 挂载独立InquiryAccessDesk和只读旧轨边界，复用恢复内核；
      新轨查看／独立源／CRM源／撤销的正文target只能是原咨询，能力不得为confirm。
- [x] 浏览器测试：无服务单正例、后来建单不扩权、跨范围入口404、换员工403、
      资料清空／失权隐藏、其他目标unknown互斥、存储失败零POST、原body/key字节相同重试；
      无任何恢复草稿时失焦→真实转交／撤权→回焦GET拒绝，资料持续隐藏且零POST。
- [x] 回归PR170：服务单所属咨询导航、同单改挂、原咨询恢复、父404不重显、
      同父AI迟到拒绝和旧A→B→A实例隔离；不改变已有服务单业务写入范围。
- [x] UI模拟200／409／丢响应明确标记；真实写逐请求503且全库零写。
      严格匹配回执、异步乱序、后来文本编辑保留继续沿现有契约。
- [x] 1440／390及原生键盘、当前URL重载，文案与实际保留报价行为一致。
- [x] `npm run check`、`npm run test:crm`、`npm run test:modules`及重建
      `node scripts/test-crm.mjs customer-access-http`已退出0；数据库测试仅隔离随机库。
      subscriptions若仍缺demo state明确本地未跑，不能借CI或旧结果冒称本地通过。
- [x] 一次fresh整分支复核及一轮重要修正；0 Critical／5 Important已先RED后GREEN，
      1 Minor测试粒度建议延期，完整回归通过。中文小结／handoff／progress已记录。

最终提交后专项、推送fetch一致性、精确SHA的push／pull_request两套CI及订阅步骤，
逐项实际核实后写入PR172最终回执，不在此文档预填云端通过。

产出：员工可在没有服务单的有权咨询上操作新轨授权界面及原键恢复，但产品写仍关闭；
不是已可真实授权、不是D3a整体完成，不形成首单营业能力。
停止：来源范围无法重查、旧轨能力被静默扩大、unknown丢键／重建意图、任何资料侧漏、
需要改release或接触真实数据库／服务；先保留现状并报告，不绕门禁。

## 六、D3a其他缺口及后续顺序

| 契约                                 | 当前实核                                                                 | 决定                                                       |
| ------------------------------------ | ------------------------------------------------------------------------ | ---------------------------------------------------------- |
| 服务单与所属咨询普通切换、原咨询恢复 | PR170完成                                                                | 保留，回归不重建                                           |
| 无服务单咨询普通新轨入口             | D3a2h本批实现，产品写仍关闭                                              | 本地完整验收通过，末尾复核／最终CI见PR172                  |
| apply-cutover                        | 有预检、命令与基础草稿校验；按钮禁用，未接逐单证据编辑／原键提交桥       | D3a2i准备批；应用禁用，严格预检快照与回执必须单独设计      |
| revoke-imported-link整组来源撤销     | API／预览存在；AccessManager仅单来源／能力撤销，草稿解析目前不支持该命令 | D3a2j独立评估产品入口；不冒称已有整组UI，不按ID绕范围      |
| 完整D3a确认清单                      | 总括复选框仍未闭合，不由历史勾选推定                                     | 以上必需项及矩阵核对后再结案                               |
| D3b客户门户                          | 新轨独立分页、能力显示、身份／在途隔离与确认恢复未交付                   | 保留，D3a后分批，预算超限继续拆                            |
| D4本地放行／恢复／初始化             | release=false，无真实产品成功验收                                        | 保留且单独确认，原计划允许local=true的步骤目前不获执行授权 |
| 上海P2／P3                           | 责任、报价与财务经营账尚待实施                                           | P1完成后再开，相关经营参数届时核实                         |

本批不顺便实现以上功能；总体方案获确认与具体下一批技术范围确认分开记录，
不要求重复确认上海业务方向，不把尚无具体值的主体／资质／保管人编造为已确认事实。
