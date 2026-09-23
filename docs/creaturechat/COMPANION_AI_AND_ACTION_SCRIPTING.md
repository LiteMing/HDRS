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
