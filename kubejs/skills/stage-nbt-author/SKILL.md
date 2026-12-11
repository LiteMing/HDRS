---
name: stage-nbt-author
description: 编辑本整合包的 Dynamic Stage 关卡模板、Minecraft 结构 NBT 与 Loquat/KubeJS 关卡编排；将命令方块或红石关卡按原语义迁移为可持久化脚本时使用。底层实体 AI、物理、渲染修改仍归对应模组。
---

# 关卡与结构 NBT 编辑

此 skill 位于整合包内；从本目录向上三级是整合包根。用户指定位置优先，不要求全局安装。开始时读取整合包根 AGENTS.md；涉及模组源码再读取对应工程祖先和本地 AGENTS.md。本文件记录流程与已验证经验，不代表允许修改无关关卡或替换模组。

## 定位实际运行资产

- 从入口物品/命令/事件追踪到模板 ID、结构资源 ID，再定位实际加载的 JSON/NBT。不要只按 stage1 文件名或当前玩家所在维度推断。
- 本包入口脚本参考 server_scripts/battle/danmaku_battle/stage_key_items.js。模板可能同时存在于包根 dynamicstage/templates/ 和 kubejs/data/dynamicstage/dynamicstage/stages/；查看实际读取/保存逻辑，保持同一模板的对应字段一致，不覆盖运行时专属字段。
- Minecraft 结构资源通常在 kubejs/data/<namespace>/structures/<path>.nbt，资源 ID 为 namespace:path；存档 generated 目录和其他数据包可能覆盖它，按当前加载链判断。
- 记录结构 size、DataVersion、palette/palettes、blocks、entities，以及 Dynamic Stage 的 boundary、offset、入口、容量、实例模式、生命周期与 cleanup。保留用户已有设置。

## 分层与模组边界

关卡流程、接近触发、波次、对话、奖励与轻量计时用 KubeJS；区域几何和区域持久数据用 Loquat 公开接口；实例放置/重建归 Dynamic Stage；持续寻路、飞行、物理调度和渲染归实体所属模组。参照包根 docs/ARCHITECTURE_AND_LAYERING_GUIDE.md。

不要为了某一关，在模组 Java 中识别关卡 ID、脚本文件、剧情 NBT 或实体标签并隐式接管。先复用已有公开契约；确实缺接口时提出/实现可审阅的通用接口，并明确激活、停止和卸载语义。不能把“修复本关”当作重写其他模组默认行为的授权。

**已有兼容桥也必须说清耦合。** Dynamic Stage 的 LoquatArenaCompat 是原有可选集成，其反射类名绑定是既存耦合，不是“完全无耦合”。本次 overlay 修复只是让既有实例重建路径补调用现有清理 API；未向 Java 添加 Cirno、波次、KJS 字段或标签条件。清理范围是整个实例槽位，所有位于其中的 Loquat 区域均会被移除，而非仅移除触发区。详细证据见 [本包案例](references/cirno-stage1.md)。不要以此先例自动新增其他模组适配器。

## 读取、理解和编辑 NBT

1. 第一次改写前复制原文件到包根 backups/<任务名>/，记录 SHA-256。备份必须来自本次编辑前的真实活动文件；不拿已改文件冒充原件。
2. 判断压缩格式，用支持完整 NBT 类型的库解析，例如 nbtlib。保留 Byte/Int/Long、List 元素类型、Compound、数组等类型；禁止直接做压缩文件字节替换，或用普通 JSON 往返后猜测类型。
3. 按坐标解析 blocks[].state 对应的完整 palette 项，连同 Properties、block entity NBT 一起理解。存在 palettes 时检查全部 palette，不能只处理第一套状态。
4. 提取所有命令方块 Command，以及 auto/powered、条件、朝向和重复/脉冲/连锁类型；联读中继器 delay、红石源、动态 setblock、实体和计分板。先还原触发→生成→延迟→开场→重置的语义，区分原设计与原有 bug。
5. 场景只做用户要求的改动。迁移逻辑时对旧逻辑坐标显式写 minecraft:air、删该坐标 block entity NBT；**不能只删 block record**，否则 overlay 可能留下世界中的旧命令方块。air palette 项无旧 Properties。检查动态生成过的红石是否也需要在已授权区域清理，不扩大删除范围。
6. 保存到同目录临时文件，重新解析并通过审计后再替换目标。未知根字段、entities、DataVersion、未编辑方块及其 Properties/NBT 必须保持；除任务需要外不升级数据版本或重排资产。

