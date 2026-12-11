# Cirno Stage 1：NBT → Loquat 区域 + KubeJS 编排

当前脚本 runtime=2026-11-29.1。第一波沿用 Z 平面触发，后续按清波推进。29 组安装版 Rhino 行为回归、Node 语法检查与 NBT 审计通过，清波流程待实机验证。

.7 新增 tellraw：给物品命令成功后，向该领奖玩家发送绿色“你已击破关卡，使用物品返回主世界”。满背包掉落同样触发，失败只在补发成功后提示；已领取玩家不因重载或重复事件重复收到。新增回归验证文案、目标玩家、失败延迟与去重。.6 于 23:12:02 加载，23:12:33 已有 main target defeated / return item granted；这确认发奖命令成功，不代表背包拾取或新 .7 提示已实机验收。

.5 实机排障：2026-10-15 23:05:13 加载后，23:05:47、23:06:40 都记录 main target defeated，随后 return item failed。击破已识别、领取资格已持久化；失败不是背包满，而是直接 give UUID 被玩家参数解析器拒绝。活动 Minecraft 1.20.1 字节码证实该规则以及 GiveCommand 的背包满掉落分支。.6 改为 execute in dynamicstage:stg_stage as UUID run give @s kubejs:touhou_return_to_overworld 1，满背包在玩家身边掉落，成功后才标记已领取。旧测试替身错误接受裸 UUID，已修正并加三组回归：旧命令失败负对照、满背包掉落且不重复、旧区域失败奖励重载补发。/reload 后若仍在原区域，会继续补发，不需再击破；若已全员离开并重建则旧区域状态被清理，不支持跨实例补领。.6 满背包实际掉落仍待实机。

## 清波触发与击破返回奖励（当前）

- 第一波在结构本地 Z ≥ 13.5 触发。第 2–4 波等此前波次生成完毕且敌人清零后依次生成，要求本实例仍有存活、非旁观玩家。四个 Loquat AABB 通过共同的结构原点归组，实例局部范围 min [0,0,-4]、max [32,17,68]，最小包含、最大排除。范围来自 32×17×72 boundary 与结构 offset [-16,0,-32]，runner 核验两份模板。
- 前三波的新进度按生成槽位持久化真实击杀，部分生成失败、实体卸载和他区死亡均不能提前解锁。波次妖精使用原生 persistence，避免自然消失让清波卡住。重载前已触发的旧波次继续使用现有生成标志，按已加载的本波存活敌人数判断是否清零。
- AD 妖精生成当 tick 获取目标，之后逐 tick 选择同实例存活、非创造、非旁观玩家中距每只妖精最近者；单人即触发者。使用原生 setTarget 和 NeutralMob 怒气 UUID/计时，目标未变不反复重置，没有旧 30 格上限。TriggerPlayer 只存首次触发来源，无有效玩家时清目标及怒气；YH Cirno 继续用原有 8 tick 开场/session。
- 主要目标是本区域第 4 波 Cirno，核验类型、敌人/Boss/区域 UUID/_spawn_2 标签及 Triggered/Spawned2。EntityEvents.death 确认普通死亡；YH 弹幕击破通常不死亡，使用活动 JAR 公开 isBeaten() 确认。脚本 priority:10 在默认优先级 stage_key_items.js 清理 beaten 实体前观察，确认后取消待执行开场。实体消失、卸载、召唤失败或全局胜利标志均不作为通关证据。
- 击破时给同实例存活、非旁观玩家各 1 个 kubejs:touhou_return_to_overworld；创造玩家同样可领。MainTargetDefeated 和 ReturnEligible_<UUID> 快照保存在 Boss 区域 attached data；成功后写 ReturnRewarded_<UUID>。多人各一次，重复事件和重载不重复；give 失败每 20 tick 只补未领取者，离开者回同实例可补，胜利后新加入者不补。背包满时 /give 在玩家脚边掉落。物品与 SavedData 不具备跨文件崩溃事务原子性。
- .4 实机日志：22:50:44 加载，22:51:12/12/15/16 四波 spawn complete、22:51:16 opening complete；latest.log 有台词及 22:51:27 Cirno Victory，无该版本新关卡脚本异常。仅证明此运行链路，不证明多人目标切换或新 .5 奖励；.5 发奖需 /reload 后再击破验 main target defeated 与 return item granted。此前 .4 已被移除的 Boss 无击破持久证据，不追溯自动补奖，也不擅自重建正在游玩的实例。

