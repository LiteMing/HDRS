# 本包 Loquat/KubeJS 运行约束

以下来自本包已安装 Loquat 2.1.5 和 Minecraft 1.20.1 的核对。升级或编辑其他版本时重新读源码/实际 JAR；本文件不是跨版本 API 保证。

## 结构元数据

结构根 Loquat 为 Compound，其中 Areas 为 List<Compound>。单个区域可包含：

| 字段 | NBT 类型 | 语义 |
| --- | --- | --- |
| Type | String | minecraft:box 是 Loquat 区域类型，非场景方块 |
| AABB | List<Double> | [minX,minY,minZ,maxX,maxY,maxZ]，结构本地坐标 |
| Tags | List<String> | 模板内区域身份/用途；使用任务自己的命名空间式前缀 |
| Data | Compound | 区域 attached data；本版本结构变换不复制它 |

示意 SNBT（不是实际方块记录）：

    Loquat:{Areas:[{Type:"minecraft:box",AABB:[2d,0d,5d,18d,17d,21d],Tags:["yh_cirno_stage1","yh_cirno_trigger_1"],Data:{Encounter:"1"}}]}

TransformUtil.transform(settings, offset, area) 新建变换后区域、复制 Tags/Zones、生成随机 UUID，**不复制 attached Data**。因此本关波次 ID 从变换后仍保留的标签读取；Data.Encounter 只在运行时缓存。运行中的 attached data 随 AreaManager 保存，不等同于从结构新放置时继承模板 Data。

不要把模板 UUID 当作永远稳定的实例身份；使用区域放置后 getUuid()。同一关重建会得到新区域，应自然获得新状态。

## 公开运行接口

Loquat 的 KubeJS plugin 注册全局 binding LoquatAreaManager（AreaManager.class）：

- LoquatAreaManager.of(serverLevel)：取得本维度 manager。
- manager.areas()：遍历区域；manager.setDirty()：状态变更后标记保存。
- area.getTags().contains(tag)：筛选用途/关卡区域。
- area.getUuid()、area.getOrigin()：当前区域实例及世界坐标原点。
- area.getAttachedData() 可能为 null；area.getOrCreateAttachedData() 返回 CompoundTag。
- CompoundTag 的 get/putBoolean、get/putString、get/putLong、contains、remove 按实际 NBT 类型使用。

Java 侧已有公开 AreaManager.of(ServerLevel) 与 manager.removeAllInside(AABB)。Dynamic Stage 内部 LoquatArenaCompat 是包私有适配类，反射调用这两个公开方法；不得把适配类本身称为双方公开 API。

只在实际维度 serverLevel 上操作。Loquat AABBArea.getOrigin() 是 AABB 最小坐标；脚本使用本地 offset 时需减去该区域在模板中的本地最小坐标。当前 Cirno 等式：worldPoint = areaOrigin + templatePoint - templateAreaMin。

## KubeJS 世界时钟的实际名称

本包 KubeJS 2001.6.5-build.26 的 LevelMixin 在 Minecraft m_46467_()（Mojang getGameTime）上标注 @RemapForJS("getTime")。脚本必须调用 level.getTime()；level.getGameTime() 在运行环境中不存在。此处仍是累计游戏 tick，不是 getDayTime 昼夜时间，也不应该改成会在服务端重启后归零的 tickCount。

2026-10-15 22:32:12 重载坐标修复后，22:32:29 的新异常已进入 cirnoStage1ContinueSpawns，说明原点转换和触发已通过，随后被 getGameTime 缺失阻断。两处时钟读取（补刷与 Boss 开场）均改为 getTime。测试 Level 替身按安装版加 RemapForJS 注解后，旧脚本准确复现同一 TypeError；runner 同时检查活动 KubeJS JAR 内 LevelMixin 注解，避免替身与安装版脱节。已保存 Triggered、尚无 Spawned 的区域可在下一 tick 继续补齐，新增的恢复场景覆盖四波和 Boss 延迟。

## Rhino 的 Vec3 绑定陷阱（本包实机复现）

Minecraft Vec3 同时有 x/y/z 字段和 x()/y()/z() 方法。生产环境字段经过重映射后，安装版 Rhino 2001.2.3-build.10 的属性读取会涉及 FieldAndMethods；Number(origin.x) 等隐式数值转换可因未绑定 Java 实例抛出 Cannot invoke "Object.getClass()" because "obj" is null，堆栈为 FieldAndMethods.getDefaultValue → ScriptRuntime.toNumber → NativeNumber。用显式 origin.x()/y()/z() 取数值，避免吞异常或回退零坐标。