方块数量等于完整体积不是通用前提；有些结构合法地是稀疏的。验证依据是本次原始结构及明确的允许变更清单。

## Loquat 区域和脚本状态

修改前核对实际安装版本的公开 API/序列化代码，不从模组名称猜 schema。本包 Loquat 2.1.5 的格式和方法见 [运行约束](references/loquat-kubejs.md)。

- 结构内区域坐标是相对坐标。通过区域 origin 加本地偏移还原世界坐标；不要硬编码某个实例的世界坐标。当前 Cirno 公式只支持平移；新增旋转/镜像必须同步变换检测中心、生成点和区域几何并验证。
- 本包 Rhino 中 Vec3 的重映射字段与同名方法会冲突；区域 getOrigin() 后用显式 x()/y()/z()，不能用 Number(origin.x/y/z)。Java host doubles 必须模拟生产环境重映射，而不只是添加同名方法；故障堆栈与负对照见 [运行约束](references/loquat-kubejs.md)。
- AABB 可承载区域元数据。球形 distance 用三维距离平方，沿轴推进用对应平面阈值。进入 AABB、进入球体和越过平面是不同条件。Cirno 第一波使用本地 +Z 平面，后续波次按本实例已生成的敌人是否全部击杀解锁，见 [本包案例](references/cirno-stage1.md)。
- 状态存区域 attached data，修改后调用 manager.setDirty()。用世界累计游戏时钟的截止 tick 保存延迟；本包 KubeJS LevelMixin 将 Minecraft getGameTime 重命名为脚本 getTime()，不能直接照抄 Java 名称，也不要误用昼夜时间或重启归零的 server tick。避免仅依赖重载后丢失的 JS 变量或 schedule 回调。
- 实体作用域至少限定维度、区域 UUID 和用途标签；玩家选择使用当前仍符合条件的玩家。不要让全维度随机 Boss、全局清怪或离开的玩家造成串线。
- 原生仇恨须同步实际 AI target；仅写 AngryAt 不代表 setTarget 已生效。按实体所属模组公开接口处理，不对不同模组 Boss 套同一套怒气 API；本包具体方法与脚本重命名见 [运行约束](references/loquat-kubejs.md)。
- 通关奖励必须有明确的死亡/败北证据，实体消失、卸载或未生成不等于击杀。约定领奖范围并持久化每玩家发放状态；确认成功后再标已发放。Cirno 的 YH 败北与关卡清理次序见 [本包案例](references/cirno-stage1.md)。
- 逐生成槽位记录完成状态，部分失败只重试失败槽位并限频；成功实体死亡不代表生成失败。槽位实体标签可识别已存在的实体，避免重复生成。不要声称实体存储与区域 SavedData 具有崩溃事务原子性。
- 记录玩家离开、死亡、Boss 提前消失、脚本重载、实例重建各自应当继续、取消或重置什么。重建后使用新的区域状态；不要保留旧运行时的双路径兼容逻辑。

## 原语义迁移中的指令陷阱

