# P2b B11b 客户确认与回放小结

#231 合并后的 [main CI #1191](https://github.com/yaemart/huacompanion-ai/actions/runs/48973551063) 六项全部通过。B11b 接续 B11a 的守卫，实现首次客户确认和持久化原键恢复。

客户首次确认时，系统在同一数据库事务内核验身份、当前权限、报价版本、冻结合同和执行条件，登记确认人、服务单阶段、工作流和签名回执。确认后服务单的资源落实标记为 false。申请重试时仍核当前授权，已成功的同一请求只返回原结果。

专项通过真实 PostgreSQL 事务验证回滚、锁竞争和新进程回放。HTTP 对接属于下一批 B12。环境、验证明细与分支交接见[实施记录](handoffs/shanghai-p2b-confirm-command.md)。