单纯同名字段+方法的 Java double **不能复现**这次问题。Cirno harness 使用异名字段加 @RemapForJS("x") 等注解模拟生产映射，旧脚本会复现同一堆栈，修复脚本通过 9 组行为回归；另设属性访问失败、三轴方法正确的负对照。负对照绑定当前安装版，升级 Rhino 后应重新核对该行为，而不是删除失败断言。离线回归不代替 /reload 后的 Forge 实机验收。

## 本包原生目标、UUID 与败北接口

KubeJS EntityMixin 将 Minecraft getUUID() 重命名为脚本 getUuid()；传给原生目标接口时保留 java.util.UUID，持久数据键/命令参数才转 String。runner 核对活动 EntityMixin 注解并做绑定负对照。

活动 Forge AD BaseFairyEntity 实现 NeutralMob，可调用 getTarget/setTarget、getPersistentAngerTarget/setPersistentAngerTarget、getRemainingPersistentAngerTime/setRemainingPersistentAngerTime 和 startPersistentAngerTimer。已核对实际 JAR 与 Rhino 映射；D:/IdeaProjects/arcadian-dream 的 Fabric/Yarn 源码不能直接当 Forge 构建依据。仅写 AngryAt NBT 不等价于指定当前 AI target。Cirno 脚本只操作本区域带标签妖精，不修改模组 AI/物理。

YH Cirno 使用自己的 session/target container，保持原有开场调用；它的公开 isBeaten() 检查败北相位或 beaten 效果，已核对活动 YH 0.35.0 JAR。关卡默认每 20 tick 会 discard beaten 非玩家实体，需在其清理前读取确认，或接通明确的胜利事件。当前 Cirno 用 priority:10 的服务端 tick 读取 isBeaten，并用 EntityEvents.death 覆盖普通死亡；不以实体不存在或其他玩家的全局胜利标志推断胜利。KubeJS LivingEntityDeathEventJS 继承 LevelEventJS，event.server 为 getServer()。

## 玩家发奖与满背包（Minecraft 1.20.1）

give 的 EntityArgument.players 会拒绝裸 UUID：解析 UUID 后 includesEntities=true，而玩家参数只在当前实体选择器（如 @s）时豁免。先 execute as UUID 解析实体，再 run give @s ITEM COUNT；关卡脚本同时显式 execute in 当前维度。不要把裸 UUID 的实体参数可用误认为 give 的玩家参数也可用。

活动 Minecraft GiveCommand 已核对：先插入玩家背包，剩余物品调用玩家 drop、清除拾取延迟并设置玩家归属，最后按目标玩家数返回成功。背包满本身不会让 /give 返回 0；成功掉落就应记录已领取，否则重试会刷出重复物品。Cirno .5 的 return item failed 来自玩家参数解析失败，.6 修命令并保留原区域失败补发状态。行为 doubles 必须拒绝旧裸 UUID 命令，并分别测试背包插入、满背包掉落、重载不重复；替身不代表完整 Minecraft 指令执行器。

## 实机排障与验收

- 先确认本次 runtime 加载标记，再只检查该标记之后的异常与阶段日志。文件已保存、Loaded script 或 plugin 已加载，均不能单独证明波次已运行；旧日志里的错误也不能证明新修复仍失败。
- 按“区域能遍历 → 坐标能取值 → 玩家触发 → 槽位生成完成 → 开场处理”定位停点。坐标修复后出现 getGameTime 缺失，说明流程前进到了下一个阻断点，不能按原错误继续猜测。对剩余 Java 调用核对安装版 KubeJS Mixin/重映射，不只读 Mojang API。
- 诊断日志记录脚本版本、波次与区域身份；使用生成完成、首次失败、开场结束等状态转换记录，避免逐 tick 刷屏。开场结束可能包含 Boss 已消失的分支，不单凭该标记宣称伤害与台词均已执行。
- 已写入 Triggered、尚未完成 Spawned 的状态由原补刷逻辑继续，先验证恢复；不为解决接口异常清存档或强制重建。仅换服务端脚本可 /reload；JAR 更新仍需完整重启。
- 用用户实机反馈和对应阶段日志确认接通，分别记录多人并发、重建、崩溃恢复等是否另行验过。Cirno 的成功记录与版本边界见 [案例](cirno-stage1.md)。

## 实例清理行为

本次补丁让 Dynamic Stage overlay 在放结构前执行既有 clearAreas，和原 restore/replace/release 清理模式保持一致。范围是 StagePlacement.regionBounds 定义的整个实例槽位、覆盖维度构建高度，并非只限结构矩形。

这会清掉槽位内所有完整位于清理范围中的 Loquat 区域，不按关卡标签筛选。它是实例重建的资源清理，不是战斗触发条件；不应据此增加 Java 对关卡字段或玩家剧情状态的检查。没有 Loquat 或找不到反射方法时，既存适配桥直接跳过；其他反射执行异常会转为 IOException，这些分支本次未改动。
