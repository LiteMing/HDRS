# 整合包开发工程架构与分层决策指南 (Architecture & Layer Boundary Guide)

本指南针对整合包中的**跨层开发**（KubeJS 脚本层 vs 模组源码层 Mod Layer）制定清晰的分工边界、决策准则与落地经验，防止 Agent 陷入“在脚本层死磕底层物理/AI调度”或“随意滥改模组破坏维护性”的极端。

---

## 1. 核心分层决策准则 (Rule of Boundaries)

在整合包开发中，功能实现存在**两个核心执行层**：
1. **脚本层 (KubeJS / JavaScript)**：偏向玩法胶水、业务流程编排、剧情/对话交互、轻量级状态机与快捷响应。
2. **模组层 (Mod Java Source)**：偏向物理管线、AI 调度器（Goal/Brain）、底层渲染（YSM/LOD/Shader）、高性能高并发逻辑。

### 决策矩阵表 (Decision Matrix)

| 功能复杂度 | 特征场景 | 推荐实现层级 | 决策理由与避坑经验 |
| :--- | :--- | :---: | :--- |
| **轻度 (Low)** | 简单的动作播放、单次瞬移、发聊天消息、增减 Buff、简单给物品、简单粒子播放 | **KubeJS 脚本层** | 脚本开发迭代极快，随时 `/reload` 生效，不破坏模组的纯粹性与可移植性。 |
| **中度~重度 (Medium-High)**<br>*(与实体底层强相关)* | 持续 3D 飞行伴飞、跟随寻路、战斗让位、复杂跳跃/潜行拟人化、物理推力接管 | **模组源码层 (Mod Layer)**<br>*(优先在对应实体模组落地)* | **原版 AI 调度器的硬阻断**：原版实体的 `tick() -> aiStep() -> travel()` 物理管线中，如果 AI 调度器中没有持有 `Goal$Flag.MOVE` 的 Goal 激活，`FlyingMoveControl` 会被重置为 `WAIT`，并在 tick 末尾将脚本设置的 `deltaMovement` 阻尼抹杀至 `0.009`。纯脚本层无论怎么向量插值，都会被原版物理强制刹死。唯有在模组层注册原生 `Goal` 占据 Flag，才能获得稳定的全速伴飞。 |
| **底层渲染与驱动** | YSM 自定义模型动作混合、Voxy LOD 烘焙容错、着色器兼容 | **模组源码层 (Mod Layer)** | 涉及客户端渲染线程、OpenGL 状态机或并发 Registry 查询，脚本层完全无能为力。 |
| **跨系统/跨模组胶水** | 玩家进出关卡（Dynamic Stage）拉取随从、对话驱动剧情节点 | **KubeJS 脚本层** | 模组之间不应直接强耦合彼此的 API，通过 KubeJS 事件监听分发（如切维度拉取伴飞、落单超时回城回退）是最解耦稳健的方式。 |

---

## 2. 实体 AI 与伴随系统的落地范式

### 2.1 模组层：原生 Goal 的标准范式
- **GoalFlag 声明**：伴飞或寻路必须持有 `EnumSet.of(Flag.MOVE, Flag.LOOK)`，确保在激活期间抑制原版的 `WaterAvoidingRandomStrollGoal` 或 `LookAtPlayerGoal` 原地站桩。
- **优先级设计 (Priority)**：
  - 优先级必须**低于**战斗 Goal（例如战斗优先级 4，伴飞优先级 5）。进入交战状态时伴飞自动让位脱离，脱战后无缝接管。
- **解耦的激活标记 (Soft Coupling)**：
  - 模组层不要硬编码仅限特定逻辑，推荐使用通用的实体 Tag（如 `cchat_flight_companion`）或 NBT UUID（如 `cchat_companion_player`）作为伴飞激活条件，方便脚本层动态启停控制。

### 2.2 脚本层：生命周期编排与守护 (Watchdog)
- **多维度安全**：遍历实体进行伴随守护时，必须使用 `server.getAllLevels()` 遍历，绝不要使用单维度的 `server.getEntities()`，防止跨维度漏 tick。
- **跨维度拉取与防杀**：
  - 第三方关卡模组（如 Dynamic Stage）在卸载关卡区域时会彻底清除非玩家实体（`discardNonPlayers`）；
  - 随从实体不能依赖自然穿过传送门，必须在玩家切换维度事件中通过指令（`execute in ... run tp`）即时拉取；
  - 必须配套“超时未归则自动 Fallback 传送回神社”的保护机制，防止落单丢失。

---

## 3. 模组层代码质量与仓库规范

1. **认准基准开发仓库**：
   - 整合包中高度定制的模组（如 Youkai Homecoming、Voxy、CMDCam 等），通常在 `D:/IdeaProjects/` 拥有专门的 `hd-stable` 或定制分支工程（如 `Youkai-Homecoming-hd-stable`、`voxy-thirdparty-java17`）。
   - **禁止**在废弃的实验分支（如单独的 `completed/fix/...` 孤立工程）上打包，否则极易导致 YSM 渲染管线、配置断层等隐蔽缺陷。
2. **解耦第三方字段引用 (ABI 兼容)**：
   - 避免直接引用第三方模组的静态类成员字段（如 `ModTags.CABBAGE_ROLL_INGREDIENTS`），在不同次要版本下会抛出 `NoSuchFieldError`。
   - 统一采用官方动态工厂方法（如 `ItemTags.create(new ResourceLocation("modid", "tag_name"))`）解耦。
3. **安全回退 (Safe Fallback)**：
   - 涉及 Registry 查找或跨维度生物群系烘焙时，**严禁使用无保护的 `.orElseThrow()`**。
   - 必须通过 `opt.orElse(DEFAULT)` 优雅回退，防止由于异步竞态或维度卸载直接引发游戏主渲染线程 Crash。
