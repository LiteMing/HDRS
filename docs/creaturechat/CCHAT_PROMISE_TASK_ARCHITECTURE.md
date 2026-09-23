# CChat 承诺任务脚本边界

这份说明把 CreatureChat 的脚本架构约束落到整合包中的承诺任务。它是脚本维护指南，
不是新的运行时协议；API 形状以当前安装版 `CreatureChatEvents` 为准。

## 核心分工

- NPC 是 agent。模型负责理解玩家意图、决定是否承诺，并用角色化对白说明决定。
- `cchat:commit_task` 是**结构化提案**，不是自然语言路由。执行层重新校验 NPC、玩家、
  causal root、候选集、数量、距离、期限和当前任务后才写世界。
- Resolver 只读。
  - `cchat:promise_target_catalog`（`craft_target_catalog` 为别名）：首轮检索（FIRST_ROUND_INDEX），读取当前 NPC/工作区上下文的高频与附近候选目标。
  - `cchat:query_recipe`：按需调用检索（ON_DEMAND），支持通过中文/英文或物品 ID 模糊与部分关键词匹配（Partial Match），返回对应配方材料构成、所需工坊（Processor），并在合法 NPC×玩家上下文同步签发带有 TTL 的 `candidateToken`，使 LLM 能直接连通 `commit_task`。
- 任务 worker 是唯一的跨 tick owner。它保存 `taskId`/玩家 UUID/目标 kind/key/阶段/期限，
  每个终态只提交一次；不保存 Entity、World 或 callback 引用。
- FTB Quests 只是可选的进度展示桥。它不可用时本地任务仍然完成；本地任务也不会把 FTB
  GUI 的状态当成执行依据。
- FTB 的材料子任务和最终交付分别用持久标记幂等完成；掉线、重载或重复 tick 不会重复
  发放或把 GUI 进度当作本地执行条件。
- 任务状态变化只写入带 `playerId` 的结构化 fixture，并通过
  `requestNpcReactionFromFixture` 回到正常 CChat 回合。脚本不直接发布中文、英文或其他
  服务器默认语言的进度台词；玩家语言、角色口吻和可见 audience 由 CChat 请求上下文决定。

## 严格禁止

- 用中文、英文、别名表、字符串搜索、正则或最近一条聊天来猜测玩家是否要任务；脚本中
  对注册表 ID、处理器能力和候选 token 的精确集合校验不属于语言路由。
- 用模型提供的坐标/UUID/显示名直接寻路或取物；目标必须属于当前 NPC×玩家×脚本代次的
  有效候选集。
- 在 resolver 中写任务、发奖励、调用 LLM、加载区块或做无界世界扫描。
- 用对白“答应了”替代 action；没有有效 action 就没有承诺任务，失败通过角色化状态对白
  说明，而不是默默执行。初始 action 的范围、候选或能力校验失败时，同样只发结构化
  `promise_task_proposal/REJECTED` fixture，交给 CChat 生成自然回退，不由脚本拼接一句固定对白。
- 用脚本拼接目标名称、材料名称或失败句子作为玩家可见对白；这些内容只能作为结构化事实
  交给 CChat 自然反应路径。
- 如果模型只说“我答应了”却没有提交有效 `commit_task`，执行层不会猜测或补建任务；
  这条 fail-closed 边界避免把任意聊天误变成世界副作用。任务一旦受理，后续断点才由
  持久 FSM 和结构化失败事件兜底。

## 承诺链条

```text
自然对白 + commit_task(candidateToken, target.kind/key, quantity, fulfillment)
  -> 校验并建立持久任务
  -> 前往当前角色适配器提供的工作区
  -> 检查现成目标
  -> 读取真实配方/处理器并核对 NPC/容器/玩家材料
  -> 材料不足时建立可选 FTB 收集展示
  -> 材料齐全后占用容器并等待真实产物
  -> 拿在主手，靠近玩家后丢出
  -> 一次性完成；导航、容器、玩家离线、超时都进入明确失败终态
```

## 与语言和任务内容无关的契约

