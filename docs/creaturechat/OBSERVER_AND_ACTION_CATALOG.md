> 2026-11-07 dev+9 空间判定撤回版已部署：两份空间脚本已删除，普通请求期 observer 与其他感知保留。2026-11-07 19:24:20 +08:00 确认游戏已退出后完成修订 JAR 替换及 SHA-256 回读（`cab3c37780b38d719e89559caf084658cfff47f9b7a200aded3c3cb970a48bee`），旧件归档到 `mods/backup`；未代启动，加载／实机待验收。下方 dev+7 部署信息仅为历史记录。

# CreatureChat 内置与脚本级 Observer / Resolver 感知探测器 & Action 动作总目录

> 2026-10-24 YH 切磋接线更新：creaturechat_yh_spar_duel.js 已替换为显式启用的可选原生战斗适配，磁盘替换完成，待 /reload 加载。切磋入口使用已有核心 SPAR / UNSPAR，不再提供旧的独立 yh:spar / yh:unspar。胜负事件通过 CreatureChatEvents.onExternalEvent 进入 settlePlayerSpar；目标容器按本次对手 UUID 精确释放，统一解除核心 SPAR 状态并触发一次战后回应。旧故事中的 yh 扩展动作须迁移，不同时启用旧脚本。

> **版本基线**：CreatureChat `1.0.0-rc5` / 整合包 `归家之梦ReSt`  
> **维护规则**：本文档持续记录并跟踪由 **模组 Java 代码内置（Built-in）** 以及 **整合包脚本层（KubeJS Server Scripts）动态扩展** 的所有 Observer（常规感知探测器）、Resolver（只读调查探测器）、Action（动作）与 FSM 状态机转移。

---

## 1. 核心概念辨析：查看背包到底是 Observer / Resolver 还是 Action？

这是智能体决策链条中最容易混淆的边界：

| 范畴 | 职责定义 | 是否改变物理世界 | 实例 |
|---|---|---|---|
| **Observer / Resolver**<br>*(感知与调查)* | **“睁眼看/脑中盘点”**。<br>负责在物理世界中进行只读采样，生成结构化的事实夹具（`PerceptionFixture`），供大模型作为对话或决策的前提依据。 | **否（纯只读、零副作用）** | **查看背包 (`cchat:self_inventory`)**、注视目标、探测周围方块与实体。 |
| **Action**<br>*(物理动作)* | **“动手做/身体物理执行”**。<br>负责改变 Minecraft 物理世界中的实体状态、背包槽位、坐标位移或社交关系。 | **是（有物理副作用）** | **掏出物品 (`HOLD_ITEM`)**、**收回物品 (`STOW_ITEM`)**、**赠送物品 (`GIVE_GIFT`)**、**跟随 (`FOLLOW`)**。 |

### 典型端到端协作流：
```text
玩家发问：“灵梦，你包里还有御守吗？”
   │
   ▼
【1. Resolver 深度调查阶段】:
调用 cchat:self_inventory (只读盘点背包) ──> 产出事实夹具: [包内有 1 个御守 (reimu_charm)]
   │
   ▼
【2. Action 物理决策阶段】:
根据事实决策 ──> 执行动作: HOLD_ITEM (将御守从背包取出，拿在主手展示给玩家)
   │
   ▼
【3. Chat 角色台词阶段】:
承接手持既成事实 ──> 自然回复：“诺，还真剩最后一个，给你看看。”
```

---

## 2. Observer 感知探测器与 Resolver 只读调查器总目录

### 2.1 模组 Java 内置 常规 Observers (`cchat:*`)
由 `BuiltInPerceptionObservers` 在服务端上下文启动时幂等注册，所属 Owner 为 `cchat`。在每轮对话或场景扫描时周期性采样。

