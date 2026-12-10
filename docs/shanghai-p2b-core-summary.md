# P2b B05a 一页中文小结

PR220合并main `7886511` 的[CI run1128](https://github.com/yaemart/huacompanion-ai/actions/runs/48419168224)总流程／6作业成功后，在`codex/shanghai-p2b-core`接续。完整B05原型业务489行超400硬限，按计划拆为B05a与B05b；本批只交付完整锁序、门禁和原生证明，整体B05尚未完成。详见[独立交接](handoffs/shanghai-p2b-core.md)。

新事务固定271→281→283→272，支持同序共享只读；同req、真实PG锁／隔离／只读与私有owner证明一起核验。旧新事务非法嵌套直接拒绝，父事务结束后上下文失效，不阻止正常后续操作。实际数据库归属继续验证，报价还必须有明确目的flag与匹配runID。

客户身份只能由真实Cookie产生私有WeakMap证明，锁内按原tokenHash和原customer/session重验。伪造JSON、复制证明、等锁时注销／改绑／停用拒绝，原生员工撤权也按真实锁竞争重读。

直接等待真实COMMIT并预检约束。失败不留事务session；没有签名回执证据时，提交异常或丢响应明确unknown、保留原正文原键。本批不具备B05b签名回执／独立核实恢复，不开放报价命令或产品入口。

最终check退出0：1478/1478、lint0错误／440既有警告，1384源码行长无例外；完整报价aggregate、旧客户核心／确认、原生员工会话、完整modules（含Chromium）及49页生产构建均退出0。一次独立复核1严重／4重要已单轮19个真实RED转GREEN，另补tokenHash-only负控；1项Minor延期。补强后业务319行；[PR221](https://github.com/yaemart/huacompanion-ai/pull/221)记录最终精确SHA两路CI，完整旧content／provider-review由既有CI执行，不能沿用初版结果。无新依赖／迁移／生产开关；只用自建随机库，无宿主端口，不部署或真实外发，原始报告未上传。

下一步由用户合并B05a，实核main CI后从最新main实施B05b，整体B05闭合后才进入B06。