模型只负责两件事：理解玩家是否真的希望 NPC 作出承诺，以及从本轮 resolver 候选中选择
一个 `target.kind/key`、数量和 `fulfillment`（`obtain`、`craft` 或 `obtain_or_craft`）。
任何自然语言物品名称、中文、英语、日语或玩家自定义叫法都不进入脚本路由；它们必须先
由模型映射为候选集合中的真实协议目标。脚本也不会从 `label`、聊天记录或关键词反推目标。

候选和 action 的最小形状如下；`key` 是不随语言变化的注册表键，`label` 只用于模型
理解，不具备执行权限：

```json
{
  "candidateToken": "本轮短期 token",
  "target": {"kind": "item", "key": "namespace:item"},
  "quantity": 1,
  "fulfillment": "obtain_or_craft"
}
```

候选 token 绑定 NPC、玩家、请求因果根和脚本代次，并有 TTL；reload、跨玩家、过期或
未在候选集合里的目标都会 fail-closed。这样同一套承诺协议可以处理不同语言的同一
物品，也可以让适配器增加新的目标种类，而不需要把文本塞回脚本。

任务账本使用稳定字段：

```json
{
  "taskId": "一次性实例 UUID",
  "completionKey": "跨重试幂等键",
  "playerId": "精确玩家 UUID",
  "target": {"kind": "item", "key": "namespace:item", "quantity": 1, "fulfillment": "obtain_or_craft"},
  "stage": "going_worksite | waiting_materials | processing | going_player | reward_pending",
  "required": [{"itemId": "namespace:material", "count": 1}]
}
```

`quantity > 1` 不会把一次配方结果伪装成多份：处理器按批次生产，真实产物先进入 NPC
受控库存，达到数量后才进入交付阶段。

当前 item 目标通过一个有界 adapter 表提供灵梦的工作区适配器和 Farmers Delight 烹饪
锅执行器。它们是可替换的 adapter：新增另一名 NPC、另一种工作区或另一类任务时，只增加
候选/配方投影和执行器，不增加某种语言、食物或角色的文本触发器。对暂不支持的目标种类
或配方类型，任务会以结构化失败原因终止并发出结构化失败事实，不会假装执行。适配器
声明 `entityTypeId`、服务端位置键 `locationKey`、语义角色 `worksiteRole`、支持的
`targetKinds`，以及每个处理器的 `id/setup/harvest` 能力；非 item 目标还必须声明
`targetHandlers[kind]` 的 `catalog/start/tick` 能力，否则会在提案阶段拒绝。其他脚本可通过
`global.cchatPromiseTasks.registerAdapter(adapter)` 注册适配器。

当前实现通过 `global.cchatPromiseTasks` 暴露窄的
`start/get/isBusy/getLastResult/registerAdapter` facade；`global.reimuPromiseTasks`
只是日常作息兼容别名，不是另一份任务状态。“饭团”只是 `item` 候选的一次实例，
不是控制器中的特殊分支。

## 任务事件与本地化

`ACCEPTED`、`EXISTING_TARGET_FOUND`、`MATERIALS_REQUIRED`、`PROCESSING_STARTED`、
`BATCH_READY`、`OUTPUT_READY`、`DELIVERED` 和 `FAILED` 是稳定事件码。事件 fixture 只包含 `taskId`、
`playerId`、`targetKind`、`targetKey`、数量、材料和失败原因码（放在有界 `payload` 中）；CChat 收到 fixture 后按该玩家的语言
和 NPC persona 生成自然对白。fixture 是短期证据，任务账本才是执行真源；反应请求失败
不会伪造一条服务器语言的对白，也不会改变任务结果。

脚本 reload 后只从 `persistentData` 读取值类型快照，并重新解析实体、维度、玩家和候选
范围。内存表只是当前代的候选 token 缓存；过期、causal root 不同或 reload 后的 token 一律失效。
任务完成或失败会留下一个有界的最后终态快照，供 resolver/debug 读取，然后清除活动 owner，
因此不会因重载或重复 tick 重复发放。需要增加新的承诺类型时扩展目标/配方投影和任务
状态，不添加针对某种语言或某个食物的文本触发器。
