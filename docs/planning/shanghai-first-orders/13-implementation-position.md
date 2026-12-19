# 首批订单总计划实施位置

2026-12-18，[#262](https://github.com/yaemart/huacompanion-ai/pull/262) 已合入 `fae0667`，[main CI #1346](https://github.com/yaemart/huacompanion-ai/actions/runs/50306381080) 七项通过。[P3a 资金依据分批计划](../../superpowers/plans/2026-12-18-shanghai-p3a-funds.md)已接受。[F01](../../handoffs/shanghai-p3a-f01-amounts.md) 已合并，[F02 命令、摘要与回执](../../handoffs/shanghai-p3a-f02-protocol.md) 待合并。F03–F20、P3b、P3c 和真实经营放行另列。

[P3 资金依据、退款与结算详细设计评审稿](../../superpowers/specs/2026-12-18-shanghai-p3-finance-design.md) 覆盖 P3a、P3b 和 P3c 的数据衔接。财务能力与真实渠道待实施及批准。

2026-12-18，P2c C01–C11 已合入。[#259](https://github.com/yaemart/huacompanion-ai/pull/259) 对应 `08733bc`，[main CI #1335](https://github.com/yaemart/huacompanion-ai/actions/runs/50175715594) 七项成功。分项交付完成隔离技术验收，进入 P3 人工经营账设计。真实收退款、供应商付款与对外派工仍关闭。[验收与交接](../../handoffs/shanghai-p2c-closeout-p3-design.md)

2026-12-15 更新。#247 已合并，合并提交的六项 CI 均成功。P2c [分项交付详细设计](../../superpowers/specs/2026-12-15-shanghai-p2c-delivery-design.md)已确认由负责人核对后一次建全；[分批实施计划](../../superpowers/plans/2026-12-15-shanghai-p2c-delivery.md)供评审。[验证交接](../../handoffs/shanghai-p2c-delivery-design.md)

## 2026-12-15 P2b 报价组合验收

#246 合并后的 main CI 六项通过。B01–B14 已合并，员工创建／审核／发送、客户明确确认与原键恢复均已有隔离验收。B15 在 [PR #247](https://github.com/yaemart/huacompanion-ai/pull/247) 新增退价重审、已确认历史、前版升级与 P2a S01 的原入口断言。Q01–Q12 和尚待完成的 S02、实体设备及经营验收见 [B15 交接](../../handoffs/shanghai-p2b-quote-acceptance.md)。用户将运营看板漏计纳入 B15，现已接入格式 3 有效发送／确认，原 CSV 仍保留旧口径。下一阶段为 P2c 分项交付。

## 2026-12-10 B05b接续入口（北京时间）

PR221合并main656138d，[CI run1133](https://github.com/yaemart/huacompanion-ai/actions/runs/48533944681)工作流及6作业成功已核后，接续[B05b签名回执／独立提交核实](../../handoffs/shanghai-p2b-receipts.md)。当前无报价命令或HTTP/UI放行；本批实际闭合B05且经用户合并、核新main CI后才进入B06。

## 2026-12-10 B05a接续入口（北京时间）

PR220合并main7886511，[CI run1128](https://github.com/yaemart/huacompanion-ai/actions/runs/48419168224)总流程／6作业成功已核，接续[B05a锁序／门禁／原生证明](../../handoffs/shanghai-p2b-core.md)。完整原型489行超400硬限，按计划拆B05a/B05b；签名回执与独立COMMIT核实须用户合并本批、核main后另开，整体B05未完成，不提前进入B06或放行业务。

## 2026-12-09 B04b接续入口（北京时间）

PR219合并main3f3eee0，[CI run1123](https://github.com/yaemart/huacompanion-ai/actions/runs/48308907826)总流程及6/6作业成功已核，接续[B04b证明／回执存储](../../handoffs/shanghai-p2b-evidence-storage.md)。本批补隐藏证明／回执及精确绑定，不开放报价命令；本批经用户合并并核main后才进入B05原生身份／锁序／签名回执基础。

## 2026-12-09 B04a接续入口（北京时间）

PR218合并main49b7c49，[CI run1116](https://github.com/yaemart/huacompanion-ai/actions/runs/48286638355)已实核6/6及总流程成功后接续[B04a私有成本与提交完整性](../../handoffs/shanghai-p2b-cost-storage.md)。按计划成本／证明回执边界拆B04，本批只做隐藏成本快照及quote/link/cost整行提交；B04b须用户合并本批并核main后另开，无可用报价命令或HTTP/UI放行。

## 2026-12-09 B03接续入口（北京时间）

PR217已合并main b955aba，[CI run1111](https://github.com/yaemart/huacompanion-ai/actions/runs/48187782283)已实核5/5成功后实施[B03公开合同／目录引用存储与隔离runner](../../handoffs/shanghai-p2b-storage.md)。实际源码能在400硬限内，公开合同与目录引用同批完成；当前仅隐藏存储基础，不是可用报价服务。成本／证明／回执及完整原子链留B04以后，下一批须用户合并并核main CI。

## 2026-12-09 B02b接续入口（北京时间）

PR216已合并main `5956444`，[CI run1106](https://github.com/yaemart/huacompanion-ai/actions/runs/48174826740)已实核5/5成功，接续[B02b审核／确认纯协议](../../handoffs/shanghai-p2b-protocol.md)。B02a/B02b共同覆盖纯合同／公开指纹／员工客户wire／审核集合／私有摘要；当前无存储、权限服务或UI调用者，完整P2b尚未完成。本批复核及最终SHA CI见PR回执；须用户合并并核main后进入B03。

## 2026-12-08 B02接续入口（北京时间）

PR215已合并main `c458e8a`，[CI run1101](https://github.com/yaemart/huacompanion-ai/actions/runs/48060018587)已实核5/5成功。当前实施[B02a冻结合同与公开指纹](../../handoffs/shanghai-p2b-frozen-contract.md)，B02按400行硬限分合同／公开指纹与审核／确认协议／私有摘要两个顺序子批；整体B02未完成，本批无数据库／API／UI接线，后续须用户合并本批并核main。

## 2026-12-08 B01接续入口（北京时间）

分批计划已获用户接受，PR214已合并main `0585d11`，[CI run1096](https://github.com/yaemart/huacompanion-ai/actions/runs/48049520602)五作业已实核全部成功。当前仅实施[B01创建意图纯契约](../../handoffs/shanghai-p2b-contract.md)，没有数据库／API／UI调用者；B02及以后仍顺序等待本批评审合并。

## 2026-12-08设计／计划形成记录（北京时间）

用户已接受[P2b责任报价详细设计](../../superpowers/specs/2026-12-08-shanghai-p2b-quotes-design.md)。PR214原设计提交`3d0e4e3`的[push run1092](https://github.com/yaemart/huacompanion-ai/actions/runs/47938056728)及[PR run1093](https://github.com/yaemart/huacompanion-ai/actions/runs/47938149007)已实核各5/5 success，随后补[分批实施计划](../../superpowers/plans/2026-12-08-shanghai-p2b-quotes.md)，[交接及范围](../../handoffs/shanghai-p2b-quotes-design.md)。15个工程验收边界不等于固定PR数；首批只做B01纯契约，须先由用户评审计划、合并PR214并核合并main。本轮没有业务代码、迁移或功能开放，P2a S01/S02等延期保留。

## 2026-12-07历史实施位置（北京时间）

[PR212](https://github.com/yaemart/huacompanion-ai/pull/212)已合并，最新基线为`893a980872bd205d6adbe30ebdd2f9f2179504b8`。[P2a任务3–5收口对照](../../handoffs/shanghai-p2a-closeout.md)逐项登记已实现、已验收与延期，合并提交CI和本次文档提交CI分别核实；不借源分支绿色替代main终态。

| 阶段                    | 当前事实                                                                               | 后续入口                                                                |
| ----------------------- | -------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| P0／经营规则            | 已确认总体范围；B01–B08实际值与适用批准仍未齐，演示fixture不是经营事实                 | 逐项核实主体、责任、人员、价格、退款及材料规则                          |
| P1／客户权限            | 既有本地核心成功证据保留，不重做已验内核                                               | 目标环境与适用人工验收仍受原门禁约束                                    |
| P2a／能力与价格成本版本 | PR202–207、209、211、212完成能力／版本服务、批准退役、内部可用价格查询及价格维护工作台 | 收口验收已列证据；S01独立HTTP负控与继承轻微项保留；能力维护仍为内部服务 |
| P2b／责任报价           | 尚未接入价格／范围／六方责任／条款冻结及新审核确认指纹                                 | 本收口PR合并后从最新main开展详细设计                                    |
| P2c／分项交付           | 尚未完成逐子项安排、暂停、改期、完成及取消                                             | P2b后顺序实施，复用现有服务单                                           |
| P3／经营账              | 收款分配、退款结算、工时成本和归因尚无完整闭环                                         | P3a→P3b→P3c                                                             |
| P4／试营业与P5扩展      | 历史受限站及备份证据保留，不能代表最新main已部署                                       | 指定版本目标环境验收、经营确认及营业签认；扩展继续后置                  |

下一业务主线为P2b详细设计。P2a受控技术收口不等于完整P2或真实可售；价格维护写入仍仅允许专用runner随机虚构库，不部署、不开放真实业务。对照内列出的延期没有新证据不得自动销项。

## 以下为2026-12-04历史进展映射

2026-12-04（东京时间）。这是对总计划的进展映射，不是营业批准，也不替代各批原始验收。

## 已核实基线

- 本轮重新fetch，origin/main为`05c6f619b6ce6c965f6f642ad413c16f42b550f9`。
- [PR199](https://github.com/yaemart/huacompanion-ai/pull/199)实际merged，源提交为`3a871092c7f796d6f81e3e77895034befcffc0c6`；合并树和源树相同。
- 源提交两套CI已在PR199实际核实；合并后的[main CI](https://github.com/yaemart/huacompanion-ai/actions/runs/47300267374)本轮首查运行中，随后实核attempt1 completed/success，4/4作业和订阅、CRM/modules、隔离备份／runtime步骤均成功。不能借源提交的绿色替代这次终态。
- 本地工作区起始干净；旧分支和既有linked worktree保留，新建`codex/shanghai-p2a-design`。只改本批文档，公共handoff/progress不争写，独立交接由PR提供。

## P0–P5与现有成果对应

| 阶段                | 当前事实与证据                                                                                                                                                                                         | 还缺什么／进入条件                                                                                                   |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------- |
| P0 经营规则         | 总体方案、上海、英文前台／中文运营、三类协助服务已确认；电商与华伴独立                                                                                                                                 | B01–B08具体经营值未齐，不能把方案确认当作主体、价格、退款或人员批准                                                  |
| P1 客户权限         | D3a、D3b及受控本地D4c已逐批合并；真实转换、授权、确认、原键恢复与并发有本地虚构环境证据；[D4c小结](../../crm-d4c-local-acceptance-summary.md)、[PR199交接](../../handoffs/crm-browser-ci-readiness.md) | 目标环境放行、独立人员和人工验收、尚未覆盖的明确负控仍依各门禁处理；不重做已验内核，不宣布整个P1已上线               |
| P2 服务／报价／交付 | 现有目录、服务商、条款模板、版本报价和分项成本可复用                                                                                                                                                   | P2a价格／成本版本及具体能力门禁；P2b六方责任和报价快照；P2c分项交付尚未交付                                          |
| P3 经营账           | 现有服务单、工作流与报表框架可复用                                                                                                                                                                     | P3a付款核实／分配、P3b退款／应付结算、P3c工时／成本／归因及统计，尚无完整闭环                                        |
| P4 接入／试营业     | 就绪审核包、历史受限站及首次备份恢复、独立读回和受控故障收尾已有对应记录                                                                                                                               | 最新候选SHA的目标环境验收、B0–B5现场及R1、真实接入与五种营业演练、适用经营确认和营业签字；历史站不是当前版本上线证明 |
| P5 扩展             | 仅总体顺序及部分内容展示基础                                                                                                                                                                           | 活动售票、服务商门户、伙伴查询、订阅权益后置，不作为首单前置                                                         |

P1本地成功范围见原交接：apply／confirm跨进程重启，grant同进程丢响应恢复；不要写成grant跨重启也已验证。D4c仍有独立负控补充项，PR198/199的轻微延期见原交接，不自动升级成阻挡全部设计的理由。

## 后续顺序与营业能力

| 顺序 | 工作包                                          | 完成后具备什么                             | 仍不能据此宣称什么                     |
| ---- | ----------------------------------------------- | ------------------------------------------ | -------------------------------------- |
| 1    | 本批P2a详细设计、进展映射、经营字段收口         | 工程师能按明确契约实现；经营者能逐动作决策 | 尚无新产品代码、可售价格或营业授权     |
| 2    | P2a1能力与版本内核→P2a2受控员工维护（逐批合并） | 虚构环境维护服务能力和售价／预计成本版本   | 未与新责任报价连接，不能发送真实报价   |
| 3    | P2b责任报价与价格快照                           | 内部可审核、冻结并确认完整分项方案         | 确认不代表到账；资金／交付闭环未完成   |
| 4    | P2c服务单交付子项                               | 混合套餐逐项安排、完成、暂停和改期         | 无资金账仍不具备营业闭环               |
| 5    | P3a→P3b→P3c                                     | 核实收款、退款结算、工时成本与贡献可核对   | 不替代真实渠道、恢复或上线签认         |
| 6    | P4适用确认、指定版本受限站验收与限量营业签字    | 经批准的范围可承接首批真实单               | 不自动开放活动、订阅、多城市或无限咨询 |

这是六个主要业务开发工作包P2a／P2b／P2c／P3a／P3b／P3c，加经营、环境和验收里程碑；不是“再六个PR就上线”，不承诺固定PR数或日期。P2a再拆是实施预算建议，不改总阶段编号。

## 本批调整及待确认

保留既有P1权限、原键恢复、报价审批及P2–P5顺序；替换总计划顶部“停在PR171”的进展解释。P2a原“报价引用冻结”需求仍保留，但实际接线与指纹、责任格式在P2b同批验收；P2a不向旧lineFormat2塞入未识别字段。P2a2后仍不能称完整P2通过。

具体经营值唯一登记入口为[经营手册工作稿](12-operating-manual-working.md)，[B01–B08表](../restricted-trial-readiness/03-business-decisions.md)引用它。未提供项不自动分配给David Gao；已确认的技术管理员／备份职责不等于经营职务。

建议本批之后先评审[P2a设计](../../superpowers/specs/2026-12-04-shanghai-p2a-design.md)及[实施计划草案](../../superpowers/plans/2026-12-04-shanghai-p2a.md)，再实施P2a1。主体、责任、资金和材料决定缺项不妨碍文档及虚构内核设计，但阻挡对应真实发布、报价、资料收集与业务开放。
