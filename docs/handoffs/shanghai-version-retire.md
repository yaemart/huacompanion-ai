# P2a任务4C退役交接

2026-12-05东京。[小结](../shanghai-version-retire-summary.md)、[设计](../superpowers/specs/2026-12-05-shanghai-version-retire-design.md)、[计划](../superpowers/plans/2026-12-05-shanghai-version-retire.md)。

## 基线与边界

GitHub实核PR206 merged71c12393f07b336f833b421a320df3eaf6ad323e，源c89882aab2825007e93d528250f448ecacd5b557，包含关系及fetch最新origin/main一致，初始status干净、旧工作树与main相同。复用既有隔离worktree，从最新main新建codex/shanghai-version-retire，未复用旧分支；其他任务不清理。main合并CI47478130919首查in_progress，不预记成功。

已读AGENTS、handoff入口、PR206独立交接、总计划/设计、多电脑规范、安装版Next route guide，无新路由。Node24.22.1；锁未变化按多电脑规范复用已安装依赖。用户已授权明确范围后按计划内联，不重复索取执行确认。基线check结果按实际补。

内部retire复用原命令/锁/回执；只新动作强制原生身份，旧四动作不改。approve、运营资格/区间、公开价/HTTP/UI/P2b仍后续；整个任务4不提前完成。开关保持关闭，不部署、不调用真实业务服务、不操作用户库、不自动合并。

## 裁决及代价

1. 先退役而不猜批准规则：停止未来选择不增加正式可售能力，避免混经营待定项；代价是任务4/营业仍需后续。
2. 当前admin显式team/本队主管可退役自己已审核版本，新动作强制原生对象，实际FK仍限当前team、不再验新资格或非退役售价：停止不等于自批，不扩跨队历史；代价是迁出历史需另批修复，退役不可逆，替代需新版本审核。
3. 增量SQL CHECK仅加retire，存在retire事件则拒绝down：保留不可变回执与旧应用/原键，不开批准；代价是不能强行降级schema。

## 验证与交付

本批先目标RED再实现；实际专项、迁移、完整check、CRM后modules、一次fresh整批复核及最终SHA CI按实际补，不预记。延续PR204两轻微（拒绝正文独立价/成本标记、合法退役下旧审核字段SQL单项负控）及PR206访问器kind轻微，不混本批。

需要增量迁移，无字段/生成类型/依赖/业务env变化；只在runner随机虚构PG15执行，不对用户库迁移。旧应用可停止新调用但保留数据，存在退役事件禁止down，不删审计或清原键。

本分支只补总计划任务4指针，公共handoff/progress由指定整合者串行索引，现有历史不动。原始日志仅本机忽略归档不上传；长期交接以Git、PR及精确SHA实核CI为准。
