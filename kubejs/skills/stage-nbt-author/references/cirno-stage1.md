# Cirno Stage 1：已落地案例与复查入口

这是案例，不是新关卡必须照抄的命名、波数、半径或实体配置。

## 实际文件

以下路径都相对整合包根（本目录向上四级）：

- 入口：kubejs/server_scripts/battle/danmaku_battle/stage_key_items.js。
- 脚本：kubejs/server_scripts/battle/danmaku_battle/cirno_stage1_loquat.js。
- 活动 NBT：kubejs/data/touhou/structures/level1.nbt。
- 原始 NBT：backups/cirno_stage1/level1.original.nbt。
- 模板：dynamicstage/templates/cirno.json 和 kubejs/data/dynamicstage/dynamicstage/stages/cirno.json。
- [完整迁移、哈希及部署记录](../../../../docs/review/2026-10-15-cirno-stage1-loquat-migration.md)。
- [行为回归入口](../../../../tests/cirno-stage1/run.ps1) 与 [NBT 审计](../../../../tests/cirno-stage1/audit_nbt.py)。

从整合包根运行 PowerShell：

    & ./tests/cirno-stage1/run.ps1
    python ./tests/cirno-stage1/audit_nbt.py
    python ./tests/cirno-stage1/audit_nbt.py --commands

使用可用 Python 3 解释器；NBT 审计无第三方依赖。Rhino runner 从实际 mods/ 和启动版本 JSON 定位运行依赖；若本地 JDK 路径变化，先调整 runner。不要把离线 host doubles 结果称为 Forge 世界测试。

本关 34816 条 block records 中，21 个旧逻辑位置改成显式 air；其余 34795 个坐标完整状态与数据相同。当前四组分别在玩家到达结构本地 Z=13.5/17.5/35.5/49.5（含等号）时独立触发，各三只敌人；第 4 组 Boss 成功生成后 8 游戏 tick 开场。原球形半径 8/8/8/3 仅保留为迁移历史；平面改动已获用户明确授权。四波配置位于脚本开头；更改几何或刷怪配置时同步对应测试。

语义修正包括：moon:moon 改为实际 Dynamic Stage 维度；全维度 Cirno 选择器收束到本区域；附近玩家离开时等待当前有效玩家；原 say 引号不作为台词内容。不得描述成原命令字节级完全等价。

## 当前平面、仇恨与奖励契约

.7 新增通关 tellraw：返回物品成功发放后（含满背包掉落），只向该领奖玩家发送绿色“你已击破关卡，使用物品返回主世界”。失败时等补发成功再提示，依每玩家领取状态去重；不是全服广播，也不为已领取的旧奖励追发提示。26 组安装版 Rhino 回归通过。.6 已在 23:12:33 记录击破与 return item granted；.7 提示仍需实机验证。以下 .6 发奖规则继续有效。

当前 runtime=2026-10-15.6。平面只比较 Z，X/Y 用实例 boundary 排除其他实例：结构 offset [-16,0,-32]、boundary 32×17×72 对应结构本地 min [0,0,-4]、max [32,17,68]，最小边界包含、最大边界排除。NBT 的四个 AABB 仍提供区域元数据和原点，本次无需改 NBT。仅支持平移，runner 同时核对两份模板几何。跨过多个平面可补触发多波，传送/重载后已越过的未触发波次同样补触发，不额外要求清上一波。

TriggerPlayer 保存首次触发 UUID，属于来源记录。AD 妖精生成当 tick 设置原生目标，逐 tick 在同实例存活、非创造、非旁观玩家中按每只妖精的三维距离选最近者；单人即触发者。同步 NeutralMob 怒气 UUID/计时，目标未变不反复重设。无候选时清除目标和怒气，没有旧 30 格上限。创造玩家可触发但不会被妖精锁定。YH Cirno 不走 AD 怒气逻辑，保留其原有 8 tick 开场与 session 机制。