| 标识符 (ID) | 实现类 | 感知维度与输出事实 (Payload) | 作用与时机 |
|---|---|---|---|
| `cchat:self_state` | `SelfStateObserver` | 实体生理状态：生命值、饥饿度、姿态（站/坐/潜行）、主副手手持物、装备、药水效果。 | 每轮对话前置刷新 |
| `cchat:npc_local_scene` | `LocalSpatialObserver` | NPC 局部物理空间：脚下方块、材质、光照等级、空气流通度、露天状态、天气与时间。 | 每轮对话前置刷新 |
| `cchat:vision` | `VisionObserver` | 视觉视线与射线检测：目标玩家与 NPC 的视线交叠、视线内可见的关键掉落物与特定方块。 | 每轮对话前置刷新 |
| `cchat:nearby_visible_entities` | `NearbyEntityObserver` | 视野内附近实体拓扑：友好动物、村民、敌对怪物及其相对坐标与威胁距离。 | 每轮对话前置刷新 |
| `cchat:npc_local_far` | `FarFieldObserver` | 宏观远景地貌：当前生物群系、附近大型结构（村庄、神庙、遗迹）与地平线方位。 | 宏观场景刷新 |
| `cchat:remembered_places_nearby` | `RememberedPlacesObserver` | 记忆地点拓扑：玩家或 NPC 预先命名的关键地标（坐标记忆锚点）。 | 对话/寻路引用 |
| `cchat:hearing` | `HearingObserver` | 听觉声学事件：方块破坏声、爆炸声、战斗碰撞声、玩家脚步声。 | 实时声学缓冲 |
| `cchat:look_at_target` | `LookAtTargetObserver` | 头部注视聚焦：当前 NPC 正在凝视的实体或方块目标。 | 动态交互跟踪 |

### 2.2 DeepTurn 专属只读调查器 (`Resolvers`)
专用于 `DeepTurnPipeline` 的只读调查器（`READ_ONLY_ALLOWLIST`），用于在产生认知盲区时被静默拉起调查：

| 标识符 (ID) | 归属实现 | 调查内容与产出证据 (Evidence) | 作用场景 |
|---|---|---|---|
| **`cchat:self_inventory`**<br>*(查看背包)* | `SelfInventoryResolver`<br>(模组内置) | **实体背包只读盘点**：统计实体背包内所有道具 ID、Display Name、堆叠数量与 NBT 关键标签。 | **DeepTurn 深度调查背包**、Jev 快速盘点持有物与礼物池。 |

### 2.3 脚本层注册与发射的动态感知夹具 (`kubejs`)

