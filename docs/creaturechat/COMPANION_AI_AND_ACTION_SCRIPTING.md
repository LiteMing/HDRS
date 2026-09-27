# CreatureChat 伴随实体 AI 与 Action 脚本开发沉淀 (Companion Entity AI & Action Scripting)

本文档总结基于 KubeJS 与 CreatureChat 框架下，为 NPC / 随从（如博丽灵梦）开发伴随模式、动作（Action）、寻路及生命周期守护的底层经验与踩坑记录。

---

## 1. 侦测与诊断先行准则 (Diagnostics First)

开发或排查任何实体 AI、动作执行及物理运动异常时，**严禁仅凭游戏画面或肉眼推测**。原版实体的状态机与控制层极其复杂，必须建立代码级的即时诊断层。

### 推荐诊断命令（如 `/reimumotion`）回显指标：
1. **Navigation 类型**：例如 `FlyingPathNavigation` vs `GroundPathNavigation`，确认实体寻路器是否成功切换为飞行。
2. **MoveControl 状态**：例如 `FlyingMoveControl` 当前的 `operation` 是 `MOVE_TO`、`WAIT` 还是 `STRAFE`。
3. **活跃 Goal 列表及 Flag 掩码**：打印当前 `goalSelector.getRunningGoals()` 中所有正在运行的 Goal 名称及其占用的 Flag（`MOVE`、`LOOK`、`JUMP` 等）。
4. **动力学向量**：回显当前的 `deltaMovement`（X, Y, Z 以及标量总速 $v = \sqrt{x^2+y^2+z^2}$）、与目标玩家的几何距离 `distToPlayer`。

---

## 2. 原版 AI Goal 调度器对脚本位移的阻断机理

### 2.1 为什么纯脚本 `setDeltaMovement` 会被原版强行刹死？
原版 `LivingEntity` 在单 tick 的生命周期执行流为：
```text
tick() -> aiStep() -> travel(deltaMovement)
```
1. 原版实体的移动控制器（`MoveControl`）每 tick 会检查当前是否有持有 `Goal$Flag.MOVE` 的 Goal 在运行。
2. 如果没有任何 Goal 占据 `MOVE` 标志，`MoveControl` 的操作状态会退化为 `WAIT`（待机）。
3. 在此状态下，原版实体的重力与空中物理阻尼公式会在脚本层事件（`ServerEvents.tick`）设置了速度后，在同一 tick 的末尾阶段**强行将外力抹除**，导致实体实测总速永远被压制在 `0.0093` 左右，呈现原地停滞、伴飞跟不上的假死现象。
4. 原生或第三方模组实体预先注册的传统 Goal（例如 `WaterAvoidingRandomStrollGoal[MOVE]` 或 `LookAtPlayerGoal[LOOK]`）如果优先级过高，也会抢占控制权，打断脚本赋予的目标航向。

### 2.2 解决方案
- **对于轻量级瞬时动作**：可在脚本层显式调用 `disableControlFlag(GoalFlag.MOVE)` 短暂释放原版控制锁；
- **对于中高度交互（如持续飞行伴飞）**：**必须通过模组层注册原生 Goal**（如 `YoukaiFlyCompanionGoal`）并持有 `EnumSet.of(Flag.MOVE, Flag.LOOK)`，由原生 Java 循环每 tick 向 `MoveControl` 下发期望航点，阻断原版闲逛逻辑。

---

## 3. 多维度与关卡生命周期守护 (Lifecycle & Anti-Discard)

### 3.1 跨维度遍历安全
在脚本层管理随从实体的伴飞守护 tick 时：
- **禁止使用**：`server.getEntities()`（仅代表特定层或当前世界实体，多维度下必然漏 tick）；
- **必须使用**：`server.getAllLevels()` 循环遍历所有已加载维度中的实体，确保跨维度伴随逻辑 100% 触发。