2026-10-15 用户已确认关卡“接通了”。runtime 2026-10-15.3 于 22:39:16 加载后，日志记录四波生成完成、22:39:32 开场流程结束，读取到的本段日志没有新的关卡脚本异常。两次实际故障（Vec3 字段/方法冲突、KubeJS 时钟重命名）及修复已收录到本地关卡 skill；10 组离线行为回归与实机反馈分别记录。

## 入口与资产

- 入口：KubeJS 的 touhou_cirno_portal → Dynamic Stage cirno → touhou:level1。
- 活动结构：kubejs/data/touhou/structures/level1.nbt。
- 原始备份：backups/cirno_stage1/level1.original.nbt。
- 运行脚本：kubejs/server_scripts/battle/danmaku_battle/cirno_stage1_loquat.js。
- 模板：dynamicstage/templates/cirno.json 与 kubejs/data/dynamicstage/dynamicstage/stages/cirno.json。
- 维度：dynamicstage:stg_stage；shared / capacity 4 / retain / overlay。
- 场景尺寸 32×17×64，boundary 为 32×17×72，结构 offset [-16,0,-32]。

34816 条 block records 全部保留。19 个命令方块、1 个中继器、1 个结构保存方块所在坐标被显式换成 air 并删除 block entity NBT，overlay 会覆盖旧逻辑。其余 34795 个坐标的完整 palette 状态（包括 Properties）、方块实体数据均逐字段保持一致；原有根字段（包括 entities、DataVersion）保持一致。原文件没有红石块，旧命令会动态生成红石块。

新增 Loquat.Areas 四个 minecraft:box 区域；这是区域类型 ID，不是场景方块：

| 波次 | AABB | 原球形检测中心 | 半径 | 原刷怪组合 |
| --- | --- | --- | --- | --- |
| 1 | [2,0,5,18,17,21] | [10.5,3.5,13.5] | 8 | fairy×2 + sunflower_fairy×1 |
| 2 | [7,0,9,23,17,25] | [15.5,3.5,17.5] | 8 | sunflower_fairy×3 |
| 3 | [8,0,27,24,17,43] | [16.5,3.5,35.5] | 8 | fairy×2 + sunflower_fairy×1 |
| 4 | [13,0,46,19,17,52] | [16.5,3.5,49.5] | 3 | ice_fairy×2 + youkaishomecoming:cirno×1 |

表中是原命令的球形中心与半径。所有世界坐标以 Loquat 区域 origin 平移。第一波阈值在脚本中判断，后续波次由击杀进度控制。

## 运行契约与持久状态

Loquat 官方 KubeJS binding 提供 LoquatAreaManager。区域 tags 保存波次 ID；官方结构 transform 不复制 attached Data，所以脚本从 tags 恢复 Encounter，不能仅依赖模板中的 Data.Encounter。

状态写入区域 attached data，并调用 manager.setDirty：

- Encounter、Triggered：波次及已触发标志。
- TriggerPlayer：首次触发者 UUID，仅作来源记录；目标始终按当前有效玩家重选。
- Spawned0/1/2、SpawnComplete：逐个生成槽位及全波完成状态；成功的槽位不会因实体死亡而重刷。
- TrackWaveKills、Killed0/1/2：标记启用清波记录的波次及已确认死亡的槽位，重载时保留。
- SpawnRetryDue：失败槽位每 20 游戏 tick 重试；成功槽位跳过。
- OpeningDue、OpeningDone：Boss 成功生成后 8 游戏 tick 开场；重载不重置计时。
- MainTargetDefeated、ReturnEligible_<UUID>、ReturnRewarded_<UUID>、ReturnRetryDue：确认击破、胜利时领奖人、各人成功发放与失败重试时间。

