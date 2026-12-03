# D4b 旧结构配套恢复与全迁移兼容验证

接续用户确认的D1设计、D1d计划D4 Step3及本次“下一批”。GitHub实核PR187 merged b7a381cf92880a18a60e7551151e4478eeab29ce含最终a0ba059；fresh main同b7a381c，初始干净。分支codex/crm-d4b-legacy-upgrade，复用原生隔离worktree，Node24.22.1及锁定依赖不变。

## 边界与路径

仅完成Step3的旧结构恢复／迁移前半段。release仍literal false，不部署、不真实服务／用户库／平台资源／自动合并；管理员产品预检→应用→重启→回执、新账户初始化、真实产品成功／丢响应／并发另批，不以内部测试代替产品验收。
从现有登记迁移中取A1 `20261129_100000_customer_business_access`之前的前缀，在父runner新建的空随机库真正执行旧迁移，造虚构旧账户、旧授权、已确认报价历史与私有图，不能先全迁移再down伪装旧结构。此为历史迁移前缀重建的虚构快照，不是真实历史备份，不能代替生产旧备份验收。
复用D4a captureCrmAccessRestore／restoreCrmAccess的同进程proof、归属、目录、精确成员、哈希、只读快照、Buffer与PG15客户端，恢复到本轮新空目标。恢复前后必须证明A1四张私表及110000新增列不存在，源与目标逐表／媒体一致；源保持旧结构，不执行升级。
仅磁盘清单独立对照登记，目标新进程用Payload默认migrate文件发现执行全迁移并验证迁移记录；不得schema push。旧表原列／旧ID／报价已确认事件／旧授权及会话指纹不变，新增私表为空，旧账户不自动转换。新增通知列为NULL。旧迁移记录按原ID全列保留，仅允许追加新项；同库重复迁移／读回同时比ctid/xmin和序列状态以抓同值更新／序列消耗，跨库仍逻辑比较。全迁移再跑一次必须全表零写；独立新Payload进程读取旧轨、历史原键回放、旁观者隔离和私图模型／hash，前后全表不变。

## 安全与失败

父runner在创建源后发本轮runID并盖章。子入口先只读核验URL、HUA_CRM_RESTORE_SOURCE_DB父源绑定、PG15／角色／集群／标记，再核实.local目录／owner／realpath，全部通过才加载Payload或造资源；target=true必须不同于父源并在Payload前匹配固定私有文件目标名。提取D4a已验证入口为assertRestoreRunner({emptySource?:boolean,target?:boolean}?)，两mode复用；升级mode另用完整用户对象目录检查空源后才执行迁移。未知／缺／伪造归属不能改任何库或文件。
新mode customer-access-upgrade跳过runner的默认全迁移，只在已核实源调用测试；其他mode保持原流程。完整CRM注册新mode。target由创建者finally清理，source由原runner清理；不清共享PG或别的库。目录、私图及快照仅本机.local忽略保存。
故障注入只在测试子进程包装真实迁移up，在A1／110000完成SQL后抛真实数据库错误；验证该迁移整事务回滚、迁移记录不谎报，已完成前序迁移可保留且无隐式授权。清楚区分迁移失败与恢复失败，不销毁原归档，不在真实库上重试。
失败时不能报放行；原旧源／归档仍可作为隔离恢复依据。任何真实数据、错误集群／标记、预填源、旧ID或指纹变化均停止。进程读回不代表物理服务器重启或完整媒体HTTP验收。

## 交付

src／scripts目标180、硬限400，无压缩或豁免，不改业务src、schema／依赖／部署环境。新增内部mode和父子进程标记只用于虚构测试。独立中文小结与handoff；公共索引未指定整合者则不写，在PR提供入口。
本轮check、完整CRM／modules、提交后专项及一次fresh整分支复核；重要项单轮RED→GREEN，轻微延期。尽早draft PR，最终SHA两套CI（含订阅与备份）逐项实核，不借PR187绿色，不将本地未跑订阅／Docker称通过；不自动合并。
