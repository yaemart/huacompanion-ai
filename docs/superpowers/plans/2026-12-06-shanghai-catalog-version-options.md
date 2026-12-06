# 上海运营可用价格版本查询实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 为服务端内部调用方提供按具体服务时段筛选唯一可用售价并实时验证当前承接能力的只读契约。

**Architecture:** 纯模块负责严格解析请求、有效价版本匹配和白名单投影；服务端查询在只读事务及共享锁中重读员工、价格、能力与主体，复用`capabilityUsable`判断。没有选项返回空，异常和重复匹配失败关闭。

**Tech Stack:** Node 24.22.1、TypeScript、Payload 3、PostgreSQL 15、Node内置test；不新增依赖。

**Spec:** [设计](../specs/2026-12-06-shanghai-catalog-version-options-design.md)

## Global Constraints

- 从已核实最新`origin/main`创建`codex/shanghai-version-selection`；PR用户决定是否合并。
- 锁序`726271 → 726281 → 726272`；全部业务读取严格限于显式team。
- 不部署、不打开产品开关、不接真实供应商/邮件/支付、不操作用户库；无迁移、依赖或环境变量变化。
- Prettier目标100字符、源码最长200字符；新增业务源码与脚本控制在400行以内。

## Review Focus

1. 资格在批准后暂停、到期或主体撤权：每次查询实时重核。
2. 服务时段部分越过价格或能力边界：整段不可选。
3. 跨team信息泄漏或重复生效版本：严格隔离，多重匹配失败关闭。
4. 运营投影泄漏成本、依据或人事信息：字段白名单和JSON负控。
5. 畸形/损坏资格或查询错误被当成可用：不返回价格。

## Task 1: 纯输入、匹配与投影模块

**Files:** Create `src/lib/catalog-version-options.ts`; Test `tests/catalog-version-options.test.ts`.

**Interfaces:**

- `parseCatalogVersionOptions(input: unknown): CatalogVersionOptionsQuery` 严格接受
  `expectedActorID,teamID,productKey,actionCode,currency,unit,city,language,startsAt,endsAt`；
  拒绝额外键、错误映射、非上海地区、无偏移/非法UTC时间和空窗口，不读取当前时钟。
- `priceVersionCoversWindow(version, query, now): boolean` 只接受规范化`effective`且完整的价格版本，要求
  服务开始不早于可信`now`、team/key/currency/unit一致、`validFrom ≤ startsAt`且`endsAt < validUntil`。
- `projectCatalogPriceOption(row): PriceOption` 逐字段构造仅含`id,version,productKey,actionCode,
currency,unit,priceMode,baseMinor,taxNote,priceConditions,scopeSnapshot,validFrom,validUntil`的投影；
  成本、team、owner、资格依据、审核理由和关系字段均拒绝或省略。

- [x] 先写RED：输入精确白名单、日期和身份边界、货币/单位/动作不符、半开时窗覆盖、未来/退役价不可选、投影成本/审计负控与重复匹配失败。
- [x] 运行`fnm exec --using=24.22.1 node --experimental-strip-types --test tests/catalog-version-options.test.ts`确认缺少模块导出时目标断言失败；最终纯测试8/8通过。
- [x] 实现最小纯函数；运行专项单测及相邻catalog版本测试。

## Task 2: 只读资格查询服务与随机库集成

**Files:** Create `src/server/catalog/pricing-options.ts`, `tests/helpers/catalog-version-options-fixture.ts`,
`tests/integration/catalog-version-options.ts`; Modify `scripts/test-crm.mjs`注册模式、测试调用和modules顺序。

**Interface:**

- `catalogVersionOptions(p: Payload,user: CrmActor,input: unknown): Promise<{price: PriceOption | null}>`。
- 事务先设READ ONLY，再依锁序取共享锁；`currentNativeActor`重读业务身份。管理员须显式team，非管理员team只能是当前team。
- 查询仅筛team内同产品动作/币种/单位的effective价；价格日期必须完整覆盖服务时段。能力投影需匹配产品、动作、城市、语言及服务时段；重读owner、reviewer、staff/provider当前状态，按`capabilityUsable`验证主/替补。资格原因不返回。
- 多个匹配售价、损坏记录或查询失败均返回通用错误；任一无可用能力则返回`{price:null}`。
- 测试随机虚构库需覆盖唯一可用价、空档/未来/退役/过期价、资格/替补/主体状态、跨团队/管理员范围、重叠失败关闭、成本/依据/人事字段负控和数据库指纹零写入。

- [x] 集成测试与runner已注册，fixture只写CRM runner创建的随机虚构库。
- [x] 实现只读事务服务和当前主体/审核人/能力读取；业务源码及runner改动合计398行，低于400行上限。
- [ ] 专项`node scripts/test-crm.mjs catalog-version-options`因本机缺`.local/crm/pg-password`在创建随机库前停止；待独立CRM runner环境可用后运行，再运行`npm run test:modules`。
- [x] 备份资格复核修正后`fnm exec --using=24.22.1 npm run check`退出0：lint 0错误/440条既有警告、格式和1335源码文件行宽通过、类型通过、1434/1434单测通过。随机库只读指纹集成仍待运行。

## Task 3: 交接与PR

**Files:** Create `docs/handoffs/shanghai-catalog-version-options.md`、`docs/shanghai-catalog-version-options-summary.md`；
按串行共享文件顺序在此任务分支补`docs/progress.md`短索引。

- [ ] 核对diff、源码行数、迁移/环境变量/API/UI/部署均无改动；记录Node、集成目标与真实检查结果。
- [ ] 从最终main重新fetch并检查兼容，提交、推送、创建面向main草稿PR；实核精确SHA的push及pull_request CI。
- [ ] 记录未完成的P2b报价接线、业务事实、实际实体验收和Render部署边界；不自动合并或部署。
