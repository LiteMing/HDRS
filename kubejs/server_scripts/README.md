# CreatureChat 服务端脚本库

这份文档由源码仓库维护，部署到整合包的 `kubejs/server_scripts/README.md`。
实机脚本和 Java API 是行为真理源；这里说明职责、边界和维护入口，不替代实现契约。

## 先分清三件事

- **源码与安装位置不同**：源码主要位于 `examples/kubejs/server_scripts/`，部分对话源码位于其上一级；安装目录按职责分类。不要根据安装目录反推源码位置。
- **分类不等于通用化**：`cchat/roles/reimu/` 保留灵梦专用策略和内容。通用目录中的历史 `reimu` 文件名也不自动意味着所有内部业务都已解耦。
- **目录不是安装清单**：下面列出的是已归类脚本，不代表每个部署都应该安装全部脚本。基础运行库、可选灵梦内容和整合包自有脚本有各自的部署范围。

## 分类职责

| 安装目录 | 职责 |
| --- | --- |
| `cchat/core/` | 注册表、角色控制接口、状态与环境来源、数值契约 |
| `cchat/actions/` | 动作执行、原生能力、背包及茶点交互 |
| `cchat/behavior/` | 行为模式、调度、在场周期、已发布作息资产加载 |
| `cchat/dialogue/` | 固定发言、NPC 对话、JEV 仲裁及对话上下文 |
| `cchat/scene/` | Scene 契约、执行、日志及玩家选项回调 |
| `cchat/story/` | Story 执行、权限、检查点和任务 |
| `cchat/location/` | 地点查找、求解和结构区域 |
| `cchat/integrations/` | 外部 Goal、相机、音乐、地图、YSM 和 YH 接口 |
| `cchat/roles/reimu/` | 灵梦控制策略、日常、投喂、冒险等角色内容 |
| `cchat/debug/` | 保留维护的诊断和命令适配器 |
| `training/` | 当前整合包的训练脚本及配置 |
| `battle/` | 当前整合包的战斗脚本及巨物战斗接入 |

整合包原有的 `core/`、`items/`、`curios/`、`seasons/` 和战斗子目录继续保留。
它们不都属于 CreatureChat 基础库，不能随基础库更新批量替换。

## 通用接口与角色内容的边界

通用运行层通过显式 actor-control provider 调用角色策略，不能根据角色名、旧标签或私有状态猜测控制权。
Scene、Story 和动作节点依赖公开能力契约，角色专用操作留在内容层。

两个历史命名需要特别说明：

- `cchat_reimu_routine_bridge.js` 位于 `cchat/behavior/`，也负责加载其他角色的已发布作息资产，仍保留历史存储名称。
- `cchat_reimu_speech_engine.js` 位于 `cchat/dialogue/`，承载发言相关接口；历史名称和角色配置关联仍存在，不应当作已完全通用化的证明。

文件存在不代表功能已通过实机验收。训练内容、承诺任务等应分别检查当前项目、发布资产和运行回执。

## 加载与更新

KubeJS 通过 `priority` 声明加载顺序。高优先级契约和注册表先初始化，Host 与角色提供方按各自声明接入。
文件夹用于分类，不应成为隐式依赖顺序。新增跨文件初始化依赖时，必须检查双方优先级和 `/reload` 清理路径。

脚本位置改变后需正常执行 `/reload`。仅支持模块热更契约的脚本才能使用源码热更新；不能把所有 JS 都当作可热更新模块。
已发布 FSM 节点资产更新与脚本重载是不同机制。用户草稿、训练 JSON 和已发布运行资产不随脚本分类批量重建。

### Story/Scene 聊天回执

`/cchat_script story_feedback` 查询当前玩家的显示状态；加 `off` 隐藏自动执行回执，加 `on` 恢复显示。默认显示，选择按玩家 UUID 保存在当前存档，重载脚本或重新进入存档后仍生效。

该开关覆盖 Story 内嵌和独立 Scene 的失败提示、诊断完成提示，只影响执行命令的玩家。服务端日志、编辑器运行记录、手动查询结果、剧情台词与玩家选项不受影响；此命令需要由玩家执行。

## 维护入口

以下路径相对于 CreatureChat 源码仓库；命令在 `cchat-world-director-web/` 下执行。

