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

### 核心模块
所有核心功能都在 `core/` 目录下，这些是游戏运行的基础：
- 实体数量控制确保游戏性能
- 玩家事件处理游戏流程
- 方块保护防止误操作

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
