# CreatureChat 现存 Jev-Chat 双轨 LLM 请求循环与时序流转规范

本文档系统性梳理并冻结当前整合包脚本库（`kubejs/server_scripts`）中，**Jev 快反射意图引擎（`creaturechat_jev_intent_engine.js`）** 与 **CreatureChat 模组原生 Chat 对话流** 共同构成的双轨 LLM 请求循环（Dual-Track Request Cycle）、数据流转时序、夹具交接点及异常降级机制。

---

## 1. 架构动机与核心痛点破局

在传统的单一大模型驱动模式中，NPC 存在严重的**“因果倒置”**与**“动作时延撕裂”**：
1. **嘴比身体快**：NPC 必须先等待云端/端侧主大模型完整流式输出或思考生成完台词，末尾带上 `%%ACT%%` 动作信封后，服务端才在几秒钟后迟钝地做出物理动作（例如转头求礼、起立、停止做饭）。
2. **小模型动作/台词双重过载**：端侧极低参数模型（如 1B~4B 级别）在同时承担角色人设扮演与复杂 JSON 动作参数输出时，极易发生格式崩溃、动作标签泄漏到气泡中，或者对主手持物盲目忽略。
3. **感知割裂**：底层物理事实（如玩家手持生牛肉、玩家飞在天上、实体背包装备）难以低延迟地即时转化为身体反应。

为此，当前整合包落地了 **Jev-Chat 双轨协作循环**：
- **Jev 轨（物理身体快思考）**：低参数小模型 / 极速推理路由（~300ms），负责 0.01ms 物理特征提取与离散序号动作决策，**先一步在物理世界中完成身体姿态与动作切换**；
- **Chat 轨（自然角色演员）**：主角色模型（~800ms+），负责承接**“身体已先动”的既成事实**，生成纯净无技术标签的角色沉浸台词。

---

## 2. 端到端双轨请求时序流水线 (Execution Timeline)

```
[玩家输入聊天] 
      │
      ├─────────────────────────────────────────┐
      ▼ (异步并行分发)                           ▼
┌───────────────────────────────┐       ┌───────────────────────────────┐
│ 【轨道 A: Jev 快反射引擎】     │       │ 【轨道 B: CChat 原生主对话流】 │
│ (kubejs: onPlayerSendMessage) │       │ (common: generateMessage)     │
└──────────────┬────────────────┘       └──────────────┬────────────────┘
               │                                       │
      (1) 提取物理与感知快照                           │
      • 主手持物 (getMainHandItem)                     │
      • 背包物品目录 (GiftPool)                        │ (主模型进入网络排队 /
      • 当前活跃状态 (FSM Tag)                         │  开始生成前置思考)
      • 环境夹具 (Fixtures)                            │
               │                                       │
      (2) 动态组装离散序号菜单                         │
      • [0] 保持当前状态 (keep)                        │
      • [1] 推迟/争议 (defer)                          │
      • [2..N] 状态机/背包/全局动作                    │
               │                                       │
      (3) 请求 ACTION_DECISION                         │
      • LLMCore SharedLlmRuntime 路由                  │
      • 本地 LM Studio / 极速小模型回退                │
      • 预期时延 ~100-300ms                            │
               │                                       │
      ┌────────┴────────┐                              │
      ▼                 ▼                              │
 [动作匹配]       [Keep / Defer]                       │
      │                 │                              │
(4a) 身体瞬间动作   (4b) 放弃抢跑                      │
• 退出当前状态     • 保持原状                          │
• 执行动作目标     • 派发回退提示夹具                  │
      │                 │                              │
(5a) 写入先验夹具   (5b) 写入回退夹具                  │
   "[先验事实:已..]"  "[先验事实:未..]"             │
      │                 │                              │
      └────────┬────────┘                              │
               ▼                                       │
        ┌──────────────┐                               │
        │ 物理事实已生效 │ ◀─────────────────────────────┘
        └──────┬───────┘
               │ 
               ▼ (T0 + 300~500ms: Chat 组装尾部感知时吃入夹具)
        ┌──────────────────────────────────────────────┐
        │ ContextBuilder: 组装 RECENT_PERCEPTIONS       │
        │ • 此时必定包含轨道 A 注入的 jev_fact_ 夹具  │
        │ • 位于 CHAT_HISTORY 之后，KV-Cache 零损耗    │
        └──────────────────────┬───────────────────────┘
                               │
                               ▼
        ┌──────────────────────────────────────────────┐
        │ 主 Chat 模型吐出沉浸台词                      │
        │ • 依据既成事实自然承接，言行物理一致        │
        │ • 玩家端看到气泡，动作早已就位              │
        └──────────────────────────────────────────────┘
```

---

## 3. 核心机制与状态机流转契约