- 分类与部署范围：`cchat-world-director-web/scripts/runtimeDeployment.mjs`。
- 本文档源码：`examples/kubejs/server_scripts/README.md`。
- 更新自动清单：`node scripts/generateScriptReadme.mjs`；核对：`node scripts/generateScriptReadme.mjs --check`。
- 旧目录迁移预览：`node scripts/organizeServerScripts.mjs <kubejs目录>`；确认后加 `--apply`。
- 完整迁移契约与验证记录：`docs/contracts/server-script-layout.md`。
- 通用角色控制契约：`docs/contracts/actor-control.md`。

新增或移动脚本时，同步检查分类表、实际部署范围、显式文件路径、热更模块声明、源码定位及测试。
下面的清单由分类表生成，请勿手工修改；上面的职责和边界说明需要随契约变化人工维护。

<!-- BEGIN GENERATED SCRIPT INVENTORY -->

### cchat/core/

- `cchat_script_modules.js`
- `cchat_deployment_registry.js`
- `cchat_actor_control.js`
- `cchat_entity_state_sources.js`
- `cchat_environment_sources.js`
- `cchat_fsm_contract.js`
- `cchat_numeric_registry.js`
- `cchat_fsm_numeric.js`
- `cchat_meter_engine.js`
- `creaturechat_entity_lifecycle.js`
- `creaturechat_util_log.js`

### cchat/actions/

- `cchat_action_registry.js`
- `cchat_action_runtime.js`
- `cchat_action_host.js`
- `cchat_native_capabilities.js`
- `creaturechat_backpack_action.js`
- `creaturechat_tea_action.js`

### cchat/behavior/

- `cchat_behavior_modes.js`
- `cchat_schedule_engine.js`
- `cchat_schedule_host.js`
- `cchat_presence_cycles.js`
- `cchat_singleton_transit.js`
- `cchat_reimu_routine_bridge.js`

### cchat/dialogue/

- `cchat_fixed_speech.js`
- `cchat_focused_talk_engine.js`
- `cchat_curiosity_engine.js`
- `cchat_embodied_dialogue.js`
- `cchat_reimu_speech_engine.js`
- `creaturechat_jev_chat_arbiter.js`
- `creaturechat_jev_intent_engine.js`
- `creaturechat_localized_chat.js`
- `creaturechat_offline_mode.js`
- `npc_talk_encounters.js`
- `npc_talk_focused.js`
- `npc_talk_hybrid.js`
- `npc_talk_topic_urge.js`

### cchat/scene/

- `cchat_scene_contract.js`
- `cchat_scene_runtime.js`
- `cchat_scene_host.js`
- `cchat_scene_journal.js`
- `cchat_scene_choice.js`

### cchat/story/

- `cchat_story_contract.js`
- `cchat_story_runtime.js`
- `cchat_story_tasks.js`
- `cchat_story_checkpoints.js`
- `cchat_story_bridge.js`
- `cchat_story_access.js`

### cchat/location/

- `cchat_location_engine.js`
- `cchat_location_solver.js`
- `cchat_structure_regions.js`
- `creaturechat_structure_location.js`

### cchat/integrations/

- `cchat_external_goals.js`
- `cchat_camera_compat.js`
- `cchat_music_context_bridge.js`
- `cchat_xaero_navigation.js`
- `cchat_ysm_adapter.js`
- `creaturechat_ysm_presentation.js`
- `creaturechat_yh_spar_duel.js`
- `cchat_yh_ring_chase_definition.js`
- `cchat_yh_ring_chase.js`

### cchat/roles/reimu/

- `cchat_reimu_control.js`
- `cchat_reimu_daily_contract.js`
- `cchat_reimu_daily_engine.js`
- `cchat_reimu_engine.js`
- `cchat_reimu_feed_engine.js`
- `cchat_reimu_feed_operations.js`
- `cchat_reimu_adventure_engine.js`
- `cchat_reimu_adventure_operations.js`
- `cchat_reimu_promise_contract.js`
- `cchat_reimu_promise_engine.js`
- `cchat_reimu_talk_topics.js`
- `creaturechat_reimu_shrine_barrier.js`
- `creaturechat_reimu_spell_action.js`

### cchat/debug/

- `cchat_action_tests.js`
- `creaturechat_fsm_diag_server.js`
- `cchat_npctalk_focus_command.js`
- `creaturechat_reimu_debug_command.js`

### training/

- `creaturechat_reimu_training.js`

### battle/

- `cchat_giant_boss_battle.js`

<!-- END GENERATED SCRIPT INVENTORY -->
