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

### CreatureChat × OpenYSM 表现


CChat 的可选表现集成只依赖 OYSM；可以用于任何已经绑定 YSM 模型的实体，无需 YH 类型或实体辅助方法。YH 角色和普通生物、玩家、投射物使用同一服务端请求生命周期。

`examples/kubejs/server_scripts/cchat_ysm_adapter.js` 通过 `rip.ysm.api.entity.EntityPresentationAPI` 查询当前模型目录、应用唯一 owner 请求、查询状态并在结束/取消/重载时释放。World Director 使用 `entity.ysm` 事实、`ysm_presets` 选项来源和 `ysm` 集成标识。Web 预设选择器直接读取这份实时目录，保存原始参数/动画和独立表现时长。未填时长沿用定义，0 保持到释放，正数不得超出服务端配置上限。

可选 `creaturechat_ysm_presentation.js` 注册 `ysm:apply_presentation` 和隐藏 resolver `ysm:presentation_catalog`，并提供 `global.cchatYsm.applyPreset`。handler 每次按实体当前模型重新校验完整 preset ID；不会从客户端 .ysm 文件推断服务端允许调用的动作。此整合包保持 persona 注入关闭，不会因本次解耦自动要求 LLM 每轮调用动作。

```js
const Presentation = Java.loadClass('rip.ysm.api.entity.EntityPresentationAPI')
const catalog = JSON.parse(String(Presentation.catalogJson(entity)))
const preset = catalog.presets.find(value => value.id === requestedId)
if (preset) Presentation.applyPresetOwned(entity, preset.id, -1, requestOwner)
// 请求退出时，只释放自己仍持有的值。
Presentation.releaseOwned(entity, requestOwner)
```

OYSM 命令统一为 `/ysm set model|preset|animation|parameter`、`/ysm clear model|presentation` 和 `/ysm state`。模型路径必须包含实际入口，字符串参数由 Tab 补全加引号；编辑器入口为 `/openysm editor`。preset namespace 使用来源声明值，例如 `youkaishomecoming:happy` 或 `editor:happy`。

旧命令、旧脚本适配器、旧事实字段和请求 journal 读取已经删除，没有别名或迁移读取。现有创作文件中引用的 ID/字段需直接更新，不能用另一个模组的内部 NBT 猜测控制权。脚本可以缺少 OYSM；这时目录明确不可用，普通 CChat 逻辑继续工作。

验证包括实体无关的 Node 生命周期测试、安装版 Rhino 的 Java 调用检查及真实浏览器预设选择/编辑/保存。真实 Minecraft 渲染、双客户端同步与重启持久化需实机确认。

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
