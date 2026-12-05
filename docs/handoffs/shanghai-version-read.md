# P2a任务4B维护读取交接

2026-12-05东京。[小结](../shanghai-version-read-summary.md)、[设计](../superpowers/specs/2026-12-05-shanghai-version-read-design.md)、[计划](../superpowers/plans/2026-12-05-shanghai-version-read.md)。

## 基线及边界

已读AGENTS、handoff入口、PR205独立交接及多电脑规范，status干净，branch-vv本机保存。GitHub实核PR205 merged9e2576f962aae71d415de68f634367f43725490b，源30e1a2da7e441690819ae25cc95aa845ea4eef9e；fetch最新origin/main相同，包含关系实核、工作树与main无内容差。从该main新建codex/shanghai-version-read，复用现有隔离worktree，不清其他任务。main合并CI47465066644首查in_progress，后续已实核该9e2576f对应completed/success，4/4作业及12个关键步骤均success（含订阅、迁移构建、CRM/modules和隔离备份镜像）；不借PR205源CI结果。

Node24.22.1，锁未变化依多电脑规范复用已安装依赖，未npm安装运行时。已读安装版Next route guide，无新增路由。用户已指定明确本批后内联，不重复索要已授权执行确认。

先补维护只读而不混批准/经营证据：角色仅当前admin/本team manager，price/cost独立页，SQL先过滤当前team及成本实际FK当前范围，原生身份/共享锁/READ ONLY及显式DTO。operators可用售价选项、批准/退役/资格/区间、UI/HTTP和P2b后续，产品开关关闭；不部署/真实业务服务/用户库/自动合并。

## 实现裁决及代价

1. 先维护读取、批准及运营可用选项后续：经营证据未齐，避免400行内混入多套门禁；代价是本批仍不能供运营直接选价或营业。
2. admin显式team/本team manager读取全部技术状态，绑定expectedActorID，不从创建人或其他身份授权；代价是其他角色没有维护入口，需后续专用投影。
3. cost实际FK迁队在SQL中隐藏并影响可维护总数，未核/暂停可读；无类型旧数值不猜身份，creator/reviewer只历史ID；代价是完整历史需要另设脱敏读取，隐藏数据保留不删。
4. 共享锁/READ COMMITTED/READ ONLY并严格检查分页元数据和规范行，异常503不拼全库或半页；代价是部署适配器必须容纳所请求limit（至多50），坏数据需独立修复。

## 验证与交付

任务1缺模块RED后新旧纯专项47/47；基线check1420/1420，任务1及任务2check1425/1425，lint0错误/440既有警告，类型/格式/1321源码文件行长通过。任务2先注册模式并实跑缺服务RED，再实现读取；真实PG专项退出0：101/51独立页与超尾页、管理员跨team及主管范围、多角色撤权、创建人不派生权限、暂停仍可维护与实际人员/供应商/能力外键SQL过滤、旧不完整稿、历史四状态及无populate、全表指纹零写；真实锁等待角色/active/team、供应商迁队与原生logout两序、双读并行及写入排队保持count/正文一致。依赖降限/错元数据/重复乱序/错team/错投影、真实SQL坏JSON整页503；只读负控的SQLSTATE在服务外断言25006，错误文案不带私有原因。首次类型检查发现查询kind返回被推宽，显式保持VersionKind类型后完整check通过；不改变运行协议。

完整npm run test:crm已退出0，含既有D4虚构副本真实成功/丢响应/并发、旧客户门户/员工授权浏览器及报价1/2兼容，240次隐藏集合HTTP501不变；随后完整npm run test:modules已退出0，包含旧能力/版本四动作原键与本批catalog-version-read独立随机库，SQLSTATE25006服务外断言也通过。24f8f34技术提交后task-done已在新随机库复跑catalog-version-read退出0；一次fresh复核及最终SHA CI仍须实际核销，不预记通过。复核前src/scripts对9e2576f总增删151行，无生成类型变化。本地subscriptions因.local/demo/state.json不存在未运行；本地Docker备份集成未运行，不混入本地通过；云端另按精确SHA实核。两项PR204旧轻微（拒绝正文独立价格/成本标记、合法退役下旧审核字段SQL单独负控）本批不混入、不宣称解决。

无schema/迁移/类型生成/依赖/业务env变化；数据库只用guarded runner新随机虚构库，生产/托管/普通产品入口保持关闭。公共handoff/progress历史保留，独立交接及PR链接供指定整合分支串行索引。

