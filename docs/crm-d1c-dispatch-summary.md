# CRM D1c C2：投递前授权与领取竞争

2026-11-30。重新核实 PR156 已合并，基点 origin/main `5a610591b04e643f38ba668ef2b59787dd78f5ee`；空分支 `codex/crm-d1c-dispatch` 快进到此基点后实施，未叠加未合并 PR。

客户任务在原发送锁282之前分流，短事务固定 READ COMMITTED，按281→283→282重读版本、状态、到期/租约、设置、账户和通知权威目标view，全部允许才占用local通道并计attempt。来源读取失败在占位前转retry/uncertain，保持原attempt、清lease、原23小时和5次边界；单条错误不取消后续任务。员工任务仍走原updateMailJob和发送分支。

提供者前另开同锁序短事务，重验当前授权、租约、接收地址/语言/原幂等键及23小时上限；失效则disabled，领取后的attempt不伪造为零，并释放自己占位。复核提交是授权决策点，后续撤权不追溯撤回已批准邮件。网络仅保留原local transport协议，不持业务/客户/领取锁，原10秒提供者超时、60秒租约、70秒占位和供应商键保持；提供者开始后通道提交丢响应记uncertain，领取/结果提交丢响应不盲重建任务。

实际worker选中后撤权反例RED：旧实现attempt1应0；当前零provider、零attempt、零占位。真实PG覆盖领取后撤view/停用/改邮箱/来源错/跨23小时、批准后撤权、完整旧轨文案深等、同版本双领取/旧lease、真实281等待下撤view/停用/logout、来源错误queued/retry/uncertain/过期running及同批后续客户发送；提供者503/409/丢响应，admit/claim写/领取提交/最终决策提交/通道提交/结果提交故障，sent重放全表零写、23小时/5次终止。通道提交丢响应及跨23小时均另有实际RED→GREEN。

check968/968，lint0错误/434警告；完整订阅 --crm-isolated 退出0；完整CRM（build/154页面/HTTP）及modules退出0，业务/runner317≤400；独立整批复核与最终CI待真实结果补记。无迁移/依赖/产品环境变量或.env变化，产品customerAccessReleased仍false，无合并、部署或真实邮件；其他五份任务草稿和原worktree保留。原始日志仅本机忽略目录.local/crm-d1c-dispatch，未上传。

实施裁量：字母任务手工逐条核对；后台邮件按账户和目标view而非浏览器session，logout串行但不撤销邮件授权；最终复核绑定地址/语言/键，变化停止该任务，跨窗口保守uncertain需人工核实。完整订阅新增显式`npm run test:subscriptions -- --crm-isolated`，复用已验证55443专用集群和随机hua_subscriptions库，核对角色/版本/目录，不使用原demo state、不伪装CI；测试CLI预加载器只检查URL以保留实际CLI危险重置拒绝验收，登录fixture和主runner仍严格检查连接覆盖参数。代价是额外测试守卫路径及跨窗口人工处理。
