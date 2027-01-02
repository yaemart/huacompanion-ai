# P3c-01 计算口径与来源标识交接

2027-01-02 · `codex/shanghai-p3c-01-operating-basis` · [一页小结](../shanghai-p3c-01-operating-basis-summary.md) · [计划第 1 批](../superpowers/plans/2026-12-27-shanghai-p3c-operating-metrics.md)

## 前置与变更

[#318](https://github.com/yaemart/huacompanion-ai/pull/318) 获批合并。基线 `fc9f9d163b0b38df7ac060791eb4e78c8a9d1af0` 的双亲为 `725e6a0` 和 `ed2879e`，文件树与候选提交相同。[主线 #1635](https://github.com/yaemart/huacompanion-ai/actions/runs/53240763840) 8/8 成功后创建独立分支。此处只记录基线 CI，本批远端检查见对应 PR。

- [类型](../../src/lib/operating/types.ts)定义 Money、Source、Anchor、Cut、Result、Rate 及互相独立的报价、折扣、费用、实际分钟和计费单位。来源在记账主体内识别，不使用归属位置作为去重键。Cut 保存规则摘要及各源上界。
- [纯计算](../../src/lib/operating/basis.ts)复用币种、资金单项边界、严格字段校验和带时区的时刻解析。readEntry 只读正整数最小单位字符串，wireMoney 也输出十进制字符串。方向独立处理。同币种累计额可超过单项上限，不接收负额或空明细。显式零额的依据由上游核对。
- rateAt 在同一主体、角色、币种的一组已批准费率中按发生时刻取唯一版本，区间左闭右开。缺失与重叠均返回 null，costOf 结果待核。调用者保留选中版本和原始偏移，跨费率分段由 04 处理。每个已批准分组用 groupCost 合计分钟后一次舍入，不能先逐行计算再求和。虚构版本显式指定半入或半偶，不设经营默认值。
- 本分支串行维护短索引、计划与历史排期说明。首批不连接数据库、不变更依赖、环境变量、迁移、权限或生产开关。未接入调用方，回退时可单独撤回本批代码。未上传日志和截图。

## 验证及接续

在 Node 24.22.1 下执行 npm ci。基线首次 npm run check 的 6 项本机监听测试因沙箱 EPERM 失败。允许回环后原样重跑，1623/1623 通过。

1. `node --experimental-strip-types --test tests/operating-basis.test.ts` 首次缺少模块，临时空实现验证 9 项断言均失败，完成实现后全部通过。补测空明细时发现会返回零，修正为拒绝后 10/10 通过，退出 0。
2. `node --experimental-strip-types --test tests/finance-*.test.ts` 53/53 通过，退出 0。
3. 文档补齐后第 18 章表格格式检查失败，已用项目 Prettier 重新排版。新增行的 20 处相对路径均可解析。完整重跑 `npm run check` 退出 0，1633/1633 通过，ESLint 0 错误、437 条既有警告。只新增未接入的纯函数，无受影响的本地数据库或 HTTP 集成。云端仍运行原有集成作业。

本批等待合并决定。合并后另核主线 CI，再从最新主线开 02 存储与升级批次。真实价格、人员及经营准入仍待分项核实。
