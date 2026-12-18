# 离线备份落盘与隔离恢复 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** 仅用虚构备份，交付受控本机落盘和自有 PG15 隔离恢复工具。

**Architecture:** 复用 verifyBackupRead，通过本机目录 store 验证并封存同批载荷。恢复器重新验真、安全解压后建立独占 Unix socket PG 集群，恢复并验证 inventory，停止实例后生成报告。

**Tech Stack:** Node 24.22.1、内置 fs/zlib/crypto、既有 pg、PostgreSQL 15。

**Spec:** [已批准方向的本批设计](../specs/2026-12-18-offline-backup-restore-design.md)

## Global Constraints

- 不访问 Render/R2/线上数据库；不读实际备份，不加载 dotenv，不增加依赖。
- synthetic-v1 限定；只操作自建目录、进程与数据库；失败保留证据，无覆盖/强制清理。
- 64 MiB 对象；解压 1 GiB/10,000 文件/单文件 64 MiB；私有目录 0700、文件 0600。
- 独立交接，不改共享索引；提交前 npm run check、相关集成；用户决定合并。

## Review Focus

- 本机路径中间链接、硬链接或权限不符必须在读写前拒绝（任务1）。
- 首尾元数据变化或写盘/关闭中断不能出现完整包（任务1）。
- tar 扩展和校验和/截断不能逃过平铺白名单（任务2）。
- PG 目标、PID 文件或目录身份变化不能误停共享服务（任务3）。
- 行数相同内容不同、媒体/序列遗漏不能报告恢复通过（任务3）。

### Task 1: 受控落盘

**Files:** scripts/lib/offline-backup-{files,fs-actor,package}.mjs、scripts/backup-materialize.mjs、tests/trial-backup-offline.test.ts及边界回归。

**Interfaces:** materialize({approval,input,parent,signal}) → {directory,receipt}；readPackage(directory,signal) → 已复算的载荷及收据。

- [x] 先写固定虚构包成功/批次绑定、损坏摘要、链接、权限、重复审批与 incomplete 拒绝测试，运行并观察缺失入口 RED。
- [x] 实现严格审批、私有文件/目录、本机 store、同批验证及无覆盖完整标记。
- [x] 运行专项 GREEN；记录证据，建立早期草稿 PR。

### Task 2: 安全媒体还原

**Files:** scripts/lib/offline-backup-media.mjs、tests/trial-backup-offline-media.test.ts。

**Interfaces:** unpackMedia(bytes,parent,inventory,signal) → 新建媒体目录。

- [x] 先写真实 gzip/tar 正常包与越界、链接、重复、PAX、校验和、截断、超额测试并 RED。
- [x] 实现有界 gunzip/tar 解析，先验证再落盘并核对 inventory。
- [x] 专项 GREEN；新测试按真实成员字节生成，不依赖实现返回常量。

### Task 3: 自有 PG 恢复及整体验收

**Files:** scripts/lib/offline-backup-{process,postgres,restore}.mjs、scripts/backup-restore.mjs、tests/integration/offline-backup.mjs、使用说明、交接和小结。

**Interfaces:** restoreOffline({bundle,parent,bin,signal}) → 成功报告；不接受外部连接目标。自有 PG helper 提供 client/run/stop。

- [x] 先写原生集成：虚构源 dump→封存→另一新集群恢复；要求内容/媒体/序列证据及无 TCP 监听。先跑 RED。
- [x] 实现受控子进程、SCRAM/socket-only PG15、自有实例身份检查和停止、包验真/媒体还原/inventory 比对及结构观察。
- [x] 增加同数量改行/归属变化/取消失败场景，验证非零且无成功报告。
- [x] 使用 Node24 运行 npm run check、备份专项、原生新集成、既有备份故障回归；CI 接入虚构演练。
- [x] 更新独立交接/一页小结；一次整体复核、单轮修正与复验，fetch main 后评估组合。
- [ ] 最终推送及精确 SHA CI 回执在 PR 实核，不以本清单提交时状态代替最终结果。