每只实体追加关卡敌人标签、区域 UUID 标签、槽位标签；Boss 追加 Boss 标签。若实体已持久化但对应槽位标志未保存，槽位标签可避免重刷。世界崩溃时实体存储与 SavedData 不是跨文件事务，不能声称具有崩溃原子性。

生成采用 execute in ... positioned ... summon TYPE run tag @s add SLOT_TAG：1.20.1 的 execute summon 调用 finalizeSpawn=true；直接 summon TYPE ... {Tags:...} 则会传 false，破坏与原无 NBT summon 的初始化语义。后续使用 tag add 追加标签，保留模组初始化标签，不调用 data merge 重读实体全量 NBT。

所有命令通过 event.server.runCommandSilent 一次执行，避免安装版 level.runCommandSilent 的玩家循环导致多人重复。仇恨按原逻辑逐 tick 更新，仅作用于本波实体。

## 明确的语义修正

- 原仇恨命令硬编码 moon:moon；迁移改为实际关卡维度，并只选择本区域生成的敌人。
- 原 Boss 伤害随机选全维度 Cirno，台词也选择全维度 Cirno；迁移只选该区域 Boss，避免跨实例串线。
- 开场保持 0 点 danmaku 伤害和 8 游戏 tick 延迟。施伤者从原 damage 方块中心 [16.5,1.5,51.5] 选择当前 30 格内最近玩家；玩家离开时等待附近玩家，Boss 已不存在则结束开场。不会追踪离开的触发者跨维度执行。
- 0 点伤害即使返回 0 也可能已更新目标，因此不据返回值反复伤害。台词文本与原 NBT 的 UTF-8 中文一致，移除原 say 参数的字面引号。
- 旧命令方块调度/红石传播被替换为服务端 tick 编排；没有承诺每个中间红石 tick 都完全相同。

## 已部署模组

| 文件 | 版本 | SHA-256 |
| --- | --- | --- |
| mods/Loquat-1.20.1-Forge-2.1.5.jar | CF 官方 2.1.5 | c960056a5b29d61deb070632aa1ba9ccfa791a97f02d8998deade3b798e03f0a |
| mods/Kiwi-1.20.1-Forge-11.10.3.jar | CF 官方 11.10.3 | 15acbdfe88c10b385d4329fffd3f3ed1738dd6ee66dc699d8d4148802c86b6c6 |
| mods/Lychee-1.20.1-Forge-5.2.1.jar | CF 官方 5.2.1 | f685f25ebe7f30babf313136512619dd9133b53c525a2a725014aedfb9741001 |
| mods/dstage-forge-1.6.5.jar | 原定制版 + overlay 补丁 1.6.5-cirno.2 | 01658700e8e5fd891b540475fc31861a4a2b37b938cfb6b4d1be36f6c7927f31 |

没有部署自建 Loquat。Dynamic Stage 通过已有的包私有 LoquatArenaCompat 适配桥，调用 Loquat 公开 AreaManager.of / removeAllInside API，在 overlay 前清理当前实例槽位内的 Loquat areas，避免官方 Loquat 放置清理范围重复偏移后留下相同 bounds、报 Area already exists。适配桥在修改前已用于 restore/replace/release，本次未修改桥本身、未新增反射类名或方法名，也没有 Cirno ID、标签或脚本字段检测。

2026-10-15 按 D:/IdeaProjects/AGENTS.md 复查：本次沿用已有公开契约补全实例重建清理，没有新增按业务标记隐式接管行为。原适配桥仍含 Loquat 类名绑定，属于既存可选模组耦合，不能称“完全无耦合”。新调用作用于所有 overlay 重建路径；范围是整个实例槽位，移除其中完整包含的所有 Loquat 区域，而不只四个 Cirno 区域。未改动该兼容桥既有的缺类/缺方法跳过分支。后续若要改变跨模组接口，应另行明确双方契约，不能据本次补丁泛化业务硬编码。

补丁源码位于基准 D:/IdeaProjects/Dynamic Stage 及隔离构建 worktree D:/IdeaProjects/Dynamic-Stage-cirno-runtime 的 common/src/main/java/vibe/liteming/dynamicstage/stage/StageArenaSnapshot.java。隔离构建基于 dcd718a，仅加入本次 overlay 补丁。命令：gradlew.bat :common:test :forge:build --offline --console=plain -Pmod_version=1.6.5-cirno.1。

