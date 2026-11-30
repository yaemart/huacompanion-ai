# CRM D1c C2：投递前授权与领取竞争

2026-11-30。PR156合并后从最新origin/main `5a610591b04e643f38ba668ef2b59787dd78f5ee`开始，分支`codex/crm-d1c-dispatch`，草稿[PR157](https://github.com/yaemart/huacompanion-ai/pull/157)。最终提交及对应CI见PR回执。

客户任务在282前分流，READ COMMITTED按281→283→282重读版本/状态/lease、设置、账户及通知权威目标view，允许后才占位和计次。来源错先退出失败事务，重新取锁、重读版本/状态后退避，不能沿Payload已清掉的transactionID覆写其他worker。员工/digest保持原分支。

最终复核绑定地址/语言/原键，把批准写入已有私有lease阶段`approved:<claimUUID>`，提交后由独立连接读回，才允许外发；不能把安装版适配器“正常返回”当作COMMIT证明。workflow-settings原生写281互斥。批准提交为决策点，后续撤权不追溯当前邮件；网络不持业务/客户/领取锁，实际transport回调再次检查绝对截止，保留10s提供者超时、60s租约、70s占位、23h/自动5次及原供应商键。

未知历史失权/停用/终止保留uncertain且nextAt=null，不伪装disabled；领取后的attempt不伪造为零。提供者后通道提交丢响应保留uncertain；结果提交丢响应不重建任务。首次/二次30/60s与Retry-After兼容，sent重放零写，无历史补发。

实际worker选中后撤权、真实COMMIT中止、Payload真实afterRead杀事务与并发胜者、设置双顺序、来源及transport期间到期/缺期限、未知历史、退避均RED→GREEN；另测当前view/停用/邮箱变更、双领取/旧lease、真实logoutCustomer等待、来源错同批继续、admit/写入/四类提交及提供者故障、旧轨文案深等。单次复核原判1严重/4重要/2轻微，退避按实际影响升重要；一轮修1严重+5重要，无二次复核。

修正后check968/968、lint0错误/434既有警告，完整`test:subscriptions -- --crm-isolated`退出0；完整CRM（build/154页面/HTTP）及modules均退出0。源码/runner390≤400，无预算例外。订阅入口核对55443专用集群角色/版本/目录，再创建随机库；不使用原demo state、不伪装CI。CLI预加载器仅检查URL，实际CLI保留危险重置拒绝验收，登录fixture和主runner仍严格检查连接覆盖参数。

裁量：字母任务手工逐条核对；后台邮件依赖账户/view而非浏览器session，logout不撤销独立邮件授权；跨截止及私有lease新阶段须保留原键和未知状态做恢复。管理员retry-mail置attempts0是既有显式人工动作，自动5次不是跨人工重置的终身上限。C1延期项、D1d投影/界面/解链/放行后置；独立复核仅静态，实际全套及CI由实施者核实。

延期轻微一项：CRM隔离连接失败提示误建议demo，实际目标严格55443且不回退。无迁移/依赖/产品环境变量或.env变化；CMS全局hook变更，继续本地开发须重启进程（测试均新进程）。其他五份草稿及原worktree保留，原报告仅.local/crm-d1c-dispatch未上传。不合并、不部署，无真实邮件，customerAccessReleased仍false。