- 原始命令方块来源坐标为方块中心；相对 summon 的 ~ ~5 ~ 还需加原有 5 格偏移。不要把方块整数位置、实体脚底或中心混用。
- **1.20.1 新生成实体**：若原命令为无 NBT summon，需保留 finalizeSpawn。可用 execute in DIM positioned X Y Z summon TYPE run tag @s add SLOT_TAG，再用 tag add 追加其他标签。summon TYPE X Y Z {Tags:...} 会跳过该初始化；data merge 全量重载实体也不是无副作用的打标签方法。已保存实体从结构恢复则应保留原状态，不能一律重新初始化。
- 本包安装版 level.runCommandSilent 存在按玩家重复执行的语义；关卡命令用 event.server.runCommandSilent，并显式 execute in/positioned/as。此结论针对已核对版本，升级后重新验证。
- 1 redstone tick = 2 game ticks；delay=4 中继器对应 8 game ticks。保留真正相关的频率，不擅自把逐 tick 逻辑降为每秒。红石传播与命令块自身调度也可能造成额外时序差异，应记录而非宣称逐 tick 完全等价。
- 零点伤害可能先产生目标/仇恨副作用再返回 0，不能仅因返回值为 0 就反复开场。分清“指令返回失败”“生成槽位失败”和“预期副作用已发生”。
- 原始中文按实际编码解读；不要把终端乱码直接写回。列明维度纠正、选择器隔离、台词引号等必要差异。

## 验证、部署与交付

- NBT 按坐标比较**完整状态 + Properties + 保留的 block entity NBT**；检查允许变更坐标、显式 air、残留 Command、根字段、实体、区域数量/类型/范围/标签。检查名字相同不足以证明场景未变。
- 脚本先语法检查，再用实际安装 Rhino 和 Java host doubles 检查多玩家、边界、生成失败、重载、延迟、不同实例与非目标维度。替身需覆盖安装版 KubeJS Mixin 的脚本重命名；只套用 Mojang 源码名称会漏过接口不存在的问题。针对变更验证，不拿无关脚本的全套测试充作本任务验收。
- 本包 Cirno 回归：包根执行 tests/cirno-stage1/run.ps1；NBT 只读审计为 tests/cirno-stage1/audit_nbt.py，加 --commands 可导出原命令。此审计的哈希/数量/坐标是 **Cirno 专用基线**，其他关卡需另建明确基线，不能改断言让失败假通过。
- 改 Java 才构建对应基准仓库；检查工作区与原活动 JAR 的差异，防止用干净 HEAD 构建覆盖已有定制。旧 JAR 只移入 mods/backup，刷新 mods-manifest.tsv（Windows 用 Git Bash 调 tools/update-mods-manifest.sh）。不要用临时字节码拼装代替常规可复现源码发布；本次保留定制 JAR 的窄补丁是特定部署处理，见案例。
- 临时反编译输出放任务临时目录，读完删掉。只清理核实过的本任务产物。
- 分开报告语法、行为 doubles、NBT 审计、模组构建与 Forge 实机结果。更换 JAR 必须完整重启；/reload 不替换已加载类。结构模板编辑还需确认数据包刷新/结构缓存及目标实例真正重建，不能只观察脚本重载成功。
- 实机排障以最近一次脚本加载标记之后的日志为准，依次看区域读取、触发、逐槽生成、开场；前一处异常消失后需检查下一处，不把离线回归或单次重载等同于整关验收。Cirno 已于 2026-10-15 由用户确认接通，四波生成及开场流程有新日志佐证；版本、时间和未专项验证项见 [本包案例](references/cirno-stage1.md)，可复用排障方法见 [运行约束](references/loquat-kubejs.md)。
- 按模板真实生命周期验证重新进入/清空重建行为。retain 不等于“进度永远保持”，也不等于“任何重进都会重建”；先看实例成员及源码/日志。重建可清除本实例实体和区域，勿在仍有人游玩时擅自触发。
- 新增/修改运行脚本后同步包根 docs/creaturechat/CChat_SCRIPT_LIBRARY_INVENTORY.md；技能文档本身不进入 server_scripts/startup_scripts 加载目录。