主要目标仅匹配本实例第 4 波 youkaishomecoming:cirno，同时核验敌人、Boss、区域 UUID 及 _spawn_2 标签、Triggered 和 Spawned2。普通击杀走 EntityEvents.death；弹幕击破以本实体公开 isBeaten() 确认，因为 YH 败北通常不产生原版死亡。脚本 priority:10，tick 处理早于默认优先级 stage_key_items.js 对 beaten 实体的 discard，避免漏掉确认窗口。没有目标实体不算胜利，不读取全局 cchat_live_boss_defeated。主目标确认后取消未完成开场。

确认时给同实例内存活、非旁观玩家各 1 个 kubejs:touhou_return_to_overworld，创造玩家也能领取；快照写 ReturnEligible_<UUID>，成功后写 ReturnRewarded_<UUID>，MainTargetDefeated 保留通关证据。多人各领一次，重载不重复；未成功的 give 每 20 tick 重试，领取者暂时离开后返回仍可补发，胜利后新加入者不补领。/give 背包满时在该玩家脚边掉落。存档和物品不构成跨文件崩溃事务，不承诺崩溃原子性。新区域 UUID 自然重置一局奖励；旧版本已消失的 Boss 不追溯推断为通关。

离线验证：当前 25 组安装版 Rhino + Java doubles 回归通过，包括平面边界、逐只最近目标、普通死亡与 YH 败北、多人各一份、重载、防串线、消失/生成失败不误奖、发放失败限频与重新入场，另加裸 UUID 的 give 失败负对照、满背包仅掉落一份，以及旧区域未发奖励重载补发。NBT 审计通过且活动 SHA 未改变。

.5 于 23:05:13 加载；23:05:47 和 23:06:40 都确认 main target defeated，随后 return item failed。击破识别已实机运行，失败是裸 UUID 直接作为 give 玩家参数被 EntityArgument.players 拒绝，不是满背包。已核对活动 Minecraft 1.20.1 的 EntityArgument、EntitySelectorParser 与 GiveCommand 字节码；.6 改成 execute in dynamicstage:stg_stage as UUID run give @s ITEM 1。该命令满背包走原版掉落分支，并返回成功，领取标志只写一次。旧 Java fixture 错误接受裸 UUID，现已纠正并加负对照；离线替身不是完整指令执行器。

只需 /reload 加载 .6；只要仍在原实例，MainTargetDefeated 与 ReturnEligible 已保存、ReturnRewarded 未写入的玩家会按原 20 tick 重试补发，无需再打 Boss。全员退出后实例若已重建，旧区域及其待领奖状态也随清理消失，不能声称能跨实例补领。满背包请在玩家身边查看掉落并腾出可容纳物品的位置；.6 的实际掉落仍需实机确认。

实机证据分版本记录：.4 于 22:50:44 加载，22:51:12/12/15/16 四波生成完成，22:51:16 开场完成；latest.log 同刻有台词，22:51:27 有 Cirno STG Victory。此证据支持 .4 的运行链路，不能证明多人目标策略或 .6 奖励已经实机验收。.5 已确认击破并保存领取资格，可用 .6 的 return item granted 验补发；更早未保存击破证据的已消失 Boss 不自动补奖。

## Dynamic Stage 本次源码差异与耦合审计

基准：D:/IdeaProjects/Dynamic Stage；隔离构建：D:/IdeaProjects/Dynamic-Stage-cirno-runtime。原 HEAD 为 dcd718a。本次只改 StageArenaSnapshot.java 的 overlay(..., boolean)；其余已有未提交修改不属于本任务。

原来：

    discardNonPlayers(level, regionBounds(level, origin), boundaryChunks(origin, boundary));

现在：

    AABB region = regionBounds(level, origin);
    LoquatArenaCompat.clearAreas(level, region);
    discardNonPlayers(level, region, boundaryChunks(origin, boundary));