### 3.1 离散序号动作菜单契约 (Discrete Action Menu)
为降低小模型的生成崩溃率，Jev 提示词采用**绝对离散序号选择制**，禁止模型生成任意非数字文本：
- `[0] keep`：保持当前状态。无需身体动作，属于普通闲聊、催促或玩家输入与动作无关。
- `[1] defer`：推迟/争议。意图不明确、调侃恶搞、或需要 NPC 先在对话中表明态度。
- `[2..N] action/transition`：具体物理动作（如收放背包物品 `STOW_ITEM`/`HOLD_ITEM`、做饭状态转移 `exit:REQUEST_GIFT`、就座 `SIT_DOWN`、跟随 `FOLLOW` 等）。

### 3.2 先验事实夹具交接 (Fixture Handoff Protocol)
Jev 裁决完成后的动作与状态结果，通过 `KubeJSEventHelper.emitPerceptionFixture` 注入目标 NPC 的短期感知夹具中：
- **Producer**：`cchat:jev_pipeline`
- **Fixture ID**：`jev_fact_${npcId}`
- **TTL**：15,000 ms（短期自失效，避免污染后续长期对话）
- **注入时机**：严格抢在主 Chat 模型的提示词组装完成之前。

#### 夹具内容分类：
1. **成功抢跑分支**：
   ```text
   [先验事实：听到玩家的话，你下意识做出了动作：{chosenOption.label}，请在此基础上自然对话回复。]
   ```
2. **保持/推迟分支（Keep / Defer）**：
   在 Jev1 判定为闲聊保持 `[0] keep` 或意图推迟 `[1] defer` 时，**完全不发射任何先验事实夹具，亦不干预通用 Chat 提示词**。通用 Chat 保持原汁原味的角色扮演对话通道。

### 3.3 状态机正交生命周期 (Orthogonal FSM Lifecycle)
在 `cchatFSM` 中，实体状态与动作完全解耦为两步原子操作：
1. `exitCurrentState(entity)`：退出当前实体身上所有的长周期活动状态（如做饭 `cchat_reimu_cooking`、喝茶就座 `cchat_reimu_sitting`），触发各自绑定的 `onExit` 回调，并停止当前导航路径（`navigation.stop()`）；
2. `enterAction(entity, player, actionId)`：执行目标动作的 `onEnter` 入口逻辑。

---

## 4. 异常处理、时序竞争与降级策略 (Fault Tolerance & Edge Cases)

| 异常情境 | 产生原因 | 系统应对与兜底机制 |
|---|---|---|
| **Jev 推理超时 / 离线** | 本地模型未启动、端口 1234 未响应、超过 `timeoutMs` (1500ms) | Jev 默默捕获异常并退出，不发射任何事实夹具。主 Chat 依赖原生逻辑运行，完全回退到传统 `%%ACT%%` 动作信封模式，**游戏体验不中断**。 |
| **主模型比 Jev 更快响应** | Jev 卡顿或本地响应慢于云端极速主模型 | 主模型提示词未能装配到 `jev_fact_`，按原本物理状态输出。Jev 动作在随后生效，由于 `emitPerceptionFixture` 具备短时 TTL，该动作事实将在下一轮对话中自然平复，不造成脏数据。 |
| **Jev 输出乱码 / 非法序号** | 小模型未遵循单一数字指令，输出了长篇大论 | 序号提取器（`rawDecision.match(/\d+/)`）失败后，自动 fallback 为 `[0] keep`，坚决不误触发破坏性的物理转移。 |
| **重复输入与快点击** | 玩家在 1 秒内连续发送多条聊天 | Jev 内部基于 `entityId` 粒度更新 `jev_fact_${npcId}`，后到的事实夹具直接覆盖旧夹具；底层 FSM 退出与进入均具备状态防御（已在状态中不重复初始化）。 |

---

## 5. 现存脚本与模组版本的接轨规范

1. **模组端（CreatureChat 1.0.0-rc5+）**：
   - 保证 `BEHAVIOR_TOOLS` 中的 `FOLLOW`/`UNFOLLOW` 等内置动作为静态常量暴露，保障主对话的前缀 KV-Cache 稳定性；
   - 尾部感知夹具通道（`emitPerceptionFixture`）必须严格排在 `CHAT_HISTORY` 之后、`CURRENT_FOCUS` 之前，确保 Jev 写入的事实对主模型生效且不破坏前缀缓存。
2. **脚本端（KubeJS）**：
   - `creaturechat_jev_intent_engine.js` 统一接管所有的前置意图探测；
   - 业务脚本（做饭 `creaturechat_reimu_feed_quest.js`、喝茶 `creaturechat_reimu_daily_routine.js`、背包 `creaturechat_backpack_action.js`）只负责通过 `cchatFSM.registerActiveState` 与 `cchatFSM.registerGlobalAction` 声明自己的能力，严禁私自拦截全局聊天消息产生时序冲突。


---

