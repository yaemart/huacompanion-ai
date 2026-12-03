# D3b2b2 客户严格确认界面与会话接线实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans，用户已明确按既定方案内联实施。

**Goal:** 将PR182恢复核心接入新轨门户，明确同意当前报价，重试仅原正文原键，409重新读取后重新同意。
**Architecture:** ScopedPortal持有一个确认控制器，报价条目共享互斥状态；父CustomerPortal按原生身份和会话代次清理／隔离。复用现有API和服务端权限，不新建授权体系。
**Tech Stack:** Node24.22.1、React19、Next16.4.5（已读use-client指南）、PG15 guarded runner。
**Spec:** docs/superpowers/specs/2026-11-29-crm-phase-d1-design.md第8–10节；2026-11-29-crm-phase-d1d.md TaskD3b；2026-12-02-crm-d3b-confirm-recovery.md后续映射。

## Global Constraints

- PR182实际merged c2fff48d25b89ef480bd124d90742194beed5a71，含0bec9a3；从最新origin/main创建codex/crm-d3b-confirm-ui，复用现有linked worktree。
- 业务src／runner增删目标350、硬上限400；测试／文档不计，不压缩守卫。基线check1164／lint0错误440继承警告。
- 原报价ID、客户ID、版本、正文、键和revision所有权继续复用PR182。unknown不能清除或变成新意图；仅已知conflict可显式放弃并重新读取。
- 仅新轨接确认恢复；旧轨显示／登录／历史与三字段契约回归保留，旧轨原键恢复需独立兼容阶段D3b2c。不能把旧轨降级为新轨，完整D3b未完成。
- 产品release literal false、客户全局不变，不部署／真实服务／用户库／自动合并；真实成功、丢响应及并发写入仍D4独立放行。
- 无依赖／env／schema迁移，保留并行Render／备份记录和默认关闭行为。新UI成功使用模拟transport，真实HTTP拒绝／零写不能冒充D4成功。

## Review Focus

- 确认按钮除外观禁用外，处理函数也检查权限、最新报价、合法金额、未过期、原版本及显式勾选；晚到页面不能继承旧勾选。
- 父页面刷新／失焦保留原键，退出／换号／身份拒绝清资料；旧会话的晚401／404／成功不能影响新会话或A→B→A。
- unknown锁住全部新确认，分页／切服务单不覆盖原意图；恢复正文须原生身份及原目标重新核验。
- 409仅fresh conflict可显式转重新读取；unknown后409仍只可原键重试，不能自动用新版或旧勾选提交。
- 恢复记录损坏／存储故障／异常报价闭门；原生HTTP及浏览器模拟成功严格区分，旧轨三字段和历史不被新轨恢复污染。

## Task 1: 严格确认UI、父会话隔离与恢复接线

**Files:** Create src/components/customer/QuoteConfirm.tsx（控制器与条目控件）；Modify ScopedPortal.tsx、CustomerPortal.tsx、quote-confirm-draft.ts、quote-confirm-recovery.ts；Tests customer-confirm-ui.test.ts、customer-confirm-recovery.test.ts、helpers/customer-confirm-ui-http.ts，注册crm-http；相关既有测试辅助只适配明确的新父接线。

**Interfaces:**

- quoteConfirmationRecovery增加reviewConflict():boolean，只在已验证／非busy／原槽一致且state=conflict时移除；unknown／pending／foreign／损坏拒绝，不生成键。
- retainQuoteCustomer(customerID:number|undefined,storage)只清理已验证格式、客户不匹配且完整原槽仍一致的记录；undefined为显式会话清理；损坏记录保守冻结。
- quoteConfirmable(customerID,caseView,quoteView)返回合法QuoteConfirmTarget或undefined，复用金额／时间校验，严格权限及latest ID，不生成随机键。
- useQuoteConfirmation(customerID,onExpired,reload)管理一个引擎、恢复面板及start；QuoteConfirm按本条目版本持有同意状态，卸载后不继承。引擎挂载后先check，SSR初始冻结。
- 父原生身份响应附加仅前端portalStamp，子失效回调核对epoch；401／403清有效缓存，404／网络失败留原键并撤正文，退出／验证／换号清理独立于组件卸载。

- [x] **Step1 RED:** 纯测试钉住权限／金额／版本／到期和强制转换ID拒绝；SSR冻结；conflict可显式放弃、unknown不可、槽替换不可；会话清理不删除新写入槽。Expected 新函数缺失或行为断言失败。
- [x] **Step2 GREEN:** 实现最小控制器和条目UI，父scope绑定；失败仍保原键，选择新版触发服务单／报价重新读取并取消旧勾选。Expected 针对性纯测及SSR实际退出0。
- [x] **Step3 HTTP与浏览器:** 随机虚构PG库、原生GET和实际拒绝／全表指纹；MOCK503／200严格回执／丢响应重载／409新同意／unknown409／换客户／404撤目标。桌面1440、390及原生键盘操作；所有确认POST默认拦为模拟503，禁止意外真实成功。
      Expected 重建node scripts/test-crm.mjs customer-access-http退出0，每个模拟分支明确标注且正文原键实际断言。
- [x] **Step4 完整交付:** check、完整test:crm／test:modules、源码400预算；中文小结／handoff／progress、提交推送、尽早草稿PR。一次fresh末尾复核，重要问题单轮RED→GREEN并全绿，轻微登记延期。Expected 各命令实际退出0。
- **Step5 提交后（执行回执见PR183）:** task-done针对已提交SHA重建HTTP，fetch确认远端，实核该SHA的push／pull_request全部CI（含备份镜像和订阅），保持草稿，不合并。Expected 精确SHA全部成功，不沿用旧CI。

原D3b2b2中的旧轨适配按400门槛拆至D3b2c：当前旧轨缺少版本公开字段且严格五字段服务明确拒绝legacy；完整恢复需要独立服务契约评审，不能用v1降级或客户端假版本绕过。

父会话采用portalStamp组成子树key，阻断同ID新会话复用旧hook；native200异常保留键，合法旧轨仍兼容无authenticated字段。
随机peer auth信号先撤正文，等原生身份后清理，避免仅请求验证码就丢unknown；本页logout/verify、明确匿名或换号清有效草稿。
补已有静默存储读回不符0POST测试；挂载请求使用AbortController，卸载先冻结unknown，再取消网络。

## 本地最终验收记录（2026-12-03）

一次fresh复核0严重／4重要／2轻微；四重要均单轮RED→GREEN，修正后check1215/1215、lint0／440、1195文件行宽及类型通过，完整CRM／modules均实际退出0，业务增删400行，无runner修改或豁免。原目标404保原键、冻结新确认并允许其他授权资源读取和退出；匿名200精确判定，异常保键；报价复用严格文本／日历／金额校验并核对总计／修订／阶段；清理失败会话隔离，当前身份拒绝不受存储故障吞掉。
两项轻微延期和全部裁量见一页小结。原始测试日志／截图仅本机忽略归档，未上传；本地subscriptions缺state未运行。提交后task-done及精确SHA两套CI回执写PR183，避免为回填CI再创建循环验证提交。
