# D1 放行前证据地图（D4c，受控本地验收）

2026-12-03接续：PR191已合并ff77f71含ed2d084，main CI47099204659本轮实核4/4成功。D4c最终门禁已由PR191实际回执闭合；下方为该阶段证据，不批量勾选旧总计划。最新[受限站证据／缺口矩阵](planning/restricted-trial-readiness/00-evidence.md)和[PR193交接](handoffs/trial-readiness.md)区分本批验证、历史云端和未执行人工卡；普通／托管／生产新授权与转换仍关闭。

D4c在用户明确授权后，仅runner本轮随机虚构库允许产品授权／转换与native初始化，普通启动／托管／生产默认拒绝；没有部署。当前完整专项实际退出0，整体组合／复核及最终CI见[独立交接](handoffs/crm-d4c-local-acceptance.md)和[PR191](https://github.com/yaemart/huacompanion-ai/pull/191)，不以部分通过勾整体验收。

PR186实际合并98b5201，含最终源4f30688。本表核对已批准D1矩阵，不把原总计划中尚未更新的复选框自动改成完成。现有代码与受控测试可复用，普通／托管／生产的新产品授权及转换仍关闭；正式D4放行不是本表的结论。

| 项  | 现有证据路径（tests/相对路径）                                                                                    | 当前边界                                                                                 |
| --- | ----------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| P01 | integration/customer-access-core.ts；helpers/customer-business-races.ts；helpers/customer-portal-peer-browser.ts  | 原生员工／客户会话及退出竞争；恢复后读取另由D4a新进程复核                                |
| P03 | integration/customer-access-core.ts；integration/permissions-business.ts；helpers/customer-access-http.ts         | 固定角色、范围及附加角色沿原内核；不新增角色或自助管理员                                 |
| P04 | helpers/customer-business-http.ts；helpers/customer-access-lookup-http.ts；helpers/customer-confirm-http.ts       | ID／父对象／实际身份绑定；隐藏与不存在同404，严格请求字段                                |
| P05 | helpers/customer-business-reads.ts；helpers/customer-confirm-ui-http.ts；customer-confirm-parent.test.ts          | 双客户、能力分离、A→B→A及迟到响应；D4c补虚构企业两联系人真实HTTP，不新增机构成员权限模型 |
| P07 | helpers/customer-projection-http.ts；helpers/customer-business-http.ts；integration/customer-access-core.ts       | DTO／私表／REST／GraphQL／SSR白名单；恢复后私图匿名访问模型仍拒绝                        |
| P08 | helpers/customer-access-http.ts；helpers/customer-confirm-http.ts；integration/permissions-business.ts            | 伪造能力、状态、成本及嵌套字段拒绝，拒绝后全表指纹不变                                   |
| P10 | helpers/customer-business-races.ts；helpers/customer-confirm-ui-http.ts；helpers/customer-legacy-recovery-http.ts | 撤权、缓存与历史回执不越当前范围；D4c补真实产品成功后撤权及原键拒绝HTTP                  |
| P11 | helpers/customer-business-reads.ts；helpers/customer-confirm-cases.ts；helpers/customer-access-lookup.ts          | 查看不等于确认、来源证据及员工身份不能代客户；D4a恢复后view-only确认404且零写            |
| P12 | helpers/customer-confirm-recovery.ts；helpers/customer-confirm-races.ts；helpers/customer-legacy-confirm.ts       | 新服务单／报价版本不继承；已确认历史按原键只读回放                                       |
| P13 | integration/customer-access-crm.ts；integration/customer-access-cutover.ts；integration/crm-links.ts              | 原关联覆盖、CRM精确来源回收、独立来源保留；不做隐式转换                                  |
| P14 | helpers/customer-business-races.ts；helpers/customer-confirm-races.ts；helpers/customer-legacy-races.ts           | 真实PG锁等待、原生退出／撤权／停用，拒绝时全表及队列零写                                 |
| P17 | integration/business.ts；integration/permissions-business.ts；integration/quote-lines.ts                          | 原报价审核／自审／例外理由／版本规则复用；确认不替代审核或到账                           |
| P23 | helpers/customer-confirm-cases.ts；helpers/customer-legacy-races.ts；integration/customer-access-crm.ts           | 审计／回执注入失败原子回滚，原键和原正文保留；日志不打印凭据                             |

历史D4a执行结果及精确CI回执写PR187；本轮D4c结果写独立交接，最终提交及每个CI作业／订阅步骤回执写PR191。继承的旧测试不是当前已运行的证据；完整check、CRM、modules必须本轮重跑，订阅未本机运行时明确注明并核实最终SHA云端结果。

## D4a新增恢复证据

`tests/customer-access-restore.test.ts`：输入URL／目录／proof／私有输入流拒绝。`tests/integration/customer-access-restore.ts`：原runner新mode真实PG15 dump／restore、同一导出只读快照下的A→B→A、媒体／dump／manifest篡改、错误归属／非空目标、symlink、异步调用参数变化、源不变及目标全表／媒体一致。`tests/helpers/customer-access-restore-review.ts`另覆盖父入口零写、持续变化、媒体／目录竞态、目标标记／表／独立对象、精确成员及真实恢复失败／proof重入；首写前消费proof，输入错误等子进程close后才清理。`tests/helpers/customer-access-restored-read.ts`：新Payload进程读回旧报价ID及accepted历史、新轨view-only／旁观者隔离和私图hash。上述都是虚构随机库，不是实际用户备份。

## 放行门槛仍未满足

1. D4b旧迁移前缀重建快照及全迁移见PR189；仅虚构旧结构，不代表真实历史备份。D4c补管理员产品转换／应用／进程重启回执，仍非生产或物理服务器重启。
2. 用户本轮已明确确认受控本地范围；管理员预检→应用→原回执、新账户同事务初始化已有真实HTTP专项，默认关闭的多项门禁替代literal false。普通／trial／production上下文仍拒绝，不能只复制一个开启变量放行。
3. D4c专项已真实验证grant／apply／confirm提交丢响应、原键恢复、最后view撤销双向HTTP锁竞争、虚构CRM企业两联系人、verify初始化回滚；不新增企业成员权限模型。完整CRM、modules、一次fresh复核和最终SHA两套CI仍须本轮实核，不能用专项或旧UI模拟替代。
4. 当前分支最终check／CRM／modules及两个订阅CI步骤全部实核，不用历史CI或另一分支绿色替代；任何必须项失败均保持关闭。
5. 不涉及真实库迁移、真实邮件、实体手机、经营规则放行、支付、供应商或部署；各自需独立范围及验收。

恢复预检失败不写目标；进入恢复后失败只保留失败事实，目标由原测试finally清理，需新上下文重新capture；不得以覆盖／clean／truncate修复。归档仅本机忽略目录，进程内proof不支持任意旧归档跨进程导入。本表不颁发D1、D3a、D3b或D4整体验收完成结论。

## D4b旧结构恢复迁移证据

本批基线PR187 merged b7a381c，沿原Step3关闭状态子批。`tests/customer-access-upgrade.test.ts`验证迁移边界和父入口；`tests/integration/customer-access-upgrade.ts`从空源执行63个A1前迁移、配套恢复、真实A1及通知迁移事务错误／重跑、旧原列与档案hash不变；`tests/helpers/customer-access-upgrade-child.ts`以新进程验证全迁移和历史原键／旁观者／私图。磁盘清单独立对照登记，目标成功用默认迁移发现；旧迁移原行ID／batch／日期全列不变，只允许补齐新记录；同库重复迁移／读回另比较ctid/xmin与序列，四私表仍空、旧账户不自动切轨；没有新产品写成功。实际结果见[独立交接](handoffs/crm-d4b-legacy-upgrade.md)和[PR189](https://github.com/yaemart/huacompanion-ai/pull/189)，不混用D4a当前结构恢复或历史CI。

## D4c真实产品闭环证据

`tests/integration/customer-access-acceptance.ts`及customer-acceptance-* helpers：实际Payload pool的只读身份核验，管理员原生登录及非空旧授权预检／转换，旧报价ID／确认历史保留、仅查看导入；真实apply/grant/confirm200提交后断响应；apply／confirm跨进程重启、grant同进程原键回放。报价确认调用现有客户端恢复引擎及真实HTTP，不返回模拟成功。新账户verify同事务native/会话及两处SQL故障回滚，旧账户不自动切轨；只有预种虚构challenge，不是邮件收件验收。企业两联系人能力分离、最后view撤销双向真实PG锁队列、报价修订409／重新同意、旧轨重复、退出与跨团队404；去标志重启、伪造托管环境及撤数据库归属均503。`tests/customer-acceptance-project.test.ts`用实际@next/env证明私有源码项目不加载源dotenv／上传文件，fresh CI目录自建；原恢复／升级关闭检查同步改await，期望false保留。

P05/P10/P12/P14/P23获得上述受控产品HTTP补证；字段／文件／分页／CRM独立来源等仍复用原完整矩阵并重跑。每项的本轮组合、复核和精确SHA CI回执见PR191。受限站部署、真实服务、经营规则、物理重启和生产历史备份不纳入。