原因：官方 Loquat 2.1.5 放置时清理 AABB 的平移可能重复应用 pos，旧区域残留后同 bounds 的区域再次加入会失败。overlay 原先缺少清理；restore/replace/release 在本次修改前已经调用该适配桥。

D:/IdeaProjects/AGENTS.md 禁止新增隐式硬编码耦合，并允许已有公开契约。该修复符合这个边界：复用既有区域清理集成，未新增 Loquat 类名/反射方法名，未检测 Cirno ID、KJS 变量、NBT 业务字段或实体标签，也未接管 AI/物理。**并非完全没有模组依赖**：LoquatArenaCompat 中原有 snownee.loquat.core.AreaManager 类名绑定仍存在；本次没有重构或扩展这座桥。

这是所有使用 overlay 的实例重建路径上的通用变更，不仅影响 Cirno。按整个槽位清理区域是其实际影响，需随实例生命周期验证；不能把它描述为仅清理四个触发区域。若后续要替换这座既有桥，应单独设计双方显式契约，不能借写 skill 顺手扩展或翻修。

## 已部署归档的特殊处理

最终活动文件 mods/dstage-forge-1.6.5.jar，内部版本 1.6.5-cirno.2；SHA-256 为 01658700e8e5fd891b540475fc31861a4a2b37b938cfb6b4d1be36f6c7927f31。编辑前始终重新校验当前文件，不能把本值当作未来永久状态。

发现原活动 JAR 含干净 HEAD 构建没有的定制后，保留原 JAR 为底，仅替换已编译 StageArenaSnapshot.class 和 mods.toml 版本。javap 方法对比确认只有 overlay 的 boolean 重载实现变化；其他 294 个归档条目与原定制版字节一致。

包根 tools/build-cirno-overlay-patch.py 记录这次特定补丁装配，绑定了输入哈希和绝对构建路径；它不是通用关卡编辑器，也不是默认模组发布流程。后续版本应在正确源码/资源状态下做正常可复现构建，不能继续叠加未知 JAR。

## 实机接通记录（2026-10-15）

用户确认“接通了”。对应 logs/kubejs/server.log 的本次记录：

| 时间（Asia/Hong_Kong） | 证据 |
| --- | --- |
| 22:39:16 | runtime=2026-10-15.3 loaded (Vec3 methods; getTime clock) |
| 22:39:18 / 22:39:27 / 22:39:29 / 22:39:31 | wave=1 / 2 / 3 / 4 spawn complete，各有独立区域 UUID |
| 22:39:32 | wave=4 opening complete |

读取到的本段日志从加载标记到 22:39:32，没有新的关卡脚本异常。用户反馈与阶段日志共同确认这次关卡运行链路接通；opening complete 自身只代表流程结束，不能单独证明 Boss 伤害、台词和时序细节。多人并发不重复、所有成员离开后重建、崩溃恢复尚无本次专项实机记录，不写成全部验收通过。日志会轮转，以上是当次证据，后续排障读取新日志。

运行基线：Loquat 2.1.5、KubeJS 2001.6.5-build.26、Rhino 2001.2.3-build.10、Dynamic Stage 1.6.5-cirno.2，脚本 runtime 2026-10-15.3。两处实际故障及已验证写法：Vec3 用 x()/y()/z() 避开字段重映射冲突；世界累计游戏时钟用 level.getTime()，而不是被 KubeJS 重命名的 getGameTime。具体绑定、逐段排障和恢复条件见 [运行约束](loquat-kubejs.md)。

离线证据另记：Rhino 10 组行为回归、完整 NBT 审计与归档差异验证通过；runner 核对活动 KubeJS 时钟注解，Java doubles 覆盖两类重映射及已触发未生成的四波恢复。Dynamic Stage 构建报告为 152 tests、0 failures、0 errors、1 skipped。这些与本次实机反馈分开报告，不扩大为未执行场景的验收。
