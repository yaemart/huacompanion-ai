# B0/B3独立读取工具使用与验收界限

2026-12-04东京。[中文小结](../trial-backup-independent-reader-summary.md)、[交接](../handoffs/trial-backup-independent-reader.md)、[原操作协议](2026-12-04-trial-b0-b4-operation-pack.md)。本页描述代码入口；本批不执行真实R2读取或平台操作。实际B单仍需三岗、窗口、独立只读权限、构建及故障收尾签认，代码合并不放行。

## 1. 入口与隔离

获批后使用Node24.22.1及已锁定依赖，从干净独立进程受控注入既有TRIAL_BACKUP_CHECK_ENDPOINT、TRIAL_BACKUP_CHECK_ACCESS_KEY_ID、TRIAL_BACKUP_CHECK_SECRET_ACCESS_KEY和TRIAL_BACKUP_BUCKET。不得复制Web运行环境；本工具不加载dotenv／Next／Payload，不连接PG。拒绝非空DATABASE_URL、PAYLOAD_SECRET、TRIAL_ACCESS_PASSWORD、执行器R2两项凭据，以及任何已设置的DRILL_ID；独立演练桶继续使用原检查路径。

唯一参数为--approval和一个绝对文件路径，例如下面是命令格式，非当前执行指令：

```text
node scripts/trial-backup-verify.mjs --approval /ABS/controlled/b-operation.json
```

输入须普通非符号链接文件，最多16KiB；非阻塞打开后以同一描述符验证类型，FIFO等非普通文件立即拒绝。批准v1为平面JSON对象，重复成员（包括转义后同名）、嵌套值及非规范JSON均拒绝。由操作者从独立签认记录准备并保管，不能从待验证配置抄出endpoint再给自己授权；程序比较批准记录和实际配置，不能代替签认、证明记录来源或验证IAM实际只读权限。账户endpoint规范化为https origin及根路径，桶须与既有normal桶一致；不一致在创建S3客户端及任何GET／HEAD前停止。
读取工具运行版本与被核验备份sourceSHA分别记录。后者来自本单批准的旧构建完整SHA，不能以新工具HEAD代换；本工具不需要部署到Web服务，亦不改变B2/B4原构建边界。

## 2. 输入字段

共同必填字段：version=1、mode=baseline或verify、operationID、endpoint、bucket、sourceSHA。operationID为1–64位字母数字起始及字母数字/点/下划线/连字符，不放姓名或联系方式；sourceSHA为精确40位小写hex。未知／缺失字段拒绝。
下面仅为虚构baseline结构，不是获批账户或操作记录，不能照抄执行：

```json
{
  "version": 1,
  "mode": "baseline",
  "operationID": "B-fictional-example",
  "endpoint": "https://00000000000000000000000000000000.r2.cloudflarestorage.com/",
  "bucket": "huacompanion-trial-backups",
  "sourceSHA": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
}
```

baseline只GET并严格验证latest.json，输出旧batch、索引SHA及指向complete的SHA；不下载三载荷、不核实旧批次恢复能力。仅SDK明确NoSuchKey且HTTP404可返回present=false；403、NoSuchBucket／其他404、超时及畸形响应一律失败，不能猜为空。
verify在共同字段外必须包含b0、previousBatch和lastSuccess。b0与lastSuccess均为带毫秒的规范ISO UTC时间，前者不得晚于后者；previousBatch必须显式为B0确认的旧batch或null（仅B0明确无指针时）。这三个值来自同一操作记录及当轮状态，不从R0旧快照、当前latest或工具时钟重新生成；再次读取仍沿用原记录，工具不重写文件。

## 3. verify做什么

- 索引及complete各不超过16KiB；v1字段集合固定，batch路径及SHA格式严格，complete原字节SHA须匹配索引。
- source精确匹配，拒绝旧batch；B0≤startedAt≤capturedAt≤completedAt，completedAt须精确等于lastSuccess。startedAt最大26小时、未来容差5分钟是机械边界，不是RPO或SLA批准。
- 恰好database.dump、media.tar.gz、inventory.json三项；每份为正安全整数且≤64MiB，先HEAD再GET实际字节与独立SHA核对。超限、缺失或同长度内容损坏均失败。
- SDK反序列化前约束原始响应：4xx/5xx错误正文最多16KiB，成功GET要求200且无Content-Range，声明长度须与实收相符；流式、取消或异常均销毁原流。HEAD成功的Content-Length表示对象大小，不能当作HEAD正文长度限额。
- 结束前重新GET原latest和固定batch/complete，原字节必须一致；不追新batch或替换原时间。只证明取证时点完整性，不承诺远端永久不变。
- 默认60秒总读取期限；SIGINT／SIGTERM取消，错误分支关闭客户端。先close成功、后输出成功JSON；非零退出或不完整回执不得签通过。JSON只含操作号、观察起点、mode、绑定时间／SHA／字节数、桶与endpoint摘要，不含完整endpoint、凭据或载荷正文。

载荷只在内存核验，不保存、解包、恢复或清理远端对象；因此不产生R1落盘输入。stdout回执由操作者保存在受控新文件，不覆盖旧证据；原记录／回执和实际权限依据仍须独立复核。本地文件权限及签认真实性不是此工具自动证明的内容。
失败始终非零退出、不输出stdout成功回执。若已有合法上下文，stderr先输出ok=false的去敏失败JSON，再给固定错误消息；仅保留原选batch、索引／complete SHA、已核过的文件摘要及stage，关闭失败另标closeFailed。不会回显SDK正文、完整endpoint或新漂移目标。失败记录用于原目标交接，不构成部分通过；停止本次B3，不能以新latest／lastSuccess替换原记录盲目重跑，本工具不自动恢复失败验证。

## 4. 兼容、停止与后续

原trial:backup:check仍是轻量GET清单＋HEAD漏跑检查，不能代替本工具；默认启动、调度、产品写入开关、env文件及数据库不改。backupStore旧调用仍默认64MiB，新入口按对象指定更小限额；共享读取也拒绝异常范围／长度，privateRead共享普通文件读取新增非阻塞类型拒绝。readOnly对象无写接口，测试使用真实S3Client和无网络内存transport，常规发布读回／HEAD及文件读取须随专项与CI回归。
任一读取失败不签B3，不重触发备份、不改state／slot／源版本／权限；保存／排队／运行配置复位及仍在途的处理继续按原B单F卡，不能据此工具成功或失败执行平台动作。故障收尾入口尚待顺序交付及受控验收；R1全新本机隔离恢复、载荷保管和tar根目录规则在后续恢复工具处理。
实际R2权限、现场构建绑定、停止耗时、R1可恢复性与平台复位都没有本批现场证据，B0继续阻塞。原始虚构报告仅本机忽略归档，云端最终CI按交接与草稿PR精确SHA实核。
