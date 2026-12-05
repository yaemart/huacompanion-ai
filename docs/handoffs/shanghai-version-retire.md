# P2a任务4C退役交接

2026-12-05东京。[小结](../shanghai-version-retire-summary.md)、[设计](../superpowers/specs/2026-12-05-shanghai-version-retire-design.md)、[计划](../superpowers/plans/2026-12-05-shanghai-version-retire.md)。

## 基线与边界

GitHub实核PR206 merged71c12393f07b336f833b421a320df3eaf6ad323e，源c89882aab2825007e93d528250f448ecacd5b557，包含关系及fetch最新origin/main一致，初始status干净、旧工作树与main相同。复用既有隔离worktree，从最新main新建codex/shanghai-version-retire，未复用旧分支；其他任务不清理。main合并CI47478130919首查in_progress，不预记成功。

已读AGENTS、handoff入口、PR206独立交接、总计划/设计、多电脑规范、安装版Next route guide，无新路由。Node24.22.1；锁未变化按多电脑规范复用已安装依赖。用户已授权明确范围后按计划内联，不重复索取执行确认。基线check1426/1426退出0，lint0错误/440继承警告；原依赖/锁不变。

内部retire复用原命令/锁/回执；只新动作强制原生身份，旧四动作不改。approve、运营资格/区间、公开价/HTTP/UI/P2b仍后续；整个任务4不提前完成。开关保持关闭，不部署、不调用真实业务服务、不操作用户库、不自动合并。

## 裁决及代价

1. 先退役而不猜批准规则：停止未来选择不增加正式可售能力，避免混经营待定项；代价是任务4/营业仍需后续。
2. 当前admin显式team/本队主管可退役自己已审核版本，新动作强制原生对象，实际FK仍限当前team、不再验新资格或非退役售价：停止不等于自批，不扩跨队历史；代价是迁出历史需另批修复，退役不可逆，替代需新版本审核。
3. 增量SQL CHECK仅加retire，存在retire事件则拒绝down：保留不可变回执与旧应用/原键，不开批准；代价是不能强行降级schema，旧应用不支持新退役回执时须保原键并等待兼容代码恢复。

## 验证与交付

本批真实原生retire503目标RED，以及旧SQL动作CHECK拒绝retire23514先实跑；最小实现后新专项退出0。新mode覆盖价格/成本、当前管理员显式跨队、本队主管/创建人、外队历史创建人不授权、额外角色撤权、对象副本/JSON401；唯一范围的售价先停后成本仍可停止，主体暂停/过期不妨碍停止，实际FK迁队仍404。原definition/version/owner/审核人日期原因和quote1/2已发/已接受历史/服务单均核指纹不变。

真实独立进程：提交后独立读回丢失503，使用原JWT在新进程authenticateCrm重新取得原生对象，原正文原键回放且全表零写；没有通过新登录引入会话变化伪称零写。同键/异键真实锁等待一笔/一409；角色/active/team、引用迁出与原生logout双顺序；恢复权限须重新登录，同键原回执仍零写。审计、事件插入以及deferred COMMIT真实失败均整笔回滚，故障解除后原键可成功；正确HMAC但错误state或目标尚未退役的伪回执503。

增量迁移空库runner、旧事件下down/up及up重复、旧ACK回放保持、approve SQL23514、已有退役事件down拒绝、UPDATE/DELETE/TRUNCATE触发器及重复migrate均实跑通过。新动作强制native，旧命令retire占位负控由503改401（未绑定员工），其余旧四动作/原格式未改。

首轮新专项的测试计数曾把文本count拼接，核对helper类型后转Number；一条日志超过200字符改拆行，没有豁免。新增历史报价夹具误用confirmed，被D4构建类型检查拦截；查实际enum后改accepted，夹具专项再次通过。最终完整check1426/1426、lint0错误/440继承警告、类型/格式/1329文件行长通过；修正后完整npm run test:crm退出0，随后顺序npm run test:modules退出0，包含新retire、旧commands/read和原HTTP240次501。src/scripts总增删55行，无生成类型变化。一次fresh复核及最终精确SHA CI仍须实际核销，不预记。延续PR204两轻微（拒绝正文独立价/成本标记、合法退役下旧审核字段SQL单项负控）及PR206访问器kind轻微，不混本批。

需要增量迁移，无字段/生成类型/依赖/业务env变化；只在runner随机虚构PG15执行，不对用户库迁移。旧应用可停止新调用但保留数据，存在退役事件禁止down，不删审计或清原键。旧应用只能保持旧动作与维护读取；新retire恢复若503，保留未知结果和原正文原键，恢复兼容应用后核回执，不用只读状态代替确认。

本分支只补总计划任务4指针，公共handoff/progress由指定整合者串行索引，现有历史不动。原始日志仅本机忽略归档不上传；长期交接以Git、PR及精确SHA实核CI为准。