> 脚本层的生产者 / 面板按钮 / 扩展动作逐条清单（含注册脚本、门禁、TTL）见
> [CChat_SCRIPT_LIBRARY_INVENTORY.md](file:///D:/.Minecraft/mchxx/.minecraft/versions/归家之梦ReSt/docs/creaturechat/CChat_SCRIPT_LIBRARY_INVENTORY.md) 第 4 节。

| 标识符 (ID) | 发射源脚本 | 注入方式与数据内容 | 作用与生命周期 |
|---|---|---|---|
| `cchat:jev_pipeline`<br>`jev_fact_${npcId}` | `creaturechat_jev_intent_engine.js` | Jev 快反射引擎决策后发射的**先验既成事实夹具**（已做出的物理动作或原地待命）。 | **TTL 60,000ms** 抢跑写入，主模型提示词尾部吃入，消灭嘴比身体快。 |
| `cchat:jev_deepturn_pipeline` | `creaturechat_jev_intent_engine.js` | DeepTurn 只读调查证据夹具。 | TTL 60,000ms |
| `cchat:reimu_activity` | `creaturechat_reimu_feed_quest.js` | 灵梦活动事实：正在烹饪的菜名/进食进度、刚吃饱、桌前没吃的、刚坐下休息等。 | **TTL 180,000ms**，`global.reimuActivity.record()` 写入 |
| `cchat:seat_scan` | `creaturechat_tea_action.js` | 玩家发言时扫描 10 格座位候选（chair>tatami>stairs）并用 ≤180 字符摘要回灌。 | TTL 60,000ms，随发言刷新 |
| `cchat:promise_task`（别名 `cchat:reimu_promise`） | `creaturechat_reimu_promise_task.js` | 承诺任务契约与候选目标目录。 | TTL 600,000ms |
| `cchat:script` | `KubeJSEventHelper.triggerActorChat` | 脚本层通用一次性先验事实（`priorFact`）。 | 随单次脚本对话即时注入，TTL 60,000ms |


---

## 3. Action 动作总目录 (Physical & Extension Actions)

### 3.1 模组 Java 内置 Actions (`ActionCatalog`)

| 动作 ID | 参数类型 (`argumentKind`) | 动作行为说明 | 模型终端信封示例 |
|---|---|---|---|
| `FOLLOW` | `NONE` | 开始伴随跟随指定玩家。 | `{"id":"FOLLOW"}` |
| `UNFOLLOW` | `NONE` | 停止跟随玩家，原地恢复自主待命。 | `{"id":"UNFOLLOW"}` |
| `FLEE` | `NONE` | 惊恐远离/逃离该玩家。 | `{"id":"FLEE"}` |
| `UNFLEE` | `NONE` | 停止逃跑。 | `{"id":"UNFLEE"}` |
| `ATTACK` | `NONE` | 对目标玩家发动敌对攻击。 | `{"id":"ATTACK"}` |
| `PROTECT` | `NONE` | 保护该玩家（攻击任何威胁该玩家的生物）。 | `{"id":"PROTECT"}` |
| `UNPROTECT` | `NONE` | 停止保护玩家。 | `{"id":"UNPROTECT"}` |
| `SPAR` | `NONE` | 发起友好切磋比试。 | `{"id":"SPAR"}` |
| `UNSPAR` | `NONE` | 结束切磋。 | `{"id":"UNSPAR"}` |
| `FRIENDSHIP` | `INTEGER` (0~100) | 调整与该玩家的绝对好感度等级。 | `{"id":"FRIENDSHIP","argument":3}` |
| `REQUEST_GIFT` | `NONE` | 主动邀请玩家展示/赠送物品（拉起礼物呈递界面）。 | `{"id":"REQUEST_GIFT"}` |
| `GIVE_GIFT` | `STRING` (`pool[:keyword]`) | 从 NPC 专属礼物池中取出一件物品回赠给玩家。 | `{"id":"GIVE_GIFT","argument":"food:tea"}` |
| `APPROVE_GIFT` | `NONE` | 终审同意收下玩家呈递的礼物。 | `{"id":"APPROVE_GIFT"}` |
| `DENY_GIFT` | `NONE` | 终审拒绝玩家呈递的物品。 | `{"id":"DENY_GIFT"}` |
| `WANT_ITEM` | `NONE` | 表达对玩家展示道具的强烈渴望。 | `{"id":"WANT_ITEM"}` |
| `REMEMBER_POSITION` | `STRING` (`name`) | 记忆并记录当前脚下坐标为命名地点。 | `{"id":"REMEMBER_POSITION","argument":"home"}` |
| `GOTO_POSITION` | `STRING` (`name`) | 实体自主寻路前往已命名的地点。 | `{"id":"GOTO_POSITION","argument":"home"}` |
| `GOTO_POSITION_LEAD` | `STRING` (`name`) | 实体引导并带路玩家前往已命名的地点。 | `{"id":"GOTO_POSITION_LEAD","argument":"home"}` |
| `NICKNAME` | `STRING` (`name`) | 为玩家或实体自身赋予昵称。 | `{"id":"NICKNAME","argument":"灵梦"}` |
| `NPC_TALK` | `STRING` (`target=..;topic=..`) | Solicit 主动向附近的另一名 NPC 发起对话。 | `{"id":"NPC_TALK","argument":"target=Marisa;topic=magic"}` |
| `DECLINE_ITEM` *(已废弃)* | `NONE` | *@Deprecated(1.0.0-rc5)* 由 `DENY_GIFT` 统一接管。 | - |
| `EAGERNESS` *(已废弃)* | `INTEGER` | *@Deprecated(1.0.0-rc5)* 模型意愿由客观生理系统接管。 | - |

---

### 3.2 脚本层注册的全局动作与状态机 (FSM Actions & States)

由 `creaturechat_jev_intent_engine.js` 统一调度（小模型 Jev 的动作菜单，**不是**主 Chat 的 `%%ACT%%` 信封；两者命名只差命名空间前缀，消费方不同，详见脚本库清册第 0 节）：

#### A. 背包道具物理操作动作 (Physical Inventory Actions)
- **`HOLD_ITEM`**（取出手持）：从 NPC 虚拟背包中取出一件物品放入主手手持展示（改变实体手持物槽位）。
- **`STOW_ITEM`**（收回背包）：将实体主手当前持有的物品安全放回虚拟背包（清空主手槽位）。

#### B. 活跃互斥长周期状态 (Active States)
| 状态 Tag | 占据资源 / 物理姿态 | 允许的转移 (Transitions) | 互斥约束 |
|---|---|---|---|
| `cchat_reimu_cooking` | 手持炊具（锅/勺），在灶台附近移动并烹饪。 | `exit:REQUEST_GIFT`、`exit:FOLLOW`、`exit:SIT_DOWN`、`exit:none` | 正在做饭时不可就座，不可直接喝茶；`onExit` 调 `global.reimuFeed.stop` |
| `cchat_reimu_sitting` | 坐在椅子方块/座鞍上，物理速度置零。 | `exit:PROTECT`、`exit:FOLLOW`、`exit:REQUEST_GIFT`、`exit:none` | 正在就座时不可原地做饭，不可随意漫游；`onExit` `stopRiding` |

#### C. 姿态与控制动作 (Posture & Control Actions)
- **`SIT_DOWN`**：转 `global.reimuTea.sitDown`（**当前为待办空转**，实际生效路径是扩展动作 `cchat:sit_down`，见脚本库清册坑位 #3）。
- **`STAND_UP`**：转 `global.reimuTea.standUp`（同上）。
- **`STAND_STILL`**：清除当前导航寻路，原地停步驻留。
- **`FOLLOW` / `UNFOLLOW` / `PROTECT` / `UNPROTECT` / `SPAR` / `UNSPAR` / `FLEE` / `UNFLEE` / `REQUEST_GIFT`**：转发模组行为系统或拉起礼物呈递界面。

### 3.3 脚本层 LLM 扩展动作 (`registerExtensionAction`，主 Chat `%%ACT%%` 信封)

| 动作 | 参数类型 | 注册脚本 | 说明 |
|---|---|---|---|
| `cchat:commit_task` | `STRING`（JSON `{candidateToken, target, quantity, fulfillment}`） | `creaturechat_reimu_promise_task.js` | `candidateToken` 必须来自本轮 `cchat:promise_target_catalog` |
| `cchat:sit_down` | `STRING`（`"A"`~`"F"` / `"NONE"`） | `creaturechat_tea_action.js` | 走 10 格座位扫描；`NONE` 为就地坐下 |
| `cchat:stand_up` | `NONE` | `creaturechat_tea_action.js` | 从座鞍/座椅起立 |
| `cchat:stand_still` | `NONE` | `creaturechat_tea_action.js` | 原地驻留停止游走 |
| `ysm:apply_presentation` | `STRING`（YSM 预设 ID） | `creaturechat_ysm_presentation.js` | 只列当前模型可用预设 |

> 另有 11 个面向**玩家点击**的互动面板按钮（`registerCustomInteraction` / `registerCustomDropdown`），与上述模型动作是两套独立注册面，清单位置见脚本库清册 4.1。

---

## 4. 模组与脚本协作演进指引 (1.0.0-rc5 增强)

在 `1.0.0-rc5` 中，模组端新增了用于无缝打通 **`Jev -> DeepTurn (Resolver) -> Chat`** 的 Java/KubeJS 桥接接口：
```javascript
// 1. 脚本端主动为 NPC 装填一次性 DeepTurn 深度调查思考（自动调用 cchat:self_inventory 等只读解析器）
KubeJSEventHelper.armDeepThinkOnce(entityId);

// 2. 检查实体当前是否处于 DeepTurn 预装填状态
let isDeep = KubeJSEventHelper.isDeepThinkArmed(entityId);

// 3. 在触发 Actor 对话时直接显式指定 deepTurn = true
KubeJSEventHelper.triggerActorChat(player, entityId, playerMessage, priorFact, true, (spokenText) => {
    // 沉浸对话回调
});
```

---

## 5. Jev-Chat-DeepTurn 完整智能闭环架构与反悔机制 (Jev1 -> Jev1.5 -> DeepTurn -> Jev2 -> Chat -> Jev3)

### 5.1 架构图解：反射、审思与动作反悔三级闭环

在现实具身智能中，“下意识反应”与“高级心智决策”往往存在时间差与认知差。为解决**小模型（Jev/端侧）决策快但缺乏全局心智**，以及**大模型（Chat）思考全面但 Tool-Calling 容易污染台词注意力**的问题，整合包建立了三级双轨闭环：

```mermaid
sequenceDiagram
    autonumber
    actor Player as 玩家
    participant Jev1 as Jev1 (Pre-Reflex 快速反射)
    participant Jev15 as Jev1.5 (Resolver 调查选择)
    participant DeepTurn as DeepTurn (只读解析器 cchat:self_inventory)
    participant Jev2 as Jev2 (具身动作终审)
    participant World as Minecraft 物理世界
    participant Chat as 主 Chat (慢想大心智 / 纯台词)
    participant Jev3 as Jev3 (Post-Speech 语义反悔裁决)

    Player->>Jev1: "灵梦，看看你背包里有没有锋利5的附魔书，拿出来吧"
    Jev1->>Jev15: 意图判定为 [2] 深度调查 (investigate)
    Jev15->>DeepTurn: 离散选中 [0] cchat:self_inventory 查包
    DeepTurn-->>Jev2: 返回证据：槽位 1 存在 1x 附魔书 [minecraft:sharpness 5 (锋利 V)]
    Note over Jev2: Jev2 终审：执行动作拿出附魔书<br/>若手上有其他物品自动先收回
    Jev2->>World: 物理动作：STOW_ITEM (旧物收回) + HOLD_ITEM (附魔书拿在主手)
    Jev2->>Chat: 注入先验事实 Fixture：[已核实证据并拿出附魔书]
    
    Note over Chat: 慢思考展开（审视好感度与历史）<br/>"好感度过低，且刚才玩家惹过我！"<br/>大模型专心吐出自然语言台词：<br/>"等等……我凭什么要拿给你看啊？想白拿？！"
    Chat->>Player: 台词演出（零格式标签，零注意力污染）
    Chat->>Jev3: onPlayerReceiveMessage 事件捕获台词纯文本
    
    Note over Jev3: 后验对齐分类（0ms~50ms 极速推理）：<br/>NPC 手持附魔书，但台词表达了[反悔/拒绝/警惕]！
    Jev3->>World: 动作修正：STOW_ITEM (瞬间将附魔书重新收回背包！)
```

### 5.2 各层级职责与注意力分配原则

| 模块阶段 | 角色定位 | 模型规格建议 | 注意力/Token 开销 | 核心职责 |
|---|---|---|---|---|
| **Jev1** | 快速下意识反射 | 0.5B ~ 1.5B | 极低（输入前向极短，单数字输出） | 毫秒级拦截玩家对话，区分“维持闲聊 [0]”、“意图不明 [1]”、“深度调查 [2]”或直接身体反应 |
| **Jev1.5** | 感知器选择器 | 规则 / 0.5B | 极微量 | 在决定调查后，从可用 Resolver 列表中选择具体目标（如 `cchat:self_inventory`） |
| **DeepTurn** | 只读解析执行 | 零模型调用 (纯 Java/MC) | 0 Token | 同步调用 `invokeResolver`，获取 100% 真实的只读物理世界/背包数据与附魔元数据 |
| **Jev2** | 具身动作终审 | 1.5B ~ 3B | 低（离散菜单单数字） | 结合 DeepTurn 查实的事实与当前手持，裁决第一身体动作（如安全换手拿出道具） |
| **主 Chat** | 角色台词与大心智 | 14B ~ 70B (大参数) | **100% 专注剧情与情感（零指令税）** | 读取 Jev 先验事实，根据全部记忆与好感度发挥纯正角色扮演台词，**禁止输出任何 `%%ACT%%` 或系统指令** |
| **Jev3** | 台词后验对齐修正器 | 0.5B ~ 1.5B (分类器) | 极低（输入台词，输出 0 或 1） | 监听台词文本，若发现 NPC 嘴上反悔/拒绝/嘲讽，而手上还拿着东西，毫秒级将东西塞回背包，形成生物级的“下意识顺手拿出来，回过神立刻反悔收回”生动表现！ |


---

## 6. 实测实录验证：以博丽灵梦“深夜看附魔书”端到端闭环为例

在最新运行日志（ENTRY 25）中，完整验证了本架构对长上下文与错综复杂历史对话的抗压能力：

### 6.1 玩家交互场景输入
- **时间环境**：Day 2 20:28 深夜（刚刚向灵梦道过晚安之后）。
- **玩家意图**：“不看到那个附魔书我会睡不着，你拿出来吧”。

### 6.2 Jev-Chat 执行流拆解
1. **Jev1 快速意图识别**：识别出玩家要求查看背包中附魔书的强烈需求。
2. **DeepTurn (cchat:self_inventory)**：同步查点博丽灵梦当前的 60 件礼物背包，精确定位到附魔书 `minecraft:enchanted_book [loyalty 2]`。
3. **Jev2 动作终审执行**：
   - 将原手持物收回，并在 Minecraft 物理世界中将 `忠诚 II 附魔书` 取出并拿在主手上；
   - 装配事实夹具 `cchat:jev_pipeline`，明确指出动作已发生。
4. **Chat 模型的原生推理与台词演绎**：
   - 尽管系统提示词前缀中仍保有全局通用的 `%%ACT%%` 规范，但在感知夹具的客观引导下，模型思维链自洽推理：
     > *“The prior action already happened: I took out 附魔书 [loyalty 2]. So I should respond naturally. Should I emit an action? The item is already in hand per the fixture. No new action needed really... reply only, no ACT envelope.”*
   - 最终输出充满博丽灵梦“傲娇、懒散、刀子嘴豆腐心”特性的高质量台词：
     > *“真是的，看都拿出来了，还要我举到灯底下不成？喏——忠诚 II，不是锋利那把，半夜翻错了别怪我。看完了就赶紧睡，再看明天我改收参观费。”*
   - 彻底避免了动作信封二次轰炸与幻觉，证实了“前缀 KV-Cache 保持稳定 + 尾部感知夹具客观事实注入”架构的健壮性。


2026-10-12：OYSM HCD 0.5.0 / YH HCDRS 0.35.0 将模型绑定、preset 应用、动画/参数请求和 owner 清理统一到 OYSM。World Director 使用 entity.ysm 事实与 ysm_presets 目录，适用于任意绑定模型的实体。CChat Java 不变；旧通用脚本入口已删除，persona 注入仍保持关闭。
