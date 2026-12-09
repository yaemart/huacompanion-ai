# P2b B04b 审核证明／回执存储与绑定交接

## 门禁与范围

2026-12-09（北京时间），用户确认PR219合并。实核main `3f3eee0687f8715189a827a5ae0a57f506ef5785`包含源`788a709`且文件树相同；[main CI run1123](https://github.com/yaemart/huacompanion-ai/actions/runs/48308907826)总流程completed/success、6/6（含完整CRM后fresh modules）后，才从最新origin/main创建`codex/shanghai-p2b-evidence-storage`。工作区原本干净，按既有偏好在根工作区顺序分支实施，未改另一worktree或本机main。

本批消费B04a完整quote/link/cost，补隐藏审核证明和新域回执、原始事件／主体／case／quote／原结果绑定与不可变性。本分支串行更新公共短索引。B05原生身份、完整锁序、目的开关、HMAC服务和COMMIT未知读回；B08/B09审核／发送状态机及实际签名仍为后续批次，存储hex不等于有效授权或批准。本批无新业务命令、HTTP/UI放行、真实外发或部署。

## 数据与契约

- `service-quote-v3-review-proofs`：quote＋reviewEvent唯一，物理FK均RESTRICT；私有record保存decision、selfReview、原始reason、公开指纹、私有意图／成本摘要、required／confirmed及signature。SQL从真实冻结引用／成本计算摘要和必需集合，核对应review事件、审核人、服务单／团队、公开合同和决定。普通起草人自审拒绝，管理员须实际同一账号、显式selfReview及原因；附加manager/admin角色沿用现有权限含义，未创造自然人身份映射。
- `service-quote-v3-receipts`：staff或customer恰一个，与operationKey分别唯一，固定protocolDomain=quote-v3；保存principalKind/ID、action、inputDigest、epoch、resultDigest和不可变原结果，物理关联case／quote／event／主体。事件dedupe固定`quote-v3:<kind>:<id>:<UUID>`，原结果绑定同case／quote／revision／event；customer confirm另绑定公开fingerprint，外部响应仍由B11投影为case/quote，duplicate只由回放返回，不保存进原结果。stage的quote/revision同时null。
- 私有意图沿用B02b域；新增成本摘要为SHA256 `JSON.stringify(["quote-cost-snapshots-v3", orderedPairs])`，pairs按公开行序为`[lineId, normalizedCost]`。SQL固定键序紧凑编码，数值规范化、缺项按ASCII顺序，与JS纯契约核对；不把jsonb::text直接当JS原字节。HMAC input/result/epoch三独立域按计划留B05，review域quote-review-v3留B08；本批只存类型正确、绑定稳定的签名材料。
- 关联review事件只含协议、quote／revision、公开指纹和安全code，原始manager reason仅在隐藏证明。关联事件一旦被证明／回执引用即不可UPDATE或DELETE；新事件可继续追加。记录主键、主体、operationKey、目标、签名材料及原结果不可改，DELETE／TRUNCATE拒绝，非空down拒绝。普通LocalAPI、REST、GraphQL、关系、历史及选择字段不开放；受信写仍必须原req、外部事务、内部Symbol及真实runner归属。
- 迁移`20261209_140000_quote_v3_evidence`先扫描：前版完整未审draft可保留升级；已有approved/rejected或sent/accepted格式3但缺证明，或缺引用／成本，明确23514拒绝，保留原数据等待前向修复，不编证明／回执、不自动撤销审核。格式3可变状态机留B08/B09，不能只信reviewStatus。B04a跨行提交完整性保持。

## 实际测试与裁量

Node24.22.1基线1478/1478；首个真实RED是在全部旧迁移成功后缺review-proofs表。先写完整绑定／私有边界负控，后实现迁移与存储。首轮正例暴露JSON路径与@>同优先级的布尔取路径错误，修正运算分组；负控明确排除语法／操作符错误冒充业务拒绝。没有把准备或SQL语法错误算功能RED。

已实际通过：证明／回执专项、完整初版aggregate，check1478/1478（0失败／跳过、lint0错误／既有440警告）。最新专项覆盖完整成本双行同req保存、普通起草人自审拒绝、管理员例外、附加主管角色、不同review事件追加、精确私有／成本摘要和四集合；API与原生SQL回执主体／目标／结果负控；staff/customer相同UUID键域隔离、客户fingerprint、stage空quote；通用入口及不可变关联事件／删除／TRUNCATE／非空down，拒绝前后全表指纹相同。最终aggregate／旧modules／build、独立复核和精确SHA双CI仍在继续，以交付前实际终态及PR回执补记。

升级测试使用已提交的虚构B04a完整draft，up保持原列指纹；随后在前版schema提交无证据approved，迁移拒绝后明确核仍是approved、全表指纹不变、未创建新表。只有断言完成后，测试夹具才显式恢复自己的虚构状态继续其他用例；实际迁移没有修复／清除用户数据。前版B03/B04a专项先在空库down本批迁移，专门表征前版；当前完整schema由独立evidence模式测试。旧目录／能力迁移夹具按evidence→cost→public→父表逆序down、正序up，无CASCADE。

Ruling：沿计划同一台账手工提取B04任务单（通用TaskN解析不适配B04标题），不重复B01–B04a；代价是依赖专属台账与独立交接追踪子批。隐私投影、原生授权和完整命令原子链未实现前，不能把本批存储当可用报价服务；B05/B08须复用上述域和规范，校验真实身份／权限／原签名，不相信“有记录即可用”。B04a发现的适配器吞COMMIT错误继续保留，夹具在提交前检查延迟约束，原生COMMIT证据由B04a专项保留，完整事务服务仍须独立读回。

## 环境与接续

无新增依赖或生产环境键。Payload类型用工具生成；手工迁移库迁移前及每次local:init/dev必须`HUA_DEMO_SCHEMA_PUSH=false`并重启CMS，默认自动schema push不支持这些受控SQL对象。未改本机.env、凭据或另一worktree占用的55443数据库；自有PG15／Node24容器共享隔离网络、无宿主端口，复用已核精确锁的依赖镜像，不复制.env/.git/.local，所有写只在runner自建随机库。原始日志在本机忽略目录`.local/b04b-runs/20261209`，未上传原始报告，不提交截图／日志。

完成当前复核、推送及精确CI后由用户决定合并；合并后再核main CI，通过后才进入B05。S01/S02、真实人员／手机／经营值、目标环境及分支保护管理核验仍延期，其他既有Minor不据本批自动核销。