最终归档不是直接用该完整构建覆盖旧定制版：条目对比发现，旧活动 JAR 含未提交的客户端 LOD/会话和维度资源定制，完整 dcd718a 构建会丢失它们。已使用 tools/build-cirno-overlay-patch.py 在内存中校验 javap 字节码，确认 StageArenaSnapshot 仅 boolean 重载的 overlay 方法发生改变，再把已编译类替换到原活动 JAR 的副本，并把 mods.toml 版本设为 1.6.5-cirno.2。

最终归档与原定制版的条目名完全一致，只有 META-INF/mods.toml 和 StageArenaSnapshot.class 内容不同。所有客户端类、网络注册、维度资源、Architectury 注入类、Mixin/refmap 以及其他条目保持原始字节内容。ZIP 完整性与方法差异校验通过。中间完整构建 1.6.5-cirno.1 已移入 mods/backup/dstage-forge-1.6.5-cirno.1-20261015.jar，当前活动 JAR 与 cirno.2 成品逐字节一致。

旧活动 Dynamic Stage 已移至 mods/backup/dstage-forge-1.6.5-cirno-base-20261015.jar。其 SHA-256 为 ad20fb1091dfb4c7c00cf843b7b5156664020f8189ec5be7bdc75545c98336b6。模组总清单已重新生成到 mods-manifest.tsv。

## 实机接通确认（2026-10-15）

用户确认接通。对应 server.log：22:39:16 加载 runtime=2026-10-15.3，22:39:18、22:39:27、22:39:29、22:39:31 分别记录 wave=1..4 spawn complete，22:39:32 记录 wave=4 opening complete。本次检查从该加载标记到 22:39:32 未发现新的关卡脚本异常，确认关卡运行链路已接通。

本次没有另行专项验收多人并发、全员退出后的重建、崩溃恢复，也没有单独量测 Boss 8 tick 时序；opening complete 本身不证明伤害和台词全部执行。下文两次排障记录中的“待重载/待确认”是当时状态，以本节当前结果为准。

## 首次实机异常与脚本修复（2026-10-15）

本次启动日志确认 Loquat KubeJS plugin 加载，cirno_stage1_loquat.js 于 22:22:12 加载；22:24:55 重建、22:24:56 进入 cirno。自重建起 ServerEvents.tick 持续抛出 Cannot invoke "Object.getClass()" because "obj" is null，堆栈落在 Rhino FieldAndMethods.getDefaultValue → ScriptRuntime.toNumber → NativeNumber。异常发生在读取区域原点、计算检测中心时，阻断波次触发；没有证据需要再次修改 NBT 或模组。

根因是 getOrigin() 返回 Minecraft Vec3，x/y/z 同时存在字段和方法；生产环境字段又经过名称重映射，Number(origin.x) 在安装版 Rhino 中取到了未绑定实例的 FieldAndMethods。已把三轴改为显式 origin.x()/y()/z()。不捕异常返回零，不改区域、刷怪配置或持久状态。

先前的 Java host double 只有同名未重映射字段，漏掉了真实绑定条件。单纯增加同名方法仍能通过旧脚本；改成带 RemapForJS 注解的异名字段后，旧脚本准确复现相同 FieldAndMethods NPE，修复脚本通过全部 9 组行为回归。runner 还增加负对照：确认旧属性访问会触发该堆栈、显式三轴方法返回正确数值，防止测试替身再次掩盖此问题。此测试仍不是 Forge 世界验收。

本轮只改 KubeJS 脚本和测试/文档，没有更换 JAR 或再次编辑结构。游戏中执行 /reload 可加载修复；第一次异常发生在 Triggered 写入前，未完成的触发无需清存档或强制重建，靠近相应检测点后应继续。若已发生其他部分进度，则依现有逐槽状态继续。加载后的真实生成、Boss 开场及新日志仍待实机确认。

## 验证与实机步骤

### 第二次实机反馈：时钟方法重命名

