# P3a F08 待核入款与独立核实交接

2026-12-20 · `codex/shanghai-p3a-f08-payments` · [一页小结](../shanghai-p3a-f08-payments-summary.md) · [Task 8](../superpowers/plans/2026-12-18-shanghai-p3a-funds.md) · [阶段位置](../planning/shanghai-first-orders/13-implementation-position.md)

## 基线与交付

[#277](https://github.com/yaemart/huacompanion-ai/pull/277) 已合入 `76f67ea`，文件树与 F07 最终提交 `d4ed7d7` 一致。[main push #1419](https://github.com/yaemart/huacompanion-ai/actions/runs/50604125725) 8/8 通过后才从该主线开 F08。本分支串行更新公共索引、阶段位置与计划。F09 由用户决定合并 F08、核实该次 main CI 后再单独启动。

## 数据与规则

- [迁移](../../src/migrations/20261220_180000_finance_payments.ts)新增五张私有追加表。finance_payment_evidence 只由隔离夹具预置，客户引用限定到本人和该单。finance_payments 保存原始线索，finance_payment_reviews 保存独立核实或拒绝。finance_payment_roots 仅保存已核实的唯一外部入款，finance_payment_assignments 记录初始订单和签认版本。非空禁止降级，F10 再处理错单更正。
- [身份与合同](../../src/server/finance/payment-scope.ts)沿用原生会话、F05 人员绑定及对象授权。登记能力可授予业务岗位，实际登记还要求当前本人负责。核实和拒绝都须有财务岗位及对应授权，按人员排除同人多账号。客户另需有效基础查看来源和提交线索权限。补签前可登记，核实要求同一报价的 F07 签认、当前有效指纹、币种与真实收款主体匹配。换报价不继承旧线索。
- [核实](../../src/server/finance/payments.ts)仅支持虚构 fixture-bank，须有服务端受控到账事实并逐项一致。截图和声明只有线索作用。[规范规则 v1](../../src/lib/finance/reference.ts)忽略首尾 ASCII 空格、大小写和单个内部分隔短横线，保留前导零，规范值限 6–64 位 ASCII 字母数字。未知规则留待核，不按同额猜配。唯一约束不含团队、日期、金额、命令键或规范版本。
- 已拒的同单同流水可关联新登记。相同流水在别单的未核线索不会抢占已核名额。跨团队并发核实只有一笔成功，冲突不返回他单信息。[回执](../../src/server/finance/payment-receipts.ts)与事件、核实和归属同事务，重试复查原身份、当前授权、签名和原键。客户回执不含内部编号、金额或参考。
- 无新环境变量、依赖、CMS 集合、外部请求、真实渠道、生产迁移或部署。F08 未开放上传、客户或员工页面、收款指令、分配、冲正、退款、结算或履约放行。真实渠道和商户规则须另行核准。

## 本地证据

- Node 24.22.1、锁定依赖、专属随机 PG15 虚构库。首次 `node scripts/test-crm.mjs finance-payments` 在已有客户授权下查询不存在的受控凭证，原占位入口返回 503，预期 404。实现后专项退出 0，测试库剩余 0。
- 覆盖截图、旧单未补签、换报价、未知渠道与无效参考、商户及币种等九项不匹配、同人别名、拒绝与补证、过期版本、授权撤销和签名不一致。两连接观察真实锁等待，分别验证先成功后冲突、先失败后成功。强制归属和审计回执写失败，交易根、归属、审核、事件、回执均无残留。验证空库、含授权前版升级、重复迁移、非空拒降级及 PG15 备份恢复。
- `npm run check` 退出 0。ESLint 0 错误、439 条警告，格式、1,686 个源码文件行宽、类型和单测 1,583/1,583 通过，无跳过。
- `node scripts/test-crm.mjs finance` 聚合退出 0，取消清理及 storage、identity、grants、terms、confirm、payments 六模式通过。原始日志只保留在本机。远端结果以最终提交的 push 与 PR 两轮 CI 为准。

## 独立复核后的权限修正

- 在 `c8721b4` 上复现同团队无权限人员可用错误差异推断记录是否存在。测试先收到 403，预期统一 404。现先校验原生财务角色、人员名册、该单有效授权及可核收款主体，再按主体筛选登记。查到有权登记后才比较案件版本，仍按登记人身份独立复核。
- 修复后 `finance-payments` 退出 0。普通运营、未获核实授权的财务和仅获另一收款主体授权的财务，分别对核实和拒绝动作交叉测试已存在与不存在的编号、匹配与不匹配的版本，均为相同 404，账本无变化。已获相应授权的登记人换管理员兼财务账号重新登录后，自核或自拒仍为 403。恢复校验在故障注入前执行。
- 修正后重新运行 `npm run check` 与 `node scripts/test-crm.mjs finance` 均退出 0，1,583 项单测通过，ESLint 0 错误、439 条警告，六个资金专项各自测试库剩余 0。
