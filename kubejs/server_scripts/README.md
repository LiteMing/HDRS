# KubeJS Server Scripts 重组说明

本目录包含了重新整理和优化后的 KubeJS 服务端脚本。

## 📁 目录结构

```
server_scripts/
├── core/                    # 核心功能模块
│   ├── entity_management.js # 实体数量管理（灵梦、露米娅、琪露诺）
│   ├── player_events.js     # 玩家事件（重生、死亡）
│   └── block_protection.js  # 方块保护（赛钱箱）
│
├── items/                   # 物品相关
│   ├── consumables.js       # 消耗品（兔子脚、时钟）
│   └── recipes.js           # 祭坛合成配方
│
├── battle/                  # 战斗系统
│   ├── flight_mechanics.js  # 飞行机制（防漂移）
│   ├── keybinds.js          # 按键绑定（Booster、符卡）
│   ├── danmaku_battle/      # 弹幕战斗
│   │   ├── graze_set_empty.js    # 擦弹计数重置
  │   │   ├── miss_and_beaten.js    # 失败判定(已迁至YH config applyBeatenOnDefeat)
│   │   ├── power.js              # Power 系统入口说明
│   │   └── stg_resources.js      # 关卡内资源虚拟拾取
│   └── boss/                # Boss 战
│       └── kochiya_sanae/
│
├── curios/                  # Curios 饰品
│   ├── obstacle_fear.js     # 障碍民之恐惧
│   └── taoties_gourmet.js   # 饕餮美食家
│
```

开发中和归档脚本已移动到 `kubejs/disabled_server_scripts/`，不再位于 KubeJS 的 `server_scripts` 加载路径下。

## 🔄 主要改进

### 1. 合并重复功能
- **entity_management.js**: 合并了 `count_reimu.js` 和 `count_rumia.js`
- **player_events.js**: 合并了 `debug_respawn_tag.js` 和 `manbaout.js`
- **consumables.js**: 合并了 `jumpboost.js` 和 `moonphase.js`
- **keybinds.js**: 合并了 `Rollfly-booster-keybind.js` 和 `Spellcard-keybind.js`

### 2. 清理废弃文件
已将以下文件移至 `kubejs/disabled_server_scripts/_archived/` 目录：
- 示例文件（example.js, example (3).js）
- WIP 状态文件（freelookWIP.js, dialogueWIP.js）
- 已禁用文件（所有带"禁用"、"停用"、"待启用"标记的文件）
- 不再需要的文件（replace_fairies.js不再需要）
- 时停相关文件（timespell 系列）
- 对话相关脚本（dialogue_player_stop.js、dialogue_skip 逻辑、extraplayerrender_WIP.js）
- 旧关卡/终符脚本（stage_loquat、battle/stage、kirisame_marisa、lastspell_tag、stage_fly、intimespell_stop_heal）

### 3. 优化代码结构
- 统一代码风格
- 添加清晰的注释
- 改进错误处理
- 优化性能

## 📝 使用说明

### CreatureChat 运行脚本与调试入口

整合包只加载实际使用的 NPC 玩法脚本。`cchat-smoke` 验证夹具、已停用的 Purpose 路由与公屏转发示例已移除；开发示例仍保留在 CreatureChat 源码仓库的 `examples/kubejs/`，离线回归检查位于整合包 `kubejs/tests/`。

承诺任务的脚本边界和扩展方式见 [`CCHAT_PROMISE_TASK_ARCHITECTURE.md`](CCHAT_PROMISE_TASK_ARCHITECTURE.md)。承诺入口只接受本轮 resolver 返回的结构化 `target.kind/key` 候选，不从玩家对白关键词推断任务；“饭团”只是当前 `item` 适配器的一次目标，换语言或换物品不需要新增路由脚本。新增 NPC/工作区/处理器应注册 adapter，而不是复制文本触发器。

灵梦调试统一使用 `/cchat debug reimu <action> [uuid]`，也支持 UUID 在动作之前。动作仅保留 `status`、`cook`、`meal`、`sweep`、`rest`、`stroll`、`stop`、`reset`，支持 Tab 补全；不传 UUID 时选附近灵梦，显式 UUID 无效时不会改为操作另一实体。查看普通状态也可空手 Shift＋右键或使用互动面板。

### CreatureChat × YH YSM 表情动作

`creaturechat_yhysm_presentation.js` 是整合包中启用 CChat 角色表情/动作的 capability
脚本。它注册一个字符串参数 action `yhysm:apply_presentation`，并从 YH 服务端共享 profile
读取当前 NPC 所绑定模型的 preset。
玩家发送普通私聊消息时，脚本在 CChat 组装 prompt 前刷新当前角色的预设；刚保存的预设也能
进入这一轮，不需要先查询目录、进入 deepturn 或等待定时扫描。给 LLM 的 YHSM 内容只有当前
NPC 模型自己的 preset ID、统一用法和一份完整 `%%ACT%%` 输出范例；不同模型的名单分别由
persona predicate 匹配，蕾米莉亚的 preset 不会进入灵梦的 active persona。只要当前名单非空，
每次回复必须按语境恰好选择一个，平静时优先选择 `default`。即使连续两轮沿用
同一 preset，第二轮也必须重新输出 action，不能把当前模型状态当作本轮调用。各 preset 不再
重复附带长说明。当前 CChat 的 interaction 校验不允许礼物决策与 extension action 共存，
所以物品展示、赠礼确认等交互回复暂不使用 YHSM；普通聊天不受影响。
脚本在执行时仍会
重新校验 NPC、当前模型和 preset 后调用 `YHModel.applyPreset`，所以一个 preset 可以同时
驱动表情参数和身体动画。