日志/截图/技能记录仅本机忽略归档，未上传；长期记录以Git文档、PR及精确SHA实核CI为准。

## 一次整批复核与单轮修正

一次fresh gpt-6.2-astra high只读9e2576f..3d8e3ab，0严重/2重要/1轻微；两重要按实际影响保留并逐一TDD。R1真实登录后全表指纹读取，员工副本/JSON身份应401的断言先Missing expected rejection RED，再仅本读取使用currentNativeActor薄包装强制WeakMap原生对象，既有命令currentActor契约不改。新夹具全部正向读取用原生对象；既有guardStaffChange修改role/active/team/additionalRoles会清空sessions，因此等锁后旧JWT断言精确401，恢复后重新登录；有效普通运营403、当前外队主管404仍分别验证。R2真实查询后删除页尾索引但保留length的503断言先RED，再校验真实数组并逐索引访问/校验，防止map跳空槽返回null。修正后最终npm run check1425/1425退出0，lint0错误/440继承警告，类型/格式/1321文件行长通过；完整npm run test:crm后顺序npm run test:modules均退出0，新原生身份与稠密页反例在新随机库再次通过。src/scripts最终总增删162行，无生成类型变化；无第二次复核。

本轮轻微延期：parseVersionRead多次读取访问器kind，普通JSON不触发，当前两kind维护权限相同且无HTTP入口；后续自有数据属性/一次取值另批处理，不混入本轮修正。

复核未判部分逐项裁决（接前述4项，按发生顺序）：5.HTTP/UI/经营选价/批准退役仍后置，因为本批没有该运行入口；代价是整个任务4和营业仍需后续门禁。6.不加入跨页冻结数据集，契约是每次请求count/正文一致的动态分页；代价是后续增删可能改变后页位置，调用方不能当固定导出。7.直接SQL并发绕过不纳入共享锁保证，已核正式写路径加锁，SQL仅可信夹具/故障注入；代价是未来新写路径必须遵守同锁或另提一致性方案。

## 最终收尾与核销位置

分支codex/shanghai-version-read，草稿[PR206](https://github.com/yaemart/huacompanion-ai/pull/206)，base9e2576f。最终fetch仍同main，无需整合；没有改公共handoff/progress，由独立交接与PR链接供后续指定整合者串行补索引，本分支只负责总计划任务4指针。整个任务4、任务5与P2b不提前完成，价格批准/退役、经营证据、资格/区间、运营安全选价及UI/受控HTTP仍后续。

此Git记录在最终推送及CI前形成；最终HEAD、与远端一致性、该SHA push/pull_request两套CI和订阅/隔离备份步骤必须以PR206的实际回执核销，不把3d8e3ab、任务1或基线绿色代替最终提交。开关继续关闭，不部署、不调用真实业务服务、不操作用户库、不自动合并；worktree及其他任务保留。

修正提交1a99fe1396055cb5daf88430a5c65c069f266b10后，仅本批SDD的32个文件已逐一SHA256核对并归档到本机忽略目录.local/shanghai-version-read/sdd-archive-1a99fe1，删除原本批SDD目录，保留兄弟任务及worktree；未上传本机日志。归档含全部7项裁决与3项轻微延期，最终CI回执在PR206独立核销。

## 最终CI发现的既有夹具竞态

旧源c1e2157的pull_request备份作业145515202477在capture-delayed gate失败；同源push该作业成功。容器内部细分断言日志未保留，不能断言云端唯一根因；源码发现capture-ready写入先于SIGTERM监听，受控preload在标记可见后冻结写入返回再发信号，旧夹具实际以SIGTERM退出RED，改为监听先注册后写就绪标记GREEN。只改既有测试夹具及新增纯反例，不改备份/CRM运行逻辑、开关或CI检查项，不以单纯重跑掩盖失败。

追加裁决8：修复已证实的就绪/信号竞态，因为“就绪”应包含可处理取消；代价是本批多两个测试文件及最终CI重跑，经营功能不扩。原32文件归档不覆盖，后续原始证据仅本机忽略目录ci-followup-notes.md等。

追加实际验证：纯反例1/1；专用原生PG15故障验收退出0，12情形及真实SIGINT清理全过；完整check1426/1426、lint0错误/440既有警告、类型/格式/1322文件行长通过。src/scripts仍162行且与c1e2157逐字无差，前述完整CRM后顺序modules及提交后读取0对应相同经营源码；最终新提交CI必须全套另核，不借旧源绿色。Docker本地镜像仍未运行，不能与原生PG15验收混记。