## 6. Prompt KV-Cache 稳定性与反向提示词（粉色大象）治理准则

### 6.1 KV-Cache 命中率与静态前缀设计
现代云端与本地大模型推理服务（如 DeepSeek、vLLM、Ollama 等）普遍深度依赖 **Prompt KV-Cache（上下文前缀缓存）**。
- **系统提示词稳定性**：
  模组原生注册的 `Available actions for this reply:` 与 `%%ACT%%` 规范等属于高度固化的系统静态前缀。随意根据即时交互动态增删或修改提示词（如频繁注销/注册系统级 Action 模板）会直接击穿大模型推理引擎的前缀缓存树，大幅增加 TTFT（首字延迟）并成倍增加云端算力账单。
- **动态事实注入点**：
  所有与当前即时物理世界相关的动态变化，**只能且必须**注入在提示词末尾的 `[Perception fixtures]`（感知事实夹具，如 `cchat:jev_pipeline`、`cchat:self_state`）。大模型在注意力机制的最后几层完成对事实的语义绑定，既保证了前缀 100% 缓存命中，又彻底遵循物理事实。

### 6.2 根绝“粉色大象”反向提示词
在早期的 Prompt 设计中，曾尝试在 `cchat:jev_pipeline` 中注入如下反向约束：
> ❌ *“...你只需进行自然口头台词回复，绝对禁止在 %%ACT%% 中重复调用任何 hold_item 或其他物理动作信封！”*

这种方式在大语言模型注意力机制中会引发经典的**“粉色大象悖论（Don't think of a pink elephant）”**：
1. 提示词中一旦显式提及 `hold_item` 和 `%%ACT%%`，模型的注意力权重反而会被强行聚焦在“动作信封”和“hold_item”相关 Token 上；
2. 导致 Chat 模型在处理长文本或复杂语境时产生强烈幻觉，进而频繁重复调用 `%%ACT%%` 动作信封造成手持冲突。

**正确解法（当前架构标准）**：
1. **完全解耦物理动作信封**：在通用 Chat 模式下，脚本层注销掉背包物理操作（如 `cchat:hold_item`），Chat 模式不再向模型暴露背包动作选项；
2. **纯粹客观感知事实夹具**：`cchat:jev_pipeline` 仅以第三人称/既成事实描述客观现实：
   > ✔ *“[先验事实：听到玩家的话，你下意识做出了身体动作并转过身：从背包拿出【附魔书 [minecraft:loyalty 2 (忠诚 II)]】拿在手上展示。该动作已在现实中自然发生，请完全根据该事实与玩家进行自然的口头对话回复。]”*
3. **模型思考完全自愈**：从大模型日志（ENTRY 25）中可见，DeepSeek 等具备良好常识推理的模型在观察到该感知事实后，其内部思维链（Chain of Thought）自然得出：
   > *“The prior action already happened: I took out 附魔书 [loyalty 2]. So I should respond naturally. Should I emit an action? The item is already in hand per the fixture. No new action needed really... So reply only, no ACT envelope.”*
   从而输出纯粹、自然且富有灵气角色个性的台词回复，完全不需要任何负面指令干预！


---

## 7. 公共喊话/点名公聊（Public Addressed）与私聊事件统一基底 (1.0.0-rc6)

### 7.1 架构断点与修复
在 1.0.0-rc5 之前，系统对两种玩家交互采用了割裂的双轨事件模型：
- **直接私聊（DIRECT_CHAT）**：调用 `addMessage()` 同步落盘至 `previousMessages` 主轨，并在落盘过程中抛出 `PlayerSendMessageEvent`；
- **公屏喊话点名（PUBLIC_ADDRESSED）**：为避免公聊废话污染 NPC 对话主轨，采取“回复成功后原子落盘（`appendCompletedPublicExchange`）”策略。然而，由于将 `PlayerSendMessageEvent` 与 `addMessage()` 强耦合，导致公屏点名直接跳过了该事件，Jev 体系完全无法感知到公聊点名。

### 7.2 统一抽象基底（1.0.0-rc6 改进）
在 1.0.0-rc6 中，解耦了**输入意图事件**与**存储落盘**：
1. **统一入口抽象**：无论直接私聊还是公屏点名喊话（`generationType == PromptGenerationType.PUBLIC_ADDRESSED`），在进入 LLM 生成前均统一触发 `PlayerSendMessageEvent`；
2. **渠道元数据对称性**：在 `PlayerSendMessageEvent` 中新增 `isPublicSpeech()` 与 `isDirectChat()` 方法，与 `PlayerReceiveMessageEvent` 形成对称的渠道识别 API；
3. **零副作用与即时感知**：公屏点名保持原子落盘特性的同时，赋予了 Jev 完整的 0.01ms 即时物理感知、感官快照（`getSensorySnapshot()`）及先验事实夹具（`cchat:jev_pipeline`）注入能力。
