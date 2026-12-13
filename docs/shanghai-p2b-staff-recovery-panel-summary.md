# P2b B13c 员工报价恢复面板

#235 合并后，[main CI #1211](https://github.com/yaemart/huacompanion-ai/actions/runs/49046072272) 六项通过。员工可在业务中心原服务单查看经过身份、团队和权限复核的未决请求，选择按原键重试。取得回执后，工作台刷新服务单。

未决原件暂时丢失或被替换时，从侧栏切换再返回，原服务单仍锁住冲突写入。员工身份被拒绝或服务单已转组时，工作台撤下旧详情。真实浏览器验证了写入成功但响应丢失、服务重启后按原键取回回执，全表未新增写入。专项 HTTP 通过 23 项，单测通过 1,503 项。

下一批为格式 3 另存编辑，随后接审核与发送。若旧授权刚好在点击报价重试前发生变化，可先在授权面板选择“安全刷新”。[独立交接](handoffs/shanghai-p2b-staff-recovery-panel.md) · [草稿 PR #236](https://github.com/yaemart/huacompanion-ai/pull/236)
