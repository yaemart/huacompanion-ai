# CRM D1d D1：咨询与消息安全分页投影

2026-11-30。已实核 PR157 合并，从最新 origin/main `63e92d224a47d2c087624c9fbf43809cb54af117` 新建 `codex/crm-d1d-projections`，草稿 [PR158](https://github.com/yaemart/huacompanion-ai/pull/158)，最终提交及精确CI见PR回执。本批只执行 D1；D2 收权、D3a/b 界面和 D4 放行等用户逐批合并后继续，产品授权仍关闭。

新轨 `/api/customer` 无 resource 仅返回 available/authenticated/track/customerID/email；显式 inquiries/messages/notifications 分页，默认25、最大100。messages 必须有安全整数 inquiryID，其他资源拒绝该字段；重复、未知字段或动作拒绝。未登录摘要不含身份信息，资源请求401，错误和成功均 no-store；旧轨响应结构保持。

咨询必须有当前 inquiry view；case view 不继承。旧关联（含 inactive）中的 conversation 指针仅定位候选，不构成授权；无指针 none，多个候选或完整原始 inquiryLinks 非唯一合法同咨询字符串引用均 unavailable。共享会话即使双方都有 view 仍409，不返回消息或计数。授权过滤后计数与分页；消息只含 public 的 id/text/author/createdAt，按 createdAt,id 稳定排序，其他按id。

读取在 READ COMMITTED/READ ONLY、281→283→272 下重查真实会话、账户及轨道；会话关系校验、消息数量与当页正文同一 SQL 快照，避免客服280与授权281锁序反转。存储失败503，无权404。通知分页和已读委托 C1，不更改发送路径。

实际旧聚合摘要泄露反例、JSON数字42误匹配字符串编号42均 RED→GREEN。真实 PostgreSQL 覆盖101咨询/201消息/101通知、多页无漏、全部字段白名单、无会话/多咨询/重复/删除/异常引用、关系变更、case-only、真实281等待后撤权/退出/停用、READ ONLY及读取全表零写、真实数据库失败；新增实际 Next HTTP 检查严格 query、匿名/旧轨/新轨摘要、409/503隐藏及同源已读。最终专项、`npm run check`（968/968、lint0错误/434既有警告）、完整 `npm run test:crm`（生产build/154页面/实际HTTP）及 `npm run test:modules` 均退出0；业务/runner333≤400。单次独立复核0严重/3重要/1轻微；三重要集中修正，空白（含Unicode空白）引用误开放、int4超界503、数组/字符串/额外字段已读错误写入均真实RED→GREEN，之后专项/check/完整CRM/modules再次退出0，无二次复核。精确HEAD云端CI由PR158最终回执记载。未单跑本地subscriptions：本批不改发送路径，完整CRM已回归C2发送兼容，云端订阅步骤仍须对应HEAD实核。

裁量：仅D1独立PR（若误判则本轮范围不足整份D1d）；字母任务手工原文核对（若遗漏可能漏验）；历史指针只定位不全库搜索（新账户无旧指针暂时没有历史消息）；旧rollback测试显式传已持事务（若误判旧事务覆盖偏弱，生产读取仍由实际只读/锁竞态证明）。

复核范围裁量：D2收权依赖后置（未实现），D3身份草稿/在途响应后置（界面未验），D4初始化/恢复/放行后置（整阶段未完成）；旧轨上限及消息规则保留（旧局限仍在）；既有C1空根正文/旧夹具与C2连接提示/人工计次不变（原行为保留）。复核者只静态核对，实施者跑DB/build/HTTP/CI（若遗漏须补验）。

延期轻微：内部调用若显式传空req会跳过customerRead事务；当前HTTP不传此参数、回滚夹具传真实transactionID，后续可收紧内部类型/守卫。

无依赖、迁移、产品环境变量或.env变更，无真实邮件/费用；只用专用CRM随机虚构库。其他任务五份草稿和worktree保留，两个无本次标记的遗留空测试库保留；仅删除已核实本次中断的随机库。原始报告仅本机忽略目录 `.local/crm-d1d-projections/`，未上传Git。不合并、不部署，`customerAccessReleased()`仍返回false。