### 3.2 关卡卸载防杀机制 (Anti-Discard Protection)
- 第三方副本/关卡模组（例如 Dynamic Stage）在玩家完成通关并卸载临时关卡维度时，底层会直接执行 `discardNonPlayers` 清除所有非玩家实体；
- 随从实体（如灵梦）绝不能依赖自然通过传送门返回，必须在玩家切换维度事件（`PlayerEvents.changeDimension`）中：
  1. 通过服务端命令 `execute in ... run tp` 即时拉取到玩家目标维度身边；
  2. 建立落单计时守护（Watchdog）：若随从实体在未被拉取的情况下连续超时脱战/孤立，触发安全 Fallback，自主瞬移回初始归属地（如博丽神社）。

---

## 4. Jev 具身状态决策器演进经验：离散序号选择器 vs 语义文本生成器 (Jev as Discrete Selector)

### 4.1 核心经验总结与踩坑教训
在早期的 Jev 架构设计中，曾尝试让决策小模型输出格式化文本标识或带参数指令（如 `enter:HOLD_ITEM gold_ingot` 或 `enter:STOW_ITEM`）。
实测证明，这种设计陷入了**“让快反射模型做复杂语义生成”**的误区：
1. **语义负担与幻觉过载**：要求极小参数量模型（如 4B/E4B/Lite 模型）在 200ms 内准确拼写动作 ID、参数 key 以及数量，模型极易产生语法幻觉、大小写错误或直接因犹豫而输出 `keep`（放弃动作）。
2. **Token 与网络开销膨胀**：生成长文本需要解码数十个 token，耗时往往在 1500~2500ms 以上，彻底丧失了 Jev 快反射的初衷。

### 4.2 正确范式：环境离散化映射与多项选择（借鉴座位选择脚本 `seat_options`）
在 `creaturechat_tea_action.js` 的座位扫描中，系统通过环境感知预先将物理世界的复杂实体离散化为选项：
```text
[A] 橡木餐椅 (东边 3.4格)
[B] 石台阶 (北边 5.1格)
[NONE] 就地坐下
```
模型只需做出其最擅长、最确定的**单 Token 选项选择**（Single-Token Multiple Choice）：输出 `[A]` 或 `[NONE]`。

### 4.3 Jev 序号选择器规范 (Jev Discrete Choice Protocol)
1. **选项列表组装**：由 KubeJS 脚本层提取当前真实的物理具身状态（手持物、背包物品、环境座位、对话状态），并为所有可执行候选动作动态编号：
   - `[0]` 保持当前状态 / 普通闲聊 (keep)
   - `[1]` 拿出背包物品：金锭 (hold_item)
   - `[2]` 拿出背包物品：钻石 (hold_item)
   - `[3]` 把手持物品收回背包 (stow_item)
   - `[4]` 在附近椅子就座 (sit_down)
   - `[5]` 跟随玩家探险 (follow)
   - `[6]` 接受玩家承诺 (commit_task)
   - `[7]` 暂不确定 / 交由对话处理 (defer)
2. **极速单 Token 解码**：Jev 模型输出严格限制为单个编号（`max_tokens: 4`，耗时 50~100ms）。
3. **分层与链式执行（Jev1 -> Jev2 -> Chat）**：
   - 若遇到复杂多参或未知信息（如背包未探明），第一轮 Jev 输出编号调用探测能力（如 `self_inventory`）；
   - 宿主完成信息丰富后生成二级选项列表交由 Jev2 选择；
   - 最终由原生 Chat 模型专注于人物情感与台词输出，实现手脑合一的具身闭环。

---

## 5. 大模型 KV-Cache 命中最优实践：动态提示词的“尾部放置法则” (Prompt Cache Optimization)

