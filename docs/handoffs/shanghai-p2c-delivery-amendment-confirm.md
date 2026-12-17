# C09 客户签认变更与原子生效

[#256](https://github.com/yaemart/huacompanion-ai/pull/256) 合入 `c3abab1722aaa6a91e58d2a58673cef062a0b6b0`，文件树与源提交 `4f8be36` 相同。[main CI #1320](https://github.com/yaemart/huacompanion-ai/actions/runs/50060989880) 七项全部成功后建立 `codex/shanghai-p2c-delivery-amendment-confirm`。本分支在 C08 后串行更新公共索引。[一页小结](../shanghai-p2c-delivery-amendment-confirm-summary.md) · [实施计划](../superpowers/plans/2026-12-15-shanghai-p2c-delivery.md)

## 当前约定

- 员工通过 `sendAmendment` 发送已批准的独立变更，发送前重验合同、目录、资格及审核签名。已批准或已发送的方案可由有权员工填写原因后 `withdrawAmendment`。已发送仅暂停受影响的后续操作。原预约事实、客户决定和未变化项目继续保留。
- `readCustomerAmendment` 读取已公开版本及差额，隐藏私有材料。客户经原生 Cookie 验证，需当前查看与报价确认权限。旧轨按原询盘归属核验。签认绑定客户、会话、授权、服务单版本、变更指纹、上次生效版本、每项已做与取消量。客户明确确认或拒绝调用 `confirmAmendment`。确认替换或移除余量另查独立交付决定授权。拒绝不处置余量。
- 生效指针取本单最后一条已签认记录，数据库以唯一前序指纹防止分叉。逐版验证签名和新增项目绑定。旧 `acceptedQuote`、B15 初次成交、原执行记录和原客户决定保持不变。新行沿用初始报价锚点，以独立签名、唯一新行 ID 和新子项 ID 定位。原项目封存后禁止再执行，已做金额在再次变更时继续计入合计。
- 签认和映射由同一事务提交。只在提交后独立核实签名回执。丢失响应时保留原文与原键。其他草稿需按最新有效版本重新起草、审核和签认。独立动作记录即本次审核后审计历史。

## 环境与验证

迁移 `20261217_160000_delivery_amendment_confirm` 新增受控动作表，在 `delivery_items` 增加可空的变更动作引用。初始建项仍单独验证原合同，新行仅由生效事务中的触发器生成。有动作历史拒绝降级。先备份，保持 `HUA_DEMO_SCHEMA_PUSH=false`，按顺序迁移并重启。无新增环境变量。仅使用专属无宿主端口的 Node 24.22.1、PostgreSQL 15 和虚构客户，不开放生产入口。

- 依次观察到未注册模式、缺动作表、缺签认服务，另补测复现单项安排仍显示待安排。修正后 `node scripts/test-crm.mjs delivery-amendment-confirm` 通过。实测客户身份伪造、缺授权、缺同意、错指纹、错余量、拒绝与撤回、过期预留、真实数据库锁等待的两种先后顺序、新子项写入失败回滚、COMMIT 后丢响应和读回中断、原键零写恢复、连续换版、纯新增及新项目预约、双请求仅一次签认、非空降级拒绝。
- `npm run check` 通过，1,542 项测试通过、零跳过，ESLint 零错误，440 条既有警告。首轮已核对 1,634 份源码 SHA-256 与隔离运行环境一致。原始日志保存在本机忽略目录 `.local/p2c-confirm/`，未上传。
- `node scripts/test-crm.mjs delivery` 八个模式全部通过。`quote-snapshot-acceptance`、`quote-snapshot-confirm`、`quote-snapshot-lifecycle` 和 `provider-capabilities` 通过。最终提交和云端作业以草稿 PR 为准。

## [草稿 PR #257](https://github.com/yaemart/huacompanion-ai/pull/257) 独立复核

复核 `c3abab1..67a5dfd` 后补测并修正四项边界。签认的授权有效期和签名记录采用同一数据库时刻，恰好到期即失效。员工在送审、审核、发送和撤回各步共用原键冲突检查。读取可确认状态时重核新行窗口及资质，失效时可查看但不可确认。批准后未发送即撤回的记录，客户读取和提交均返回 404。

修正后 `npm run check` 仍为 1,542 项通过、零跳过、ESLint 零错误及 440 条既有警告。签认专项、交付聚合八个模式及上述四项兼容回归全部重跑通过。最终 1,635 份源码 SHA-256 一致。多子项读取可能重复核验同一段变更历史，长链耗时留待 C11 评估。

## 后续范围

C10 接员工工作台、两个客户入口、原生 HTTP 和浏览器恢复。C11 做跨模块组合验收及恢复。P3 接真实资金依据。C09 不执行真实收退款、派工、生产部署或对外通知。
