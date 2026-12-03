# D4c 受控本地产品写入验收设计

## 已确认范围与事实

用户已明确允许：先形成具体门禁、恢复方案和标准，再内联修改代码执行六步验收；仅专用runner创建的本地随机虚构库，普通启动、托管测试站、生产不放行，不部署、不调用真实服务、不操作用户库。此文细化已确认范围，不扩大到营业或云端配置。
PR189实际merged f3a6796，包含12b721a；fetch后最新main a259d6538631c17294b575e8932ee0453db3144e另含PR190独立内容文档。本批从该main建codex/crm-d4c-local-acceptance，复用既有native worktree，不清其他任务。
D4a恢复与D4b旧结构升级已合并。当前授权／转换wrapper由customerAccessReleased固定false保护；实际报价确认服务与旧轨已有独立实现，保留既有契约，不把它们误称尚未实现。新账户验证分支尚无native初始化。Next本地验收使用production构建，因此NODE_ENV不单独决定环境。

## 方案与门禁

不选择全局true或单一环境变量；采用默认拒绝、多项运行条件加实际Payload连接身份复核。复用既有assertCrmTarget和恢复runner归属验证，产品gate改异步并接收实际Payload，所有产品授权／转换wrapper都await；不缓存放行结果，不信任请求body/header提供身份。门禁只读，任何异常false。

必需条件：APP_ENV=local、HUA_CRM_ACCEPTANCE=true、HUA_CRM_ISOLATED=true、HUA_DEMO_SCHEMA_PUSH=false、APP_URL精确回环3201；父runner随机runID、原始库名绑定和数据库comment；PG15/crm_owner/真实data_directory；实际Payload pool的connectionString等于已核实URL；.local类型／UID／realpath核验。URL仅127.0.0.1:55443和hua_crm_test_32hex，继承PG覆盖变量拒绝。恢复helper保持原归属语义；产品只复用其只读identity查询并使用实际pool，不调用会mkdir／新建连接的完整assertRestoreRunner，不接受target替代源。
普通启动缺上下文默认false，APP_ENV=trial/production即使携带开启标志仍false；伪造标记、错库、同轮其他目标、错误实际pool、失效DBcomment都不能写。测试站不配置这些内部变量、不部署；误填一个开启标志不足放行。进程环境/数据库管理员属于受信任本机操作者，门禁不声称抵抗已完全控制宿主的人。
验收runner环境从白名单构造，邮件、AI、intake关闭，无真实密钥；Next会自行加载.env*，故从Git跟踪的源码／配置文件构造独立私有应用目录，不复制.env／.local／媒体，隔离构建输出；仅链接锁定node_modules和既有虚构PG集群路径。本地Next只监听127.0.0.1。独立测试preload拒绝非回环socket，可对指定真实HTTP成功响应做丢失注入，不能伪造成功正文。无NEXT_PUBLIC开关。持续检查同一Payload实际pool身份，不能只验证另一条临时PG连接。

## 新账户与兼容

只读身份查询最终拆至scripts/lib/customer-access-identity.mjs，恢复helper与产品共用；产品不再导入完整恢复及备份执行依赖。目录元数据以相对运行路径读取、与内联绝对路径比较，UID和真实路径核验保留。安装版Next NFT测试及真实构建确保.local私有目录不是构建资源；没有增加内存、超时或新环境开关。

initializeNativeAccess(p,customerID,req)仅由verifyCustomer的确实新建账户分支在同一事务调用；已有账户不补写，不按同邮箱认领旧业务。复用现有锁序281→283→272、私表写token；native revision1，coverage/reviewCases空，baselineDigest固定SHA256规范对象{"sources":[]}。初始化或后续会话写失败，账户、挑战消费、marker和session整体回滚。
verify在开始时捕获native意图，若初始化前许可失效则503回滚，不能静默提交legacy；普通未接纳验收请求保持原legacy。gate可接内部TxReq，在事务内使用其实际连接执行同一只读身份查询，避免占满池后再次checkout阻塞；无事务才查实际pool。该接口不从请求JSON接受。
仅受控验收允许在邮件未配置时verify预先创建的虚构challenge；不放宽customerAvailable、GET或requestVerification，不增加验证码查询接口，不发送邮件，不绕过验证码hash／到期／次数／消费检查。customer-settings只在随机库显式打开；正常环境原邮件门禁保留。该证据证明真实verify HTTP与事务，不宣称邮件投递或真实收件成功。
旧客户、新旧报价契约、原键恢复、来源授权、字段／附件隔离保留；不创建第二套权限、报价或事务模型。

## 验收与恢复

1. 实际guard负例：缺标志、非local、错URL/归属/实际pool/被撤DBcomment均拒绝；产品授权与转换返回503，业务表与回执无新增。普通关闭路径完整CRM回归。
2. 管理员原生登录，HTTP预检→显式apply，保存原正文原键；真实200完成后在响应写回前断开连接；重启Next进程，同正文原键取replayed回执，旧ID／历史保持，不新增source/receipt。
3. 新账户实际verify HTTP：空native、无业务；旧账户verify仍legacy。真实SQL触发器注入marker或session写失败，整事务回滚，恢复后原挑战可用。
4. 产品HTTP授予view和confirm、同原键回放、确认真实报价；至少grant/apply/confirm各一次已提交响应丢失，原键恢复不重复写。换身份或原正文变更不允许借回执越权。
5. 企业两联系人不同能力、跨客户／团队、通知字段白名单；最后view撤销与HTTP确认真实PG锁等待，验证撤销胜及确认胜两种顺序；报价换版409、会话退出401／换号拒绝，独立来源与旧轨兼容复用原测试并补真实产品成功路径。
6. check、完整CRM及modules串行、提交后专项、一次fresh整分支复核、最终SHA两套CI及订阅步骤实核，中文小结／独立交接／草稿PR。CI使用同一受控runner创建的虚构回环PG，不访问托管库。

停止：身份不能证明、非预期写、范围／历史／幂等不一致立即失败，保持普通环境关闭。未提交失败事务回滚；已提交丢响应保留原键核实，不以关开关撤销提交。停止测试进程、移除验收上下文后重新启动须503；不delete旧源／未知库、不clean覆盖。仅父runner finally删除本轮自己创建的随机库，文件证据本机忽略留存。物理服务器重启、生产历史备份、真实邮件／支付、受限站部署及经营放行另行验收。

## 交付与限制

复核后细化：三个产品wrapper在事务前快速拒绝，并在所有锁取得后用该事务复核；native在272取得后复核。免邮件verify例外在事务锁后同时复查许可和客户开关，含旧账户。私有项目只复制Git跟踪（本任务新文件先显式暂存），不复制未跟踪public/src。客户端与服务均回环限定，HTTP不跟重定向。父runner只清同进程创建且目录身份一致的本轮项目，先留Next日志与清理回执；历史副本不自动清理。信号终止状态正确识别，关闭幂等；不承诺物理断电恢复。

不改schema/迁移/依赖/部署环境；新增内部runner验收标志，不用于真实部署。产品gate与native helper、runner等src/scripts目标220增删行、硬限400，测试与文档不计；若触及上限先重审结构，不能压缩或豁免。独立handoff与PR记录，公共索引未指定整合者不争写。