`/yhysm entity set` 只负责把实体绑定到模型和纹理，不会注册 `happy` 之类的共享 preset。请在
`/yhysm editor` 选中实际模型，建立命名 preset 后点击“保存”或“保存并绑定”；然后可用
`/yhysm preset list <modelId>` 检查服务端目录。只有客户端默认绑定而没有服务端 binding 的 NPC 会收到明确的
`target_has_no_current_ysm_model`，不会猜测或执行客户端 `.ysm` 文件中的动画名。详细协议见
CreatureChat 的 `docs/scripting/09-yh-ysm-presentation.md`。

排查时依次执行 `/yhysm inspect <实体 UUID>`、`/yhysm preset list <modelId>`，并确认两处的模型 ID
完全一致（Remilia 内置模型通常是 `YH内置/remilia`）。实体绑定成功会返回
`1 entity override(s) applied.`；profile 只保存在当前世界的服务端 SavedData，保存后不需要重进游戏。
若 profile 读取失败，查看 `logs/latest.log` 中 `[cchat-yhysm] catalog ... failed` 的异常摘要。
诊断用 `yhysm:presentation_catalog` 保留为隐藏 resolver，不会进入 LLM prompt。

OpenYSM 负责客户端加载 `.ysm` 资源并渲染 YH 同步的状态；服务器脚本只发送已校验的 preset
请求，因此服务端不读取客户端资源。联调时让服务器和所有玩家客户端都装好匹配版本的 YH、CChat
与 OpenYSM；保存 profile 或实体生成后，模型专属名单会自动刷新，普通聊天即可触发表情动作。

修改脚本后执行 `/kubejs reload`，在 `logs/kubejs/server.log` 查看
`presentation action registered: yhysm:apply_presentation` 与
`model preset context registered: model=... presets=...`。
随后用普通私聊连续说两轮同一情绪的自然对白；两次回复都应各自选择并输出一个 preset，
`logs/latest.log` 会出现
`Behavior: yhysm:apply_presentation` 和 `Extension action yhysm:apply_presentation done`，
不需要先开启深入思考。
离线验证命令为 `node --test kubejs/tests/creaturechat_yhysm_presentation.test.cjs`，不替代实机渲染验证。

脚本只占用一个 CChat extension action。当前五参数脚本 facade 尚不能按 NPC 过滤 action offer，
因此没有 preset 的 NPC 仍可能看到无说明的通用 action ID，但不会看到其他模型的 preset 名单；
handler 会按当前实体、模型和 profile 拒绝任何无效参数。彻底隐藏这个通用 ID 需要 CChat 为脚本
开放 request-scoped capability predicate。
目录返回的数量/字节边界只用于只读结果展示，不限制动作执行时检查完整 profile。

### 核心模块
所有核心功能都在 `core/` 目录下，这些是游戏运行的基础：
- 实体数量控制确保游戏性能
- 玩家事件处理游戏流程
- 方块保护防止误操作

### MBM 音乐 marker 服务端反馈

`../startup_scripts/mob_battle_music_marker_firework.js` 订阅
`MusicTimelineMarkerEvent`，因此任意 ID 的服务端 MBM marker 出现时，都会在关联玩家脚下
召唤一次烟花。它不依赖 `marker`、`marker1` 等固定 ID，修改 marker 名称后也会继续生效。

该事件只覆盖服务端 CUE 时间线执行 `MobBattleMusicTimeline.fireServer` 的 marker。
`local` 播放列表的 marker 只在客户端执行 `fireClient`，不会触发服务端反馈。

该文件位于 `startup_scripts`，Forge 事件监听器只在首次启动时挂载；修改后请重启游戏，普通
`/reload` 不会重新注册这个监听器。

### 战斗系统
`battle/` 目录包含完整的战斗机制：
- 飞行和移动控制
- 弹幕系统
- 关卡内资源虚拟拾取
- Boss 战逻辑

### 物品系统
`items/` 目录处理所有物品相关功能：
- 消耗品效果
- 自定义合成配方

## ⚠️ 注意事项

1. **不要删除 `kubejs/disabled_server_scripts/WIP` 目录**：这些是正在开发的功能
2. **`kubejs/disabled_server_scripts/_archived` 目录**：保留作为参考，不会被加载
3. **修改前备份**：建议在修改前备份整个目录

## 🐛 已知问题修复

1. **count_reimu.js**: 修复了使用 `event.server` 而非 `event.world` 的问题
2. **power.js**: 修复了逻辑错误 `!graze.bomb < 50` 应为 `graze.bomb < 50`
3. **Spellcard-keybind.js**: 改进了经验等级检查逻辑

## 📅 更新日志

**2026/3/1**
- 重新组织整个脚本结构
- 合并相似功能脚本
- 归档废弃文件
- 修复已知问题
- 添加详细文档
