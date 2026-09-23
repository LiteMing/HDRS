# Agent Rules

1. 不要把反编译文件乱放，看完就删掉
2. 更新模组时候旧模组放进 mods/backup，而不是其他任何地方
3. Forge 整合包可以直接替换 mods 中的目标模组；替换不会影响已经运行中的游戏实例。替换时仍须只操作目标 JAR，并将旧 JAR 放入 mods/backup。
4. **Action 与实体 AI 脚本开发经验**：
   - 不能单靠肉眼观察实体表现做猜测，必须建立代码级的侦测与诊断层（如 `/reimumotion` 输出实体的 Navigation 类型、MoveControl 类型、当前运行中的 Goal 列表及 flags、DeltaMovement 向量）。
   - 原生或第三方模组实体（如 Youkai Homecoming）注册的传统 AI Goal（例如 `WaterAvoidingRandomStrollGoal[MOVE]`）具有极高的执行优先级。在自定义 Action / 伴飞控制接管期间，如果不显式屏蔽原生 `Goal$Flag.MOVE` 锁或调用 `disableControlFlag(GoalFlag.MOVE)`，原生闲逛 Goal 会强行打断 Navigation 寻路并阻断飞行位移。
   - 跨维度跟随与关卡卸载防护：第三方关卡模组（如 Dynamic Stage）在卸载区域时会清除所有非玩家实体（`discardNonPlayers`），随从实体的跨维度必须在玩家切换维度事件中即时通过指令（`execute in ... run tp`）拉取跟随，并建立落单超时的回城 Fallback 保护机制。