22:32:12 日志确认坐标修复已加载，旧 FieldAndMethods 异常不再出现；22:32:29 开始转为脚本第 159 行 Cannot find function getGameTime in object ServerLevel。这次已通过坐标与接近检测，并在保存 Triggered 后进入补刷流程。

直接检查活动 KubeJS 2001.6.5-build.26 的 LevelMixin 字节码注解：Minecraft m_46467_() 被 @RemapForJS("getTime") 覆盖，脚本不能调用 Mojang 名 getGameTime。已将补刷与 Boss 开场的两处时钟读取改为 level.getTime()，仍使用同一个累计游戏时钟和 attached-data 截止 tick。未使用昼夜时间、server tick 或返回零的 fallback。

给测试 Level 的 getGameTime 增加相同 RemapForJS 注解后，旧脚本准确复现同一第 159 行 TypeError；修复后通过全部场景。runner 新增对活动 KubeJS JAR 中时钟注解的核对，以及 JS 可见 getTime、不可见 getGameTime 的绑定检查。新增第 10 组场景模拟已保存 Triggered、尚未首次 summon 的四个区域，验证重载后继续刷齐、不重复生成，并保留 Boss 8 tick 开场。此前测试替身缺少该 Mixin 语义，不能据其通过声称实机完成。

本次脚本修复仍只需 /reload。已保存 Triggered 的区域将继续走 ContinueSpawns，不需要手工清标志、改存档或重建。最终真实命令执行和新日志验收尚待本次重载。

日志验收标记：[CirnoStage1] runtime=2026-10-15.3 loaded (Vec3 methods; getTime clock)。随后每波生成完成输出 spawn complete；首次生成失败输出 spawn incomplete 并按原有 20 tick 规则重试，后续失败不重复刷日志；开场完成输出 opening complete（Boss 已不存在而结束等待时也可能输出，不单独证明伤害/台词执行）。用这些标记区分新脚本已加载、命令成功和最终战斗表现。

- Node 语法检查通过。
- tests/cirno-stage1/run.ps1：安装版 Rhino + Java API doubles，活动 KubeJS 时钟映射检查、Vec3 重映射负对照与 10 组行为回归通过，覆盖四波数量/类型/平移坐标、多人单次触发、球形边界、逐 tick 仇恨、8 tick 开场、reload 持久化、失败逐槽补刷、时钟异常中断后四波恢复、槽位标签恢复、换维度等待、区域 UUID 隔离、非目标维度跳过和初始化标签保留。这不是 Minecraft 指令执行器或 Forge 实机测试。
- tests/cirno-stage1/audit_nbt.py：无第三方依赖，只读解析 gzip NBT；逐坐标比较完整方块状态/Properties/NBT，并核验四个区域及原始备份哈希。加 --commands 可打印原命令清单。
- Dynamic Stage common 测试 XML：39 suites / 152 tests / 0 failures / 0 errors / 1 skipped；forge build、发布 Mixin/refmap 检查通过。没有单独声称跑过 overlay 的真实世界验收。

初次部署新 JAR 需完整重启游戏/服务端；单独 /reload 不能替换 JAR。当前日志已确认运行 Dynamic Stage 1.6.5-cirno.2，本次只有脚本修复，先执行 /reload 再验证，无需再次更换模组或主动重建。以后确需验证重建时，让所有成员退出旧 Cirno retain 实例，再重新进入，使空实例按模板 overlay 重建；不要在仍有人游玩时强制重建。

当前实机待验项：四个 Z 平面的前后与等号边界、侧移/升降仍可触发；每波恰好三只；妖精逐只选最近有效玩家；Boss 约 0.4 秒后开场；确认击破后同实例玩家各得一份返回物品，重载不重复。多人并发及所有人退出后重建也需另验。检查 logs/kubejs/server.log 与 logs/latest.log 的本次 runtime 标记；下文历史排障中的 9/10 组测试与球形条件属于旧版本记录，当前为 22 组回归。

原始 NBT SHA-256：daa71d46300523429f983c0cb0666a87610e9537c25d0749ade77ade9e2366bd。
活动 NBT SHA-256：858eb7cb8620d104a4f12a88739621af3b402155d24b245d024adacca54ecd3f。