### 5.1 缓存击穿的常见陷阱
现代主流 LLM（如 DeepSeek、Gemma、Claude、vLLM/llama.cpp 服务）普遍采用 **KV-Cache 前缀匹配（Prefix Caching）** 技术：
- 只要请求前缀（从首字符开始连续一致的内容）未变，命中部分即可实现 **0 延迟、0 计算量** 秒级复用；
- **致命陷阱**：若将易变的动态信息（如现实时间、实时血量、天气、动态心态、瞬时感知）过早拼接到 System 提示词头部或对话历史前方，**会导致后续所有对话历史和规则的 KV-Cache 彻底失效（全部 Cache Miss）**，大幅增加首字推理延迟（TTFT）与 Token 账单。

### 5.2 提示词布局分层规范（严格自顶向下）
1. **【最高静态前缀（100% 缓存命中区）】**：
   - 全局 Output Rules（不可变规则）；
   - NPC 固定人设（Persona、身世背景）；
   - 基础可用 Action 列表规范（Action Catalog）；
   - 固化长期记忆与永久羁绊（Structured Memory & Permanent Bonds）。
2. **【增量前缀区（单轮追加缓存区）】**：
   - 滚动对话历史（Recent Conversation History，逐轮追加 `user` 与 `assistant` 气泡）。
3. **【动态高频变化区（置于历史之后、当前输入之前）】**：
   - 瞬时感知夹具（`[Perception fixtures]`：视线、周围实体、空间包围盒）；
   - 物理与生理微状态（`[Current turn state]`：饱腹度、当前时间 tick、手持物）；
   - **动态心理状态机输出（`[Current Disposition / 心态锚点]`）**：包含当前心情、好感度阶梯台词倾向、长短节奏软约束。
4. **【最终输入区】**：
   - 玩家当前一轮发言（`[Speaker: Little_Ming ...] ...`）。

---

## 6. 轻量心理投影机设计规范：身心解耦与好感度阶梯 (Mood & Disposition Projection Protocol)

### 6.1 核心原则（剃刀原则与单向投影）
1. **身心正交解耦**：
   - **身体状态机（Jev 快反射）**：只管肌肉、骨骼、物理位移、手持物、背包存取等具身物理行为（输出确定性 Action）；
   - **心理状态机（Chat 自由文本染色）**：只管语气、神态、话风节奏与人设情绪，绝对不产生动作指令。
2. **拒绝状态机地狱与纯随机**：
   - 心理状态不是凭空捏造的复杂双向有限状态机（FSM），也不是无因果抽卡的“精神分裂随机数”；
   - 它是**“客观物理事实（饱腹度/时间作息/手持物） + 刺激词（金钱/食物/调侃） + 好感度底板”**的只读瞬时投影。
3. **信任 LLM 多轮历史润色**：
   - 严格遵循剃刀原则，不引入易死锁、易滞后的人造衰减计数器，依托 LLM 天然具备的历史对话理解能力完成自然情绪承接。

### 6.2 好感度阶梯台词底板（Friendship Base Canvas）
底层好感度数值（0~3）保持原生物理门槛功能不变，心理投影机仅将其映射为 4 档鲜明的人设人际态度底板：
- **Level 0（陌生参拜客）**：冷淡疏离、公事公办，拒人于千里之外，除非涉及重大异变或赛钱；
- **Level 1（面熟参拜客）**：态度随意，习惯性抱怨神社冷清与生活不易，但仍不肯白给；
- **Level 2（常客/朋友）**：说话不客气但无恶意，愿意顺水推舟帮忙，偶尔挖苦调侃；
- **Level 3（深受信赖的挚友/同伴）**：嘴硬心软的傲娇，关键时刻毫不犹豫挺身而出，默许对方在神社常驻打地铺。

### 6.3 表达节奏与字数控制（软约束）
- **遵循气泡上限**：严格遵守原生 80 字安全上限（防气泡破裂与 `%%ACT%%` 截断）；
- **心理机控制下限与形态**：
  - 【困倦/摸鱼】：约束为极其简短、断句，1 句话内打发对方；
  - 【财迷/算计】：约束为语速加快、盘算交换条件、多句追问。
