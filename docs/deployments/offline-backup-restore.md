# 虚构备份离线落盘与隔离恢复工具

仅供本机虚构备份演练。入口没有 S3/Render 传输、线上数据库 URL、真实发送、配置修改或部署能力。
当前 synthetic-v1 标记约束操作范围，不证明陌生 SQL 安全；不要把真实备份改标记后导入。
原生 PG 是独立目录/角色/Unix socket/进程隔离，不是 SQL 系统调用沙箱。实际资料仍须另行批准及无外网运行环境验收。

## 最短虚构演练

使用 `.nvmrc` Node 24.22.1、锁定依赖和 PG15 的完整工具目录：

```sh
npm ci
PG_BINDIR=/ABS/POSTGRES15/bin node tests/integration/offline-backup.mjs
```

测试只新建自有虚构集群、媒体、审批和对象快照，不读取 dotenv，不连接已有库；测试结束停止自有 PG，保留私有目录并打印位置。
CI 同一入口在 backup-test 镜像中用 `--network none` 运行。本机无需 Docker 也可验证原生 PG 路径。
本批本机 PG15.15 只是虚构夹具证据，不代替来源 PG15.20 的实际归档兼容性验证，也不代替真实 65→82 演练。

## 两个独立入口

下面的绝对路径均为示意。先准备当前用户私有、非同步的目录（0700），所有输入文件 0600、普通文件、单链接；目录路径须规范化，不能经过 symlink。
PG 工具目录允许 Homebrew opt 别名，但启动前固定真实路径并核对工具主版本15。执行者负责可信工具来源。
命令在净化环境运行；若继承 PG*、DATABASE_URL、Payload/试用口令、TRIAL_BACKUP__、AWS__、RENDER_* 等变量，CLI 将拒绝。

```text
env -i PATH=/ABS/NODE24/bin:/usr/bin:/bin node scripts/backup-materialize.mjs --approval /PRIVATE/approval.json --input /PRIVATE/objects --parent /PRIVATE/bundles
env -i PATH=/ABS/NODE24/bin:/usr/bin:/bin node scripts/backup-restore.mjs --bundle /PRIVATE/bundles/bundle-ID --parent /PRIVATE/restores --pg-bin /ABS/POSTGRES15/bin
```

落盘审批为严格平面 JSON，精确九字段：version=1、kind=synthetic-v1、operationID、sourceSHA（40位小写hex）、b0、previousBatch（旧批次或null）、lastSuccess、batch、completeSHA256。
operationID 为1–64位字母数字开头的字母数字/点/下划线/短横线。时间为规范毫秒UTC；批次沿用 auto/YYYYMMDDT九位数字Z-32位hex。
对象目录包含 latest.json 和固定 batch 下的 complete.json、database.dump、media.tar.gz、inventory.json。
可参考 `tests/helpers/offline-backup-fixture.mjs`；它的默认字节仅供完整性单测，只有集成生成的真实 custom dump 能用于 PG 恢复。

## 成功、失败和证据

- 落盘复用原 verify 规则：三载荷各≤64MiB、完整GET字节/摘要、B0与lastSuccess时间、新批次、首尾指针不变；开始距验证≤26小时。超龄包拒绝，不改时钟绕过。
- 新建随机 bundle 目录；独立文件进程逐层固定目录身份，在固定cwd下读写，根内中间目录也须私有。写入 intent、元数据、三文件及收据，关闭输入、完成校验后发布 COMPLETE。缺失/损坏标记、存在INVALID或任一载荷不匹配均拒绝，不依赖收据的一句ok。
- COMPLETE/SUCCESS统一通过临时文件写入、同步/关闭及无覆盖发布。发布失败写INVALID并撤除标记；若这两步均无法落盘，状态未知，禁止沿用可见标记自动继续，保留输入与stderr交给人工核实。命令失败不以目录里碰巧有文件认定完成。
- 媒体解析流式有界；总输出≤1GiB、普通文件≤10,000、单文件≤64MiB。支持普通ustar/GNU基本头的根目录及平铺普通webp；链接、路径穿越、PAX/GNU扩展成员、重复、损坏和额外数据均拒绝。当前不是通用tar导入器。
- 恢复只建空集群，SCRAM、无TCP监听、专用私有 socket。无外部目标参数，不用clean/create，不覆写开发库；custom dump用exit-on-error/no-owner/no-acl/single-transaction恢复。
- 逐表规范内容摘要和媒体引用必须与 inventory 完全匹配。报告额外观察列/索引/约束/触发器/函数摘要、序列值/is_called及迁移名称；inventory未含这些源侧对象，不能宣称这些额外观察已与源侧完全比较。
- SUCCESS 只在比对、客户端关闭及本次PG成功停止后生成。报告的stopped只证明本机自有实例，不证明任何线上状态。没有SUCCESS或命令非零均不得算演练通过。
- 中断、摘要错误或归属不符即停止当前流程；不换批、不down、不schema push、不清除状态/历史。若owner/PID/启动信息不符则拒绝发信号，解除子进程引用后CLI退出失败，资源可能仍在，按私有证据人工核实；不得猜PID结束服务。集成测试只在捕获并再次核实systemID/数据目录/PID后清理其自身孤儿夹具，不提供通用强停入口。
- 备份原包不改；失败包/恢复目录/日志不自动删除。由执行者核实停止及自有范围后，按获批保留策略清理。SIGKILL/机器掉电可能留下实例或部分目录，不承诺自动恢复收尾。

成功/失败证据存于工具打印的私有路径：approval、index/complete、三载荷、receipt/COMPLETE；恢复的report/SUCCESS或FAILED.json、数据库目录、owner与postgres.log。
日志和实际载荷不进 Git/PR。标准错误仅固定阶段消息，不回显SQL、凭据或对象内容。失败在进程启动前也可能没有PG日志；保留输入摘要和阶段，先检查参数/权限/工具版本，不改线上重试。

## 后续门槛

本批不接云端下载、不导入实际资料、不自动执行候选业务迁移或启动应用。
下一次另审：单桶只读传输及凭据生命周期、真实资料落盘与保留、新鲜配套备份、源侧schema/序列清单、65→82第二副本升级、RPO/RTO和维护窗口。离线CI成功不会自动授权这些动作。
