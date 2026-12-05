# P2a任务4C与福冈→上海换电脑小结

2026-12-05东京。[详细交接](handoffs/shanghai-version-retire.md)、[总计划](superpowers/plans/2026-12-04-shanghai-p2a.md)、[4C设计](superpowers/specs/2026-12-05-shanghai-version-retire-design.md)。

GitHub已实核PR207合并至6e93846a29a790ccd433feeacba5d5f6fe3b2396，包含最终源42f3ec32ef3f3767dda923fd1bfb6bb69b50cb28。4C完成内部显式退役、原子审计与原键恢复，保留审核及旧报价历史。批准、资格／区间、运营选价、UI和P2b仍后续；整个任务4尚未完成，不能据此营业。

当前codex/shanghai-version-retire从源提交ff-only对齐合并main后，只补换电脑文档；初始无未提交修改，其他任务文件／worktree／本机资料保留。经用户指定，本分支串行补公共handoff/progress简短索引，历史不覆盖。换电脑文档另建草稿PR，不重开已合并PR207；最终完整SHA、推送一致性及新CI在该文档PR实核，不借旧绿色。

历史源42f3ec3的本机check1426/1426、完整CRM后modules、HTTP均退出0；push47484199403与pull_request47484203772均同SHA attempt1成功，各4作业12关键步骤，云端订阅和备份通过。本轮另复跑check1426/1426及真实PG退役专项均退出0，未重跑完整CRM/modules/HTTP或独立订阅／Docker。专用PG15/55443无其他客户端后smart正常停止，3个未核归属随机库及全部目录保留，个人5432未动，项目Web/worker无残留；详见交接。5项轻微延期保留，不顺带改业务。

上海先同步核对交接提交、最新main和PR，再准备Node24.22.1、锁定依赖、独立PG15/55443/crm_owner和Chrome，仅用runner随机虚构库。福冈.local/crm为跨worktree符号链接，不能复制其绝对路径；.env、密码、数据库及媒体不随Git同步。4C需20261205_140000约束迁移和全部前置；有retire回执禁止down，恢复保原正文原键。没有新业务env或依赖，本轮无新迁移。

下一步先核对并细化任务4剩余批准、当前能力资格、有效区间／重叠和运营可选版本的最小下一批范围及验收；待用户指示实施，下一业务分支从届时最新main建立，不跳UI/P2b、不猜经营值。开关关闭，不合并、不部署、不调用真实业务服务、不操作用户库。原始证据只在福冈本机忽略归档，长期以Git、PR和精确SHA CI为准。
