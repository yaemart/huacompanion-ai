# P2b B03一页中文小结

2026-12-09（北京时间）。PR217已合并main b955aba，run1111五作业成功后，从最新origin/main建立`codex/shanghai-p2b-storage`，本分支串行整合公共索引。

完整B03已实现：格式3公开合同可空元数据、实际序列ID先于指纹的适配器写入、隐藏目录引用、精确行／团队／执行主体绑定、六个RESTRICT外键，以及存储不可变／删除／TRUNCATE／非空回退保护。普通LocalAPI的读取／计数／选择和新写关闭；受信测试必须当前事务、内部Symbol、专用目的及真实随机库身份。实际完整源码376行，未超400硬限，故公开与引用同批交付。

Node24本地check1478/1478退出0；隔离PG15专项和quote-snapshot aggregate退出0，先后有缺公开列／引用表的真实RED，随后GREEN。主机端口属于另一worktree，改用独立容器验证且不触碰对方；完整旧modules及生产build已退出0（逆序迁移fixture修正后全套重跑）；整批复核及最终SHA六作业CI按本批实际回执核实，详见[独立交接](handoffs/shanghai-p2b-storage.md)。

独立复核的去重读取、调用者事务绑定、分数格式及引用负例掩盖四项Important已先RED再一次修正，aggregate、全套check、完整modules及生产build重新执行通过；三个新增Minor（CI命名／预算、独立acceptance开关、列表补查）延期，最终SHA CI按PR回执核实。

这是隐藏存储基础；私有成本／证明／回执和完整原子业务链尚未交付，未部署、不开生产，S01/S02等延期不自动销项。新增runID仅runner生成。用户合并本批并核main CI后，进入B04。
