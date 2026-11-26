# CreatureChat / 灵梦 KubeJS 脚本库实况清册

## 2026-11-19 YH 弹幕 Photon 特效

- `client_scripts/yh_danmaku_photon.js` 接收 YH 0.38.0 的真实和虚拟弹幕事件，按客户端资源中的 JSON 规则播放诞生、拖尾和消散。资源重载后只恢复现存弹幕的拖尾。创作流程见 [Photon 弹幕指南](../yh-danmaku-photon-prototype.md)。

## 2026-11-17 独立灵力、风切与推进器自带滑翔（KJS 测试版）

- 新增 `server_scripts/battle/00_yh_spirit.js`：服务端独立玩家账户，100 上限、10/秒恢复、消耗后 20 tick 延迟；推进 20/秒、闪避 20、强攻 30 仅 API 预留。食物读取实际 FoodProperties 的理论饱和度增量 ×5 补灵，不读写 FoodData；余额/等待/成长上限持久化，脚本重载与重生不重填。公开 `global.yhSpirit` 和 `/yhspirit` 状态/OP 管理指令，只有限频客户端握手，无客户端资源写入口。
- 新增 `client_scripts/yh_spirit_hud.js`：原生 paintScreen 绘制独立灵力条，消费服务端快照，不预测饥饿值；HUD 与物品条分别开关。HUD修为原版经验条182×5像素轮廓、青色填充，默认无标题/数字。用户选择紧挨经验条上方，现固定H-42；新增 `startup_scripts/yh_spirit_hud_layout.js` 在RenderGuiEvent.Pre为原生状态行留14px，保留经验等级数字，额外血量/护甲/氧气不再推动灵力条。图形走唯一11参数blit，可选数值强制String，修掉真实MutableComponent引发的drawString重载歧义。处理 Java Map 配置包装、F1/菜单/死亡/旁观及换会话。新增 `config/yh_spirit.json`、`config/yh_spirit_hud.json`；状态变化最多按 5 tick 周期同步，离散消耗即时推送，满值空闲不发包。
- 新增 `startup_scripts/booster_gliding.js`：仅注册一次已安装 Forgified Fabric API `EntityElytraEvents.CUSTOM`，按 Curios booster 槽及 `kubejs:gliding_boosters` tag 提供原生进入/持续滑翔资格，不依赖 Active/灵力，不伪造胸甲、不每 tick 强启滑翔。三种推进器与风切适用，空推进器排除；其他原生许可继续有效。实机发现 `ItemStack.is(TagKey)` 被KJS物品转换器判为重载歧义，已改用已有 `hasTag(ResourceLocation)`，由Java内部选择TagKey重载；该startup监听修复需完整重启。
- 新增 `startup_scripts/00_yh_spirit_item_bar.js`、`startup_scripts/windcut.js`；修改 `startup_scripts/kjs_item_registry.js`，四种物品的原生图标条投影本地玩家灵力，不写 Damage/NBT、不损坏物品。风切注册为 `kubejs:windcut`，添加 Curios booster tag、滑翔物品 tag、中英文本和从既有风切渲染导出的透明物品图标。
- 当前外观路径：`client_scripts/windcut_model_state.js` 使用既有OpenYSM Presentation API传入 `v.hcdrs_windcut_boost`、`v.hcdrs_windcut_trail`，按本模型/玩家/滑翔/实际booster槽风切Active读取。新增 `startup_scripts/windcut_photon_events.js` 单次Forge事件桥（错误时清场停用），`client_scripts/windcut_photon_trails.js` 用OYSM公开骨数据计算两主翼挂点，创建原生已注册 `TrailEmitter()` 并更新Transform，停止时冻结/淡出；配置为 `config/windcut_trails.json`。资源清理由客户端 `ClientEvents.highPriorityAssets` 提交到客户端线程，已移除启动时被KubeJS类过滤拒绝的 `java.lang.Class` 反射/接口代理，真实ClassFilter回归覆盖此限制。23:51相机Vec3坐标字段在SRG映射下触发Rhino同名字段/方法空接收者崩溃，改为明确的 `x()/y()/z()`；新增直接加载安装SRG Minecraft和Rhino映射的回归，先复现原栈再验证部署坐标表达式。00:03首次采样因Photon同名 `transform` 字段/方法导致 `.transform.position` 失败停用，改显式 `.transform().position`，实际Photon对象与完整同名夹具均覆盖；用户重载确认尾迹出现。其后无光影原生Bloom已出现，但Helian下仅水面前可见；改为光影时使用包原生粒子着色器、Opaque光照前pass及深度写入，用户确认尾迹可见。Helian覆盖加法混合，软边/淡出/遮挡及泛光受光影规则影响。无光影回报黑屏后将 `vanillaBloom` 默认关闭，保留满亮加法软边，暂时取消其后期泛光；用户最终确认非光影黑屏消失、尾迹可见，可提交。原生CPU Catmull–Rom已开启，按每条带最大tick帧间路程自适应间距以限制平方细分；仍20Hz历史+每帧头部，8/14tick，无60Hz历史/网络/反射。删除被ApricityUI Console覆盖后报错的console.info诊断；47项真实Photon/Rhino集成通过（不含GPU执行）。23:16新增BoneTrailEmitter因LDLib类型未注册崩溃，已撤回本轮Photon Java/API/构建工具，原始1.1.17恢复；OYSM JAR不变。详见 `docs/windcut-photon-trails.md`。
- `HCDRS/「博丽灵梦」` 原生main并入323装备cubes/28骨，另8根显隐父骨，总6917 cubes/1081骨；三态和显隐由原生parallel控制器负责，Curios显示查询含renders/cosmetic规则。四套贴图640×512合图，原人物像素、骨骼与动画保留；arm只同步纹理宽。无16片伪尾迹，无新增8次附件mesh提交，共用人物原生GPU/光影入口；真Trail已交Photon世界粒子队列。其他模型尚未适配。
- 修改 `server_scripts/battle/keybinds.js`、`client_scripts/keybind.js`：风切接入现有推进/滑翔入口，服务端实际每 tick 支付，耗尽停推保留滑翔与前向速度，客户端已知空资源时不预测开推；旧推进公式与侧向切换清理保留。修复客户端速度回执三数值调用在SRG下只找到Vec3重载的问题，显式传入 `new Vec3(x,y,z)`；推进72项Node/安装Rhino检查通过。修改 `server_scripts/battle/yh_dabr_dodge.js`、`config/yh_dabr_dodge.json`：校验后改扣独立灵力，移除饥饿门槛/疲劳消耗，风切纳入激活推进器冲量判定，其余手感数值不变；客户端速度回执同样改传Vec3，闪避57项Node/安装Rhino检查通过。
- 本轮验证：`tests/spirit/run.ps1` 51项Node/安装Rhino和共享玩家集成通过；`tests/spirit/run-native.ps1` 部署资源原像素/骨骼对照、真实OYSM解码（1081骨/6917cubes、extendedMesh=false、五动画/双控制器/四皮肤）与10种真实Snapshot/Float/Rhino/SAM状态桥场景通过。装备动画合并到标准main槽，真实二进制同步往返后原动画和新动画均保留，避免未知类型0键与dialog_gestures相互覆盖。Blockbench候选原生导出等价，多视角/倒置/隐藏检查完成；实机光影、联机和过渡待验收。见 [实现、配置和测试流程](../yh-spirit-windcut.md)。
- OpenYSM恢复原0.6.1，SHA-256 `67d83937f9caefd767b90b11eb09a58aa0b755984777bc869813ba7b3c42bcb0`；被撤回JAR仅放 `mods/backup`。当前部署回执 `tests/spirit/windcut_native_deployment.json`，旧附件回执仅为已撤回历史。必须完整重启加载回退JAR；未代启动或更改光影配置。

## 2026-10-26 灵梦日常台词不进入聊天框

23:45:04 +08:00 离线部署 CChat ba225536 与配套 daily/speech/util 三份脚本。publishNpcMessage 新增 showInChat（默认 true），日常引擎 reimu_daily 两条发布路径显式 false，共享 reimuSay 与其他调用默认不变；util 包装器在 NEARBY 和 PLAYERS 分支均透传该选项。只关闭左下角 ChatHud 投影，保留头顶气泡、打字机、独立发言收据、客户端历史与短期发言事实；日常 API 不可用时不再回退原版系统消息。Web 画布、生成资产、Bridge 和其他脚本未改。客户端与服务端须配套更新。

已安装 SHA-256：CChat JAR 4A374C264BE43C4CCD5BBB0001E625BDC6B1187B0B2E8D4C0545F3D5627D3B62；daily AA55EECF9E829E27A96376077EED9735D4260D9F36AAB887D38591BE75D47880；speech A5182DE3C6CD4155CA61D89042BE491A814AABA332582CAA0D705067526A92A0；util 1D81EA23C792598BE038FAC0F7D998BE8A5420C53978FAB722B266376889DD1B。common:test 1577/1577、Forge build、脚本回归 5/5 与 Web 日常/handoff 20/20 通过。目标游戏未运行，未终止进程或主动启动；仅磁盘部署，加载与实机气泡/聊天框验收待下次启动。旧 JAR 在 mods/backup，详情见源工程 docs/plans/2026-10-26-reimu-routine-chatbar.md。

## 2026-10-24 工作区归档与清册补录

本次归档当前已有的脚本、测试、配置和文档，不改动脚本行为。下表补录历史清单未覆盖、当前实际存在的服务端脚本；priority、可见全局赋值入口与哈希均从本机源码读取。旧文件的历史说明仍保留，当前入口以实际文件和本节为准。

已完成 79 个待归档 JS/CJS 文件的 Node 语法检查。本次未运行游戏、重载脚本、重建或替换模组，也未重新执行完整测试集。连接令牌、世界绑定、请求队列、发布运行记录、备份和模组解压资源仅保留本地并加入忽略规则；可移植的脚本、测试、关卡资产和文档进入版本库。

| 脚本（相对 server_scripts） | priority | 可见全局赋值入口（最多 3 个） | SHA-256 前 12 位 |
| --- | --- | --- | --- |
| `cchat_camera_compat.js` | 91 | `global.cchatCameraCompatRecords`, `global.createCchatCameraCompat` | `4e820784f18f` |
| `cchat_entity_state_sources.js` | 89 | `global.cchatNpcSpeechInfo`, `global.cchatEntityStateSources` | `6a3f94b49e93` |
| `cchat_fsm_contract.js` | 111 | `global.CchatFsmContract` | `bb468419d551` |
| `cchat_fsm_numeric.js` | 109 | 未直接赋值 global 属性 | `d28a2aa21774` |
| `cchat_giant_boss_battle.js` | 105 | 未直接赋值 global 属性 | `e0ce04a1a766` |
| `cchat_location_engine.js` | 108 | 未直接赋值 global 属性 | `926946085b29` |
| `cchat_location_solver.js` | 98 | `global.cchatLocation` | `aaef6e70a103` |
| `cchat_meter_engine.js` | 100 | `global.CChatMeterEngine` | `270b8bd5bd2a` |
| `cchat_music_context_bridge.js` | 105 | `global.createCchatMusicContextBridge` | `df8d5b664012` |
| `cchat_native_capabilities.js` | 96 | 未直接赋值 global 属性 | `49746c1348ca` |
| `cchat_numeric_registry.js` | 112 | 未直接赋值 global 属性 | `afa297dcf649` |
| `cchat_reimu_adventure_engine.js` | 40 | `global.cchatReimuAdventureEngine`, `global.reimuMode` | `aca2b4641876` |
| `cchat_reimu_adventure_operations.js` | 41 | 未直接赋值 global 属性 | `8ea5167c7573` |
| `cchat_reimu_daily_contract.js` | 109 | 未直接赋值 global 属性 | `60a4a4027d53` |
| `cchat_reimu_feed_operations.js` | 109 | 未直接赋值 global 属性 | `660cbeff9802` |
| `cchat_reimu_promise_contract.js` | 109 | 未直接赋值 global 属性 | `972411f3f889` |
| `cchat_reimu_promise_engine.js` | 89 | `global.cchatReimuPromiseEngine`, `global.cchatSourceAdapters`, `global.cchatPromiseTasks` | `a95a214de124` |
| `cchat_reimu_speech_engine.js` | 95 | `global.reimuSay`, `global.cchatNarrative`, `global.formatSpeechText` | `b04f9d43f30b` |
| `cchat_scene_journal.js` | 92 | `global.cchatSceneJournalRecords`, `global.createCchatSceneJournal` | `f7973ef75fc6` |
| `cchat_schedule_engine.js` | 92 | `global.createCchatConditionEngine`, `global.createCchatScheduleEngine` | `b90e59c6843c` |
| `cchat_schedule_host.js` | 88 | `global.cchatSchedules` | `a9070686af0e` |
| `cchat_story_bridge.js` | 90 | `global.cchatStoryArchive`, `global.createCchatStoryBridge`, `global.cchatStoryTaskLeases` | `033a8bea8bfc` |
| `cchat_story_checkpoints.js` | 95 | `global.createCchatStoryCheckpoints`, `global.createCchatStoryEntityAdapter`, `global.createCchatStoryCheckpointHost` | `a49ed9328b18` |
| `cchat_story_contract.js` | 111 | 未直接赋值 global 属性 | `995d37d458d3` |
| `cchat_story_tasks.js` | 94 | 未直接赋值 global 属性 | `28b2d363d9f8` |
| `cchat_structure_regions.js` | 110 | 未直接赋值 global 属性 | `84375d7b189c` |
| `cchat_xaero_navigation.js` | 96 | `global.CchatXaeroNavigation` | `06874273e031` |
| `core/stage_state_guard.js` | 未声明 | 未直接赋值 global 属性 | `91a1516cc786` |

已从当前运行目录移除的旧入口：`creaturechat_reimu_adventure_mode.js`, `creaturechat_reimu_daily_routine.js`, `creaturechat_reimu_feed_quest.js`, `creaturechat_reimu_food_catalog.js`, `creaturechat_reimu_promise_task.js`, `creaturechat_yhysm_presentation.js`。这些删除与现有引擎拆分一起提交，不恢复已废弃入口。


## 2026-10-24 23:43 Web Editor 合并新界面部署

仅替换 kubejs/cchat_web_studio/dist/index.html，独立 Web 来源 2fedad364580428b3b1df72dd242ca5d12c3d1ae，包含新版主页、入门教程及精确 Scene 配置修复导航。单 HTML 4,632,741 字节、两个内嵌 Worker；SHA256 16177ef1aadc7d24711f05e0e8ec9df5ab1491486854b1c4eec32416d45f9139，磁盘与 5200 HTTP 响应一致。

官方生成器读取实际安装的 61 份脚本生成隔离来源索引，snapshot 2a0c1e558c6375b6ea964699b1d4798977e25467899955fcd79af80c98f434b6；保留 source_spar 旧映射规则与新适配不符的 incomplete 提示，不放宽编译门禁。36 项单元回归、真实离线编译、主页/Scene 浏览器、生产懒加载、单 HTML 与实际 5200 页面只读验收通过；线上主页及教程下一步可用，零项目写入/页面错误/外部请求。未替换 JAR、游戏脚本或 Python 服务，未 reload、重启或改动用户草稿；未创建 Web 部署备份。游戏执行与人工验收不在此回执范围。源工程记录：docs/plans/web-home-guide-120x-deployment-20261024.md。

## 2026-10-24 YH 0.36.4 经典模式锁定瞄准

将已验证的 Z 锁定瞄准修复整理为 YH `2.7.0+HCDRS_0.36.4`，同步更新 `client_scripts/yh_classic_lockon_aim.js` 的接口版本说明、缺接口提示和加载标记，以及 `startup_scripts/yh_classic_lockon_bridge.js` 的配套版本说明。按住物理 Z 时将 LockOn 当前实体通过 `YHStgClient.setSpellAimTarget(entity/null)` 传入符卡瞄准，切换目标同步、释放清除、重载去重及其他输入门控沿用已验证逻辑。

正式小版本以先前已部署的局部修复 JAR 为基线，只更新版本元数据，避免夹带源码工作区的其他待部署改动。旧 JAR 按整合包约定移入 `mods/backup`。脚本和原生接口已完成自动化检查；正在运行的游戏须重启，联机服务端需同步更新，实机弹幕方向和网络送达尚待验收。

本轮已安装 `mods/youkaishomecoming-2.7.0+HCDRS_0.36.4.jar`，SHA-256：`4de6c354a60e8f0e0214739aff1841e7fb91ccc00d79843cb135988294d2dde6`；旧本地修复版保存为 `mods/backup/youkaishomecoming-2.7.0+HCDRS_0.36.3-lockon-aim-local-before-0364-20261024-231958.jar`。更新后的两份脚本通过语法检查，实际安装 Rhino 的 24 项回归重新通过；原生字节码与先前通过 19 项接口校验、268 个方法检查的修复版完全一致，本轮未重复运行原生测试，也未执行重启或热重载。

## 2026-10-24 20:58 YH 切磋结算适配迁移

仅替换 kubejs/server_scripts/creaturechat_yh_spar_duel.js，使用源工程 a74e84a1 的 examples/kubejs/compat/yh_native_combat.js，并显式启用 ENABLED=true。新脚本以 CreatureChatEvents.onExternalEvent 订阅 YH STG Victory/Defeat，调用 settlePlayerSpar 进入核心统一结算；由 registerNativeCombatAdapter 精确释放本次对手的原生目标，不再维护独立 cchat_sparring NBT，也不再注册旧 yh:spar / yh:unspar。玩家交互统一走核心 SPAR / UNSPAR。

旧实现 20:38:37 因 server_scripts 不存在 ForgeEvents 而跳过胜负监听；20:46:12 YH 已发出 shrine_maiden 的 Victory，但该旧桥接未接入核心结算。旧文件备份位于 kubejs/.cchat-backups/20261024-205844-yh-spar/，不在脚本扫描目录。已装新脚本 SHA256：a0207b0a7849295845ac464b32b90ebacb5d8e5424e372113c43a7784b37096c。

94 项 Node 检查、8 项核心原生战斗/事件生命周期测试以及整合包实际 Rhino 编译/宿主替身场景通过。只完成文件替换，尚未执行 /reload 或收到适配 ready 回执；本场漏掉的 Victory 不追溯补记。重新加载后的玩家胜利/失败、手动停止和连续 reload 实机验收待确认。本次没有更换 JAR 或修改角色人设、草稿、存档。

## 2026-10-24 14:25 脚本运行时接口修复

仅替换server_scripts/cchat_curiosity_engine.js（ItemStack.getHoverName）与server_scripts/npc_talk_hybrid.js（原生hasLineOfSight），重建匹配安装来源的单HTML。根修复896cb494、5e6237a0，Web索引6a308ba。Node94/94、Web32/32、安装Rhino Java host事件检查及单HTML浏览器验证通过。无JAR、人设或其它脚本变更。磁盘部署完成；未执行/reload，加载与实机事件验收待回执。

| 文件 | SHA256 |
| --- | --- |
| `kubejs/server_scripts/cchat_curiosity_engine.js` | `403d3211eff52bb45d1eebc9a6a6757fc76f03731f8dbbef913e18d2b6690606` |
| `kubejs/server_scripts/npc_talk_hybrid.js` | `1f1537cc70128e7fcef21ac3c2ff535c7cf0b47190d17454cbd2ac54d57bf061` |
| `kubejs/cchat_web_studio/dist/index.html` | `f4bf5ece03bc0778b2a25763163ab2e05c81634373e7042434d1cb77e693db73` |

实际安装来源快照：a43f2e87270f8df80a680fb92df987d8a059b312d86b0a8386c6f9e5a14c5b9c。完整证据见源码仓库docs/review/2026-10-24-script-host-hotfix.md。


> **核实基准**：2026-09-29 对 `kubejs/**`（server_scripts / startup_scripts / client_scripts）全部启用脚本做静态核实：注册调用、事件钩子、指令树、`global.*` 导出、跨脚本依赖。所有条目均有代码出处，未执行游戏验证。
> **定位**：本文只写**脚本层**。模组 Java 内置 Observer / Resolver / Action 见 [OBSERVER_AND_ACTION_CATALOG.md](file:///D:/.Minecraft/mchxx/.minecraft/versions/归家之梦ReSt/docs/creaturechat/OBSERVER_AND_ACTION_CATALOG.md)；分层原则见 [ARCHITECTURE_AND_LAYERING_GUIDE.md](file:///D:/.Minecraft/mchxx/.minecraft/versions/归家之梦ReSt/docs/ARCHITECTURE_AND_LAYERING_GUIDE.md)。
> **修改脚本后请同步更新本文件**，它替代"靠文件头注释猜行为"的工作方式。

> **2026-10-13 三餐名称修复**：已窄部署 `cchat_reimu_engine.js` 与 `cchat_reimu_feed_engine.js`（源码提交 `6e8ee430`）。日常引擎从已发布阶段的 `phase_title` 读取餐次名称；进餐宿主将已知 `SCHEDULE_BREAKFAST/LUNCH/DINNER` 键解析为原脚本的“早饭／午饭／晚饭”，用于空腹台词、活动感知与餐次账本。“加餐／调试加餐／背包用餐”等原有标签、餐次去重键和排期不变。38 项运行时回归、45 脚本安装版 Rhino 编译及进餐互操作检查通过；本次不替换 JAR 或剧情发布资产；16:48 实机 `/reload` 已确认两份脚本加载、77/77 脚本 0 errors，并收到资源重载完成回执。下一次自然空腹反馈仍待游戏观察。

---

## 2026-10-24 原生 NPCtalk 玩家插话重引导部署增量

本次配套安装原生 NPCtalk 玩家插话重引导：根 `eb784e50`／镜像 `8710d03b`，独立 Web `564c99c`。
仅替换 CreatureChat 1.2.5+1.20.1 JAR、`npc_talk_hybrid.js`、`cchat_action_host.js`、`cchat_action_registry.js` 和单 HTML；五项安装 SHA256 均与已验成品一致。

| 安装文件（相对整合包） | SHA256 |
| --- | --- |
| `mods/creaturechat-forge-1.2.5+1.20.1.jar` | `b2970e2a2f25b6477b5c8b6e419d7a8c43fb082777d2b0ea6161a278e333e007` |
| `kubejs/server_scripts/npc_talk_hybrid.js` | `9e11b5fd4d808bb109b5e175aa222d1650ed702138cb5718ca6c6c1459ccf9c4` |
| `kubejs/server_scripts/cchat_action_host.js` | `a19890ae5667ccbcd1464b3878ff328318fa19ed67777fa481472f984b6d2fc2` |
| `kubejs/server_scripts/cchat_action_registry.js` | `ae88d97724cd977101473b3a1d835d8fecf62e8ca3cfee1ad41ce0a04d9f1243` |
| `kubejs/cchat_web_studio/dist/index.html` | `78b62f1d7aacc49a32f9bcd1b8750a5afa4291a42b895edfe9a8b9dbfeeefa25` |

默认允许圈内玩家插话重引导；原生话题设置页可点击 `[禁止插话]`，或节点设置 `allow_player_interrupt=false`，对新开始的会话生效。
未替换角色人设、自动偶遇／角色话题脚本、用户草稿、剧情资产、配置或存档；其余 `58` 份已索引脚本逐项核对未变。

Web 按拟安装脚本通过正式 `generateSourceFlows.mjs --installed-runtime` 在源工程忽略目录隔离生成，再由正式单 HTML 构建器加路径别名打包。
安装源快照 `11e655db32970c6f9128809104d238bac48e8e28851ab3264b01cc23439a5a9a`，共 `61` 份源文件；实际安装目录再跑 `--check` 通过。
保留既有五项源工程／实机差异：`cchat_action_runtime.js`、`cchat_action_tests.js`、`cchat_reimu_routine_bridge.js`、`cchat_story_access.js`、`creaturechat_structure_location.js`，不为了对齐索引覆盖它们。
单 HTML `4,421,328` 字节、内嵌 `2` 个 Worker；浏览器验证完整画布、Worker、Skill 下载且无外部资源／页面错误。目标 `dist` 仅更新 `index.html`，未创建 Web 备份或复制源码。

旧 JAR 备份 `mods/backup/creaturechat-forge-1.2.5+1.20.1-before-npctalk-native-20261024-58765b1aab1f.jar`，SHA256 `58765b1aab1facfc840644b4c5b0d190a146ab1bd02baa32d4e9b35219470e6c`。
安装前两次按真实游戏启动类及目标版本核对进程，无目标游戏在运行；命令含整合包路径的 Java sidecar 不当作游戏，也未操作它们或 Gradle。
本次未结束／重启游戏、未执行 reload、未发起付费模型请求。**磁盘部署完成，尚无新游戏加载或插话行为实机验收回执；下次正常启动加载。**
原 Java `1502/1502`、Web `67/67` 及 Forge／Fabric 构建通过；实机仍需验中途公聊／私聊、关闭保护、连续输入与停止后旧台词不播。
机器回执：源工程忽略目录 `cchat-world-director-web/.workspace/npctalk-native-deployment-20261024.json`。

## 2026-10-24 NPCtalk 连续点击菜单 JAR 部署增量

用户授权部署根 `154077ce3f2539f74826f30fa3d809a6bc9743c9`。本次只替换
`mods/creaturechat-forge-1.2.5+1.20.1.jar`，安装 SHA256
`58765b1aab1facfc840644b4c5b0d190a146ab1bd02baa32d4e9b35219470e6c`。
原生菜单恢复 `[选角色] → [加入] → [话题设置] → [填写话题] → [开始对话]`；
选人、设置确认、错误和查看结果后均保留轻量导航，发言数／间隔提供点选，自由文本按钮预填命令和原内容。
旧 JAR 备份 `mods/backup/creaturechat-forge-1.2.5+1.20.1-before-npctalk-menu-20261024-1f2dbe61117c.jar`，
SHA256 `1f2dbe61117cacb55c8e2a3a4c1379961fcc782f8d0ff67209ff326d2c644131`。

Java `1492` tests、Forge build、Fabric compile 已通过。安装前两次确认目标游戏未运行，未操作其他后台；
三脚本与单 HTML 前后 SHA256 不变，实机索引仍为 `0f6570a8ec7eb0abdf3451979215ff797bf0d41ebd860fd4e4c06d3d72fc2ce1`。
本次未部署脚本／Web、未改用户数据，也未发起模型调用。下节各文件哈希为此前部署的历史基线，JAR 当前值以本节为准。
**加载状态：磁盘已部署，待下次正常启动。** 未执行游戏退出／重启／reload；新菜单实机点击、显示及排版仍待确认。
机器回执：源工程忽略目录 `cchat-world-director-web/.workspace/npctalk-menu-deployment-20261024.json`。

---

## 2026-10-24 NPCtalk 指令反馈与最低间隔部署增量

本节更新下节历史部署的桥接版本。用户授权部署；根来源 `3465ea19`（实现 `a4ed37db`／`f78285b0`），
独立 Web 来源 `53b4ea0`。窄替换 CChat `1.2.5+1.20.1` JAR、三脚本和最终单 HTML：

| 文件 | 本次职责／安装 SHA256 |
|---|---|
| `mods/creaturechat-forge-1.2.5+1.20.1.jar` | 精确角色诊断、名单／移除／状态反馈，原生 `interval`；`1f2dbe61117cacb55c8e2a3a4c1379961fcc782f8d0ff67209ff326d2c644131` |
| `server_scripts/npc_talk_hybrid.js` | 可选最低间隔下传，每次加载读取 `DEFAULT_MIN_INTERVAL_MS = 0`；`32fe349e2c5e0612c0355cd4ff1383b66a8a4326d5d6ee575dd89465c8ca0b52` |
| `server_scripts/cchat_action_host.js` | `talk_to_npc` 执行器下传 `min_interval_ms`；`4b72257cafa3df1b039017dabca8e16e01fd18795895babcacbdad270e01bb2c` |
| `server_scripts/cchat_action_registry.js` | 节点参数声明与范围校验；`c5ca30a0b9716bb0f59cf4c2d5fee960bc6b3dfe8faeffef8294aa15406b9e1c` |
| `cchat_web_studio/dist/index.html` | 包含实机来源索引的单 HTML／内嵌 Worker；`0b300a7e50a83fe9ffbcbe9c4dcc33eebc68b98f05cd2139bfd3c527891bf2c8` |

除 JAR 外路径均相对 `kubejs/`。`/cchat debug npctalk interval 3500` 后 `start` 生效，
范围 `0..60000` 毫秒；同一原生会话相邻发言受最低间隔约束，首句不延时，末句立即结束，停止／插话可抢占。
默认 `0` 保留原节奏，参数不进提示词，不增加模型调用；动作和整图期限仍需作者独立配置。
新 JAR 与三脚本是配套契约，不回退丢参数的旧签名。角色 Persona 不改。

保留现有 `npc_talk_encounters.js`、`cchat_reimu_talk_topics.js`，也保留与根开发快照不同的五份脚本：
`cchat_action_runtime.js`、`cchat_action_tests.js`、`cchat_reimu_routine_bridge.js`、`cchat_story_access.js`、
`creaturechat_structure_location.js`。不宣称整包已全量升级到根 HEAD。
对安装后的最终脚本用官方 `generateSourceFlows.mjs --installed-runtime --content base --kubejs <pack>/kubejs --output-dir <isolated>`
生成并通过 `--check`；`61` 文件 raw SHA256 一致，实机快照 `0f6570a8ec7eb0abdf3451979215ff797bf0d41ebd860fd4e4c06d3d72fc2ce1`。
根开发快照仍为 `1333200e9d4b074ab0de46a205cb0c528a887bb8957fa5b1548dd1a2a9f79b32`，两者用途分开记录。

验证：Java `1490` tests、Forge build／Fabric compile、定向 Node `49/49`、来源／部署 `18/18`，三脚本安装版 Rhino 编译、参数浏览器回归通过；
实机索引隔离打包后 `npm run test:standalone` 通过，HTML 无外部静态资源请求／页面错误。
已核对所有本次安装哈希；`dist` 仅留 `index.html`，删除 `73` 份旧生成资源，无 Web 部署备份。
旧 JAR 备份 `mods/backup/creaturechat-forge-1.2.5+1.20.1-before-npctalk-interval-20261024-aa05b66a8b8b.jar`，
SHA256 `aa05b66a8b8bdf1ee6f6d099a1d8edfff2d0bec40ad4d6c1050d74702cdbf3aa`。

**加载状态：磁盘已部署，待下次正常启动。** 替换前目标游戏已退出，未退出／重启游戏或执行 reload，
未停止导演后台／Gradle；新版本加载和真实节奏／停止／插话验收仍待确认，未发起付费模型调用。
用户草稿、剧情发布资产、存档及 llmcore JAR 不变。机器回执：源工程忽略目录
`cchat-world-director-web/.workspace/npctalk-interval-deployment-20261024.json`；持久交付见根主计划本次部署回执。

---

## 2026-10-24 NPCtalk 拆分脚本部署增量

替换来源：CreatureChat 根工程 `67685754`；独立 Web 回归 `b8ab250`。只覆盖／新增以下三份 `kubejs/server_scripts` 文件，旧合并版不再保留另一份启用副本：

| 文件 | 当前职责 | SHA256 |
|---|---|---|
| `npc_talk_hybrid.js` | Story／FSM 会话桥接及 `/cchat_script npctalk`；委托原生写手，不再内嵌自动偶遇与角色话题，不重复追加输出协议 | `3553592b9a0f449639615c8e44d9bb5f683395b1f4b49e135f7ad71e90543a31` |
| `npc_talk_encounters.js` | 独立可选的自动偶遇策略；Start／End／Interrupt 共用角色对冷却，priority `1` 先注册回执再由 bridge 清理旧会话 | `b417bd1346f2e5a5ba093359c76d65191d7c30ca64a57436ba7279c4f965d771` |
| `cchat_reimu_talk_topics.js` | 选装的灵梦／魔理沙原有话题；priority `-5` 在默认 priority `0` 的 bridge 之后注册，已知白天非雨天才选择打盹话题 | `8f1b3a2f89738d66394d0b8ddd1e4434945dd21dfefe6d6c9d666e9b21a3affd` |

本次对应加载顺序以 KubeJS 的高 priority 先加载为准；下文历史清册第 1 节的“升序”说法不适用于本次已核对的顺序。

`/cchat_script npctalk set_auto false|true` 调整独立策略的当前加载开关；永久设置在 `npc_talk_encounters.js` 的静态 `config` 中编辑，reload 重新读取文件。默认仍启用，角色对冷却 `300` 秒、全局偶遇冷却 `45` 秒、扫描间隔 `100` tick、NPC 间距 `6.5` 格、观察玩家距离 `24.0` 格。手动会话结束／停止刷新角色对冷却，自动偶遇等待，手动开始不受此冷却限制。未知天气／时间不按晴朗白天填充。

验证：`37/37` 会话／偶遇／参数回归、`18/18` 源码清单／部署契约检查；三文件均通过安装版 Rhino fork + Java 17 编译及作者 AST 检查。官方 `npm run generate:sources` 和 `--check` 通过，基础源码快照 `221e4df5243e437d73a84b9b2f951c5aa023d98aa14194bc2d235d757050888a`。已核对三份安装哈希；本次未改 JAR、Web HTML、发布剧情资产或用户草稿，未主动发起模型验收。

**加载状态：磁盘已部署，待 `/reload`。** 游戏仍运行，工具没有可靠的游戏命令执行入口，本轮没有自动输入重载命令。不能用编译或磁盘哈希代替实机加载。待核对三文件加载且无重复注册／错误，再观察手动结束／停止后的冷却、`set_auto` 及夜间话题。部署机器回执：源工程 `cchat-world-director-web/.workspace/npctalk-script-deployment-20261024.json`。

---

## 0. 先分清三套"长得像但完全不同"的注册面

这是脚本库与文档对应混乱的根源：三处注册名字高度相似，消费方完全不同。

| 注册面 | API | 注册方 | 消费方 | 示例 |
|---|---|---|---|---|
| **A. 互动面板按钮** | `KubeJSEventHelper.registerCustomInteraction(id, label, …)` / `registerCustomDropdown` | `creaturechat_tea_action.js` 等 8 个脚本 | **玩家**在 CChat 交互面板点击 | `cchat:stand_up_btn`「站起身」 |
| **B. LLM 扩展动作** | `CreatureChatEvents.registerExtensionAction(namespace, id, type, desc, handler)` | `creaturechat_tea_action.js`、`creaturechat_reimu_promise_task.js`、`creaturechat_ysm_presentation.js` | **主 Chat 模型**的 `%%ACT%%` 信封（模型输出 `cchat:sit_down`） | `cchat:sit_down` |
| **C. JEV 全局动作** | `cchatFSM.registerGlobalAction(id, desc, handler)` | `creaturechat_jev_intent_engine.js` 单点 | **Jev 小模型**离散菜单（`enter:SIT_DOWN`） | `SIT_DOWN` |

- B 与 C 的命名只差一个命名空间前缀，效果也接近，但实现链路、半径、可用条件都不同（见第 8 节坑位 #2/#3）。
- `cchat_reimu_sitting` / `cchat_reimu_cooking` 是 C 之上的**长周期互斥状态 Tag**，不是动作。

---

## 1. 加载顺序（`// priority:`，数字越小越早）

KubeJS 同目录按 `priority` 升序、同名按文件名字典序加载。**无 priority 行 = 0（最早）**。

| 脚本 | priority | 加载时机含义 |
|---|---|---|
| `creaturechat_localized_chat.js` | 5 | 聊天拦截最早就位 |
| `creaturechat_reimu_debug_command.js`、`creaturechat_reimu_training.js`、`startup_scripts/graze.js` | 10 | 指令 / 擦弹计数早于业务 |
| `creaturechat_reimu_shrine_barrier.js` | 80 | 结界注册晚于地点系统（依赖赛钱箱坐标） |
| `creaturechat_offline_mode.js` | 100 | 模式开关晚于业务注册 |
| `creaturechat_util_log.js` | **1000（最后）** | 日志设施；其他脚本调用 `global.cchatLog` 前必须做存在性判断 |
| 其余 creaturechat_* | 0（默认） | — |

> `disabled_server_scripts/`、`disabled_startup_scripts/` 不参与加载，也不要参与文档描述。

---

## 2. server_scripts / `creaturechat_*`（CChat 通用层，10 个）

### 2.1 `creaturechat_util_log.js` — 基础设施（无业务）
- **导出**：`global.cchatLog = { error, result }`；`global.llmLogError`；安全包装 `publishNpcMessageSafe` / `isNpcSpeakingSafe` / `canLlmConductNow` / `isNpcBusySafe` / `forEachSafe` / `getNearbyPlayersSafe`。
- **副作用**：把 LLM 与脚本异常分级写入 `logs/kubejs/llm.log.error`（含 tag/message/error.stack）。
- **被谁依赖**：几乎全部 creaturechat_* 的 `catch` 块。

### 2.2 `creaturechat_jev_intent_engine.js` — Jev 快反射引擎 + FSM 注册中心
> 2026-10-12 实施更新：保留普通 routed 文本决策（当前 OpenRouter wire 不匹配 1.6.0 原生 Choice），已加入每轮 5 秒总 lease、最新轮/实体维度/距离/存活/身体占用复检、reload/禁用取消和严格纯数字选择。Chat 先返回时会用实际台词重算；没有精确 turnId 的并发回执会放弃动作。动作只有明确 `success: true` 才写事实，背包身份变更和就座接口缺失会真实 fallback。Studio `jev_evaluate` 已接受 FSM/Scene/Story 的有界脚本决策，并返回 `success/fallback` receipt；仍需 `/reload` 和实机模型回执。详见 [Jev / Studio 审计](../review/2026-10-12-jev-studio-audit.md)。

- **注册**：2 个感知生产者 `cchat:jev_pipeline`、`cchat:jev_deepturn_pipeline`（均 `P1_LOCAL_ENHANCED`，TTL 60s）。
- **导出**：`global.cchatFSM`（`registerActiveState` / `registerGlobalAction`）、`global.jevEngine`（config / handlePreReflex / handlePostDialogueReconciliation / buildDiscreteActionMenu / buildPreReflexPrompt）。
- **配置**：`JEV_CONFIG = { enabled: true, purpose: 'ACTION_DECISION', timeoutMs: 8000, actionLeaseMs: 5000, maxActionDistance: 32, debug: true }`，走 LLMCore 的 ACTION_DECISION Purpose 路由。
- **内置 2 个 Active State**：`cchat_reimu_cooking`（厨房烹饪，`onExit` 调 `global.reimuFeed.stop`）、`cchat_reimu_sitting`（就座，`onExit` `stopRiding`）。
- **内置 14 个 Global Action**：`REQUEST_GIFT`、`SIT_DOWN`、`STAND_UP`、`STAND_STILL`、`FOLLOW`、`UNFOLLOW`、`PROTECT`、`UNPROTECT`、`SPAR`、`UNSPAR`、`FLEE`、`UNFLEE`、`STOW_ITEM`、`HOLD_ITEM`。除 `STOW_ITEM`/`HOLD_ITEM` 外都转发给模组行为系统；`SIT_DOWN`/`STAND_UP` 转发 `global.reimuTea`（**见坑位 #3**）。
- **无面板按钮、无指令。**

### 2.3 `creaturechat_entity_lifecycle.js` — NPC 生命周期桥
- `EntityEvents.hurt` + `ServerEvents.loaded/unloaded/tick` 周期扫描。
- **判定准则**（防误判 discard）：只有当 NPC 最后已知位置所在区块已加载、且实体已从服务器实体集合消失，才记为"可复活"；区块未加载只进 pending。
- **导出**：`global.cchatEntityLifecycle`。

### 2.4 `creaturechat_fsm_diag_server.js`（↔ `client_scripts/creaturechat_fsm_diag_client.js`）
- **指令**：`/cchat status`（玩家弹 LDLib 面板 / 控制台文本）、`/cchat diag`。
- **网络通道**：S→C `cchat:fsm_diag_data`（客户端 `cchat:request_fsm_diag` 请求）；C→S `cchat:location_action`、`cchat:ysm_action`（地点 / YSM 预设面板操作回传）。
- **导出**：`global.collectFsmDiagnostics`、`global.cchatDiag`（其 `sendPanel` 被 `creaturechat_reimu_debug_command.js` 复用）。

### 2.5 `creaturechat_offline_mode.js` — 离线/无 LLM 模式开关
- **指令**：`cchat offline on|off|status`（挂在 `cchat` 根下）。
- on：停用 urge/idle 轮询，改走"灵力→好感提升"路径，并激活 FTB Quests 自动执行白名单；off：恢复 LLM 在线模式。
- **导出**：`global.cchatOfflineMode`。

### 2.6 `creaturechat_localized_chat.js` — 公屏点名本地化 / 广播
- `PlayerEvents.chat`：玩家公屏发言若 16 格内有 CChat NPC 被点名（名字或 ` - ` 拆分片段命中），拦截全服广播，只向周围 16 格广播。
- **指令**：`/shout <message>`（全服大喇叭，并投喂 `ChatListener.onPlayerChat`，让 NPC 也能听到）、`/tell_reimu <message>`（远程私聊原型）。

### 2.7 `creaturechat_backpack_action.js` — 手持物管理
- **面板按钮**：`cchat:stow_hand_btn`「收起手持物」。
- **导出**：`global.cchatBackpack`。是 JEV `STOW_ITEM` / `HOLD_ITEM` 的物理落地处。

### 2.8 `creaturechat_tea_action.js` — 就座 / 饮茶 / 驻留 / 紧急保护（**物理就座唯一实现方**）
- **扩展动作（B）**：`cchat:sit_down`（参数 `A`~`F` 座位选项或 `NONE` 就地坐）、`cchat:stand_up`、`cchat:stand_still`。
- **面板按钮（A）**：`cchat:stand_still`「原地等待」、`cchat:stand_up_btn`「站起身」。
- **感知生产者**：`cchat:seat_scan`（`P1_LOCAL_ENHANCED`，TTL 60s，玩家发言时扫描 10 格座位候选用 ≤180 字符摘要回灌 LLM）。
- **座位扫描规则**：优先级 chair(1) > tatami(2) > stairs(3)；同优先级取最近；楼梯排除 `half=top` 与上方受阻。**`_mat` 结尾的地毯类榻榻米席（`half_tatami_mat` / `full_tatami_mat`，碰撞箱 `Block.box(0,0,0,16,2,16)` = 0.125 格高）一律不当座位**，改走原地下垫；普通 `farmersdelight:tatami`（TatamiBlock 无 shape 覆写，全高实心方块）仍是正常座位，不要误伤。
- **紧急保护**：`EntityEvents.hurt` 检测玩家受击 → `global.reimuProtection.beginEmergency`，耗 5 灵力（`REIMU_PROTECT_SPIRIT_COST`），结束时 `refundEmergency` 退还。
- **座位桥**：`global.creatureChatSeat`（`sitAtCurrent(entity, radius)` / `sitOnGround(entity)` / `standUp` / `isSitting`）、别名 `global.cchatSeatBridge`、`global.ensureStandUp`；`global.reimuProtection`。
- **看门狗**：`ServerEvents.tick` 每 40 tick，仅当骑乘 `cchat_seat`/armor_stand 的 NPC 被 CChat 显式寻路抢占时协助 `makeStandUp`；入座 100 tick 保护窗口内不拔起。
- **关键常数**：`ARMOR_STAND_RIDE_OFFSET = 1.48125`、`SEAT_SURFACE_OFFSETS = { chair: 1.0, tatami: 1.0, stairs: 0.5 }`（见坑位 #1/#1b）。

### 2.9 `creaturechat_ysm_presentation.js` — YSM 表演预设
- **扩展动作（B）**：`ysm:apply_presentation`（参数 = OYSM 完整预设 ID）。
- OYSM HCD 0.4.0 的 `ExternalPresetAPI.catalogJson(model)` 是服务端目录真源，返回数组形式的完整 ID/clip/ticks/parameters；实体应用走 YH 0.34.0 的 `YHModel.applyPreset`，**不读 `.ysm` 客户端资产**。
- `cchat_ysm_adapter.js` 同样读取 OYSM registry，World Director 的应用/查询/释放继续走 OYSM EntityPresentationAPI owner 契约；`creaturechat_fsm_diag_server.js` 读取同一原生目录。旧 profileJson 调用已经移除，CChat 模组代码未改。
- YH 来源 ID 为 `youkaishomecoming:<key>`，editor 新建为 `editor:<key>`；sit/sleep 等状态机独占项按完整 ID 门控。原有 persona 注入开关和隐藏诊断目录行为保持当前脚本配置。
- `EntityEvents.spawned` 新 NPC 挂载；`global.cchatYsm`。

### 2.10 `creaturechat_reimu_promise_task.js` — 承诺任务控制器
- **扩展动作（B）**：`cchat:commit_task`，参数 JSON `{candidateToken, target:{kind,key}, quantity, fulfillment}`；`candidateToken` 必须来自本轮 `cchat:promise_target_catalog` resolver 结果，禁止从台词推测。
- **感知生产者**：`cchat:promise_task` 与别名 `cchat:reimu_promise`（TTL 600s）。
- **导出**：`global.cchatPromiseTasks` / `global.reimuPromiseTasks`（语言无关控制器 + 灵梦适配器分离）。

---

## 3. server_scripts / `creaturechat_reimu_*`（灵梦专线，8 个）

### 3.1 `creaturechat_reimu_daily_routine.js` — 神社日常作息
- **tick 分段**（Minecraft 世界时间）：`0~2000` 夜间就寝、`3500~5500` 打扫/赛钱箱、`6000~8000` 午饭、`8000~12000` 茶歇/闲逛（以文件内常量 `REST_START/REST_END` 为准）。
- **控制权纪律**：脚本寻路期 `disableControlFlag(MOVE)` 锁住原生 AI，超时/失败/交还时 `restoreRoutineMovementControl` 释放，绝不残留锁。
- **事件**：`ItemEvents.entityInteracted`（非空手右键 → 完整状态回报；`cchat_reimu_resting` 期间给困倦台词，`global.canLlmConductNow` 为真时闭嘴让 LLM 演）、`EntityEvents.hurt`（就寝受击惊醒怒斥）。
- **导出**：`global.reimuRoutine`（`triggerSweep` / `triggerRest` / `triggerStroll` / `getAllStates` / `getStatus`；`isShrineMode` 为假时日常全部让位冒险模式）。
- 自己的 `sitDown` 先借座位桥 `sitAtCurrent(entity, 3.0)`，失败才用本地隐形盔甲架兜底。

### 3.2 `creaturechat_reimu_feed_quest.js` — 定时用餐 / 投喂 / 灵力 / 活动感知
- **饭点**：早 1000–3500、午 6000–9000、晚 11500–13800；去「博丽神社/餐桌」就座连吃最多 5 份（每份 取→等 10s→吃完），找不到桌/坐不下 → 原地就座连吃最多 3 份。
- **入口**：空手潜行右键（静默状态查询，不打印）、面板按钮 `reimu:feed_status`「投喂进度」。
- **灵力**：`global.reimuSpirit`（`getValue` / `setValue` / `add` / `consume` / `getStatus`），上限 200；投喂食物是主要来源。
- **其他导出**：`global.reimuFeed`（含 `stop`）、`global.reimuFeedQuest`、`global.reimuActivity.record(entity, summary, eventKey, ttlMs)`。
- **感知生产者**：`cchat:reimu_activity`（TTL 180s），把"刚吃完饭/在桌前没吃的/刚坐下休息"等活动事实注入 LLM 首轮。
- **离线补发**：玩家不在线时记录投喂增量，下次登录补发成就进度。

### 3.3 `creaturechat_reimu_adventure_mode.js` — 神社/冒险双模式 + 3D 伴飞
- **面板按钮（A）**：`cchat:reimu_adventure_start`「一同外出冒险」（门禁：好感 ≥2 **且** 灵力 ≥15）、`cchat:reimu_adventure_stop`「返回神社/结束冒险」。
- 冒险态：`FlyingMoveControl` + `FlyingPathNavigation` + 3D 物理转向；跨维度（含 `dynamicstage:stg_stage`）传送跟随；灵力消耗常规每 400 tick、关卡内每 200 tick；64 格内无玩家 400 tick 宽限后返乡。
- **导出**：`global.reimuMode`（`isShrineMode` / `isAdventureMode` / `startAdventure` / `canStartAdventure`）。**日常、特训入口都以 `isShrineMode` 为前提。**

### 3.4 `creaturechat_reimu_training.js` — 弹幕特训关卡（dstage）
- **关卡**：`reimu_training_1/2/3`（早苗 / 魔理沙 / 蕾米莉亚），灵梦**不跨维度**，用 `dstage template start <stage_id>` 传送玩家。
- **三星（三条件完全独立）**：生存满 45 秒（`durationSeconds`）、擦弹 ≥100 次（`grazeTarget`）、击破首领；结算文案与 Actionbar 全部读 `cfg`，不再有硬编码 60/100。
- **成长**：每星 hit_box −5%（1/2/3 星 −5/−10/−15%）、2 星起 graze_effectiveness +5%、3 星 +10%；永久 AttributeModifier，两条固定 UUID。
- **幻影机制**：关卡维度内敌机掉落经 `EntityEvents.drops` 拦截改为直接 `give` 玩家并清空掉落表；首领击破发 `single_use` 符卡 + `vacuumStageDrops` 每 10 tick 吸附范围内 item 实体；首领自定义名 `[幻影]`。
- **注册**：指令 `/hcdrs` 与别名 `/cchat`（`training` / `spirit` / `combat` 三棵子树）；下拉 `cchat:training_select`「弹幕特训: 请选择关卡 ▼」（好友/灵力门禁），无 dropdown API 时降级按钮 `cchat:training_stage1`。
- **钩子**：`global.onDanmakuGraze` / `global.onBossDefeated`（由 `startup_scripts/graze.js` 与 STG 胜利事件回调）；导出 `global.reimuDanmakuTraining`。
- **消耗**：单次 30 点灵力（`TRAINING_SPIRIT_COST`）。

### 3.5 `creaturechat_reimu_debug_command.js` — 开发者调试面板
- **指令**：`/cchat debug reimu <action> [uuid]`（也接受 `<uuid> <action>`）、`/reimumotion [uuid]`。
- **动作**：`status`、`motion`、`adventure`、`cook`、`meal`、`sweep`、`rest`、`stroll`、`stop`、`reset`。
- 结果一律经 `global.cchatDiag.sendPanel` 输出单份完整报告；`global.reimuDebug`。

### 3.6 `creaturechat_reimu_shrine_barrier.js` — 破魔圣域结界
- 以赛钱箱/「博丽神社/灵梦小憩」为中心：生成拦截半径 36（或结构边界 +8）、感应驱离 32、核心弹开 18；每 40 tick 对侵入敌对怪造成 4 点破魔魔法伤害。
- **2026-10-24 YH 放行规则**：`youkaishomecoming` 命名空间仅拦截 `youkaishomecoming:small_fairy`；其余 YH 实体允许生成和进入，不清除仇恨、不驱逐、不施加斥力或结界伤害。原版与其他模组继续沿用原有敌对生物判定及友好/驯服/未激怒中立生物豁免；生成和巡检共用 `isHostileMonster`。
- **玩家生成受阻提示**：通过 `ServerEvents.command` 记录玩家直接执行的 `/summon` / `/minecraft:summon`，通过方块/物品右键与实体交互记录刷怪蛋（含 `EntityTag.id` 覆盖类型）；实际拦截时按同维度、同 tick、同类型及 Forge 生成原因匹配，仅向该玩家发送「博丽神社结界阻止了该生物的生成。」。自然生成不提示；纯服务端脚本，可随 `/reload` 加载。
- **本次验证**：`reimu_shrine_barrier.test.cjs` 7 项回归通过；`rhino/ShrineBarrierRhinoCheck.java` 使用已安装 Rhino 验证 KubeJS 的 `getTime` / `getNbt` 重命名、Java 刷怪蛋类型判断及玩家提示路径通过。属于宿主替身检查，尚未执行游戏内 `/reload` 或实机验收。
- `EntityEvents.spawned` + `ServerEvents.tick`；`global.shrineBarrier`（`isProtected` / `register` / `getBarriers` / `isHostile`）。

### 3.7 `creaturechat_structure_location.js` — 结构发现 / 家绑定 / 地点系统
- **面板按钮（A）**：`cchat_structure:set_home`「设为家」、`cchat_structure:set_sub_location`「设为次级地点」（占位提示"例如:卧室"）。
- **维护地点名**（`CreatureChatEvents` location facade）：`博丽神社/餐桌`（旧名 `饭桌` 自动迁移）、`博丽神社/卧室`、`博丽神社/赛钱箱`、`博丽神社/厨房`、`博丽神社/归家点`（daily_routine 侧另有 `博丽神社/归家点`）。
- 餐桌/卧室/厨房/赛钱箱均为**扫描自动定位 + 旧点失效自动移除**；赛钱箱额外在 `global.shrineBarrier` 注册结界。
- `EntityEvents.spawned` + tick；`global.reimuLocationHelper`（`getHome` / `pauseAutoLocation` / `resumeAutoLocation` / `isBedroomFurnitureAt` / `isDiningFurnitureAt` / `refreshDiningLocation` …）。

### 3.8 `creaturechat_reimu_food_catalog.js` — 全物品食物审计
- `ServerEvents.tags('item')` 扫描已注册物品，按营养/饱和度/复杂度分类，重建 `hcdrs:food/*` 系列标签，并导出 `kubejs/exported/reimu_food_catalog.json`（每 `/reload` 刷新，一次 reload 一份审计）。
- `global.reimuFoodCatalog`。投喂逻辑在 3.2 消费。

### 3.9 `creaturechat_reimu_spell_action.js` — 符卡编辑面板
- **面板按钮（A）**：`cchat:reimu_edit_spell`「修改符卡」。

---

## 4. 注册面总索引

### 4.1 互动面板按钮（玩家点击，共 11）

| ID | 标签 | 注册脚本 | 门禁 |
|---|---|---|---|
| `cchat:stand_still` | 原地等待 | tea_action | 常驻 |
| `cchat:stand_up_btn` | 站起身 | tea_action | 常驻 |
| `cchat:stow_hand_btn` | 收起手持物 | backpack_action | 主手非空 |
| `reimu:feed_status` | 投喂进度 | feed_quest | 仅 shrine_maiden |
| `cchat:reimu_edit_spell` | 修改符卡 | reimu_spell_action | — |
| `cchat:training_select` | 弹幕特训: 请选择关卡 ▼ | reimu_training | 灵力 ≥30、好友 ≥1 |
| `cchat:training_stage1` | 弹幕特训: 早苗 (奇迹之夜) | reimu_training | 上述降级分支 |
| `cchat:reimu_adventure_start` | 一同外出冒险 | reimu_adventure_mode | 好友 ≥2 且灵力 ≥15 |
| `cchat:reimu_adventure_stop` | 返回神社/结束冒险 | reimu_adventure_mode | 冒险态 |
| `cchat_structure:set_home` | 设为家 | structure_location | NPC 在结构内 |
| `cchat_structure:set_sub_location` | 设为次级地点 | structure_location | 常驻 |

### 4.2 LLM 扩展动作（`%%ACT%%`，共 5）

| 动作 | 参数 | 注册脚本 |
|---|---|---|
| `cchat:commit_task` | JSON `{candidateToken, target, quantity, fulfillment}` | reimu_promise_task |
| `cchat:sit_down` | `"A"`~`"F"` 或 `"NONE"` | tea_action |
| `cchat:stand_up` | 无 | tea_action |
| `cchat:stand_still` | 无 | tea_action |
| `ysm:apply_presentation` | 预设 ID | ysm_presentation |

### 4.3 脚本层感知夹具生产者（共 5）

| 生产者 ID | 源脚本 | TTL |
|---|---|---|
| `cchat:jev_pipeline` | jev_intent_engine | 60s |
| `cchat:jev_deepturn_pipeline` | jev_intent_engine | 60s |
| `cchat:reimu_activity` | reimu_feed_quest | 180s |
| `cchat:seat_scan` | tea_action | 60s |
| `cchat:promise_task`（别名 `cchat:reimu_promise`） | reimu_promise_task | 600s |

> 一次性先验事实另走 `KubeJSEventHelper.emitPerceptionFixture` / `triggerActorChat(player, npcId, msg, priorFact)`（特训、投喂、活动反应均用此法），不占用生产者 ID。

### 4.4 指令（共 7 组）

| 指令 | 注册脚本 |
|---|---|
| `cchat status` / `cchat diag` | fsm_diag_server |
| `cchat offline on\|off\|status` | offline_mode |
| `cchat debug reimu <action> [uuid]`、`reimumotion [uuid]` | reimu_debug_command |
| `hcdrs training\|spirit\|combat`（别名 `cchat …`） | reimu_training |
| `shout <message>`、`tell_reimu <message>` | localized_chat |

> `cchat` 根节点由 4 个脚本分别挂不同子树（status/diag、offline、debug、training），互不冲突。

### 4.5 `global.*` 跨脚本 API

| 全局对象 | 定义脚本 | 主要消费者 |
|---|---|---|
| `cchatLog` / `llmLogError` / `publishNpcMessageSafe` … | util_log | 全部 |
| `cchatFSM` / `jevEngine` | jev_intent_engine | Jev 自身 |
| `creatureChatSeat` / `cchatSeatBridge` / `ensureStandUp` | tea_action | daily_routine、feed_quest、ysm |
| `reimuProtection` | tea_action | PROTECT 链路 |
| `reimuSpirit` / `reimuFeed` / `reimuFeedQuest` / `reimuActivity` | feed_quest | training、adventure_mode、tea_action |
| `reimuMode` | adventure_mode | daily_routine、training、debug |
| `reimuRoutine` | daily_routine | reimu_debug_command |
| `shrineBarrier` | reimu_shrine_barrier | structure_location |
| `reimuLocationHelper` | structure_location | 自身 + 全体地点读取 |
| `reimuDanmakuTraining`、`onDanmakuGraze`、`onBossDefeated` | reimu_training | `startup_scripts/graze.js` |
| `reimuFoodCatalog` | reimu_food_catalog | feed_quest（分类） |
| `cchatBackpack` | backpack_action | JEV STOW/HOLD_ITEM |
| `cchatPromiseTasks` / `reimuPromiseTasks` | reimu_promise_task | 任务控制器 |
| `cchatDiag` / `collectFsmDiagnostics` | fsm_diag_server | reimu_debug_command、client |
| `cchatOfflineMode` | offline_mode | 全局模式判定 |
| `cchatYsm` | ysm_presentation | — |
| `reimuDebug` | reimu_debug_command | 客户端面板 |
| `cchatEntityLifecycle` | entity_lifecycle | — |
| `reimuFeedBridge` | startup_scripts/reimu_feed_bridge.js | feed_quest（反射 `ReimuEntity.feedCD`） |

---

## 5. startup_scripts / client_scripts 关联件

| 脚本 | 作用 |
|---|---|
| `startup_scripts/graze.js`（priority 10） | 擦弹/中弹判定；经 `player.persistentData.cchat_live_graze` 与 `global.onDanmakuGraze` 把计数同步进服务器脚本上下文 |
| `startup_scripts/reimu_feed_bridge.js` | 反射读取 `ReimuEntity.feedCD`（这些 API 只在 startup 环境可用，server 侧经 `global.reimuFeedBridge` 消费） |
| `startup_scripts/stage_dimension_state.js` | dstage 维度进出状态持久化（特训/冒险跨维度判定依赖） |
| `startup_scripts/danmaku_no_knockback.js`、`mob_battle_music_marker_firework.js`、`llmcore_purpose_registry.js`、`kjs_item_registry.js`、`register_sounds.js`、`keybind.js`、`yh_classic_control_camera_scroll.js` | 弹幕击退、MBM 时间线 marker、LLMCore Purpose 注册、物品/音效注册、按键与相机监听（Forge 监听需重启客户端）。`achievement.js` 为空占位文件，不参与加载逻辑 |
| `startup_scripts/yh_classic_lockon_bridge.js` | 首次加载注册 HIGHEST 的客户端 tick / render tick 输入守卫，在 LockOn NORMAL 监听前调用可重载 `global.yhClassicLockOnGuardInput`；新增或修改注册后需重启客户端 |
| `client_scripts/creaturechat_fsm_diag_client.js` | FSM 面板客户端（LDLib UI + 三个网络通道的发起/回传） |
| `client_scripts/lockon_radar_sync.js`、`danmaku_radar.js`、`yh_classic_control_camera.js`、`smartkey/smartkeytest.js`、`dim_sync.js`、`keybind.js`、`mob_battle_music_marker_test.js` | Viewpoint Radar 读取 YH 的有效鼠标平面及确认锁定目标，登出清除雷达目标。其他脚本负责弹幕雷达（Curios memory 物品缺失时禁用）、经典控制相机、维度同步等客户端表现。 |
| `client_scripts/smartkey/yh_classic_camera_prompts.js` | 根据当前绑定显示 YH 弹幕战锁定、切换目标和切换鼠标平面的提示，另提供 CMDCam 镜头操作提示。 |
| `client_scripts/yh_classic_lockon_aim.js` | classiccam 自有镜头下仅物理 Z 允许锁定；松键/菜单/失焦/死亡释放；临时禁止鼠标位移与 T/直接鼠标飞行切换，退出镜头/登出恢复原开关，重载保留会话。独立选敌默认使用 LockOn `findNearby`，创作者可用 `global.yhClassicLockOnSelectTarget(context)` 完全替换，或调用受 Z 门控的 `global.yhClassicLockOnTryTarget(entity)`。2026-10-24：将当前锁定实体通过 `YHStgClient.setSpellAimTarget(entity/null)` 同步为服务端校验的符卡瞄准目标；切换目标同步、释放清除、重载去重，缺接口警告一次并保留客户端锁定。不实现屏幕连线/XZ/高差筛选，固定方向弹型不被强制改写 |

---

## 6. 测试与回归入口

```powershell
# 全量（Rhino 执行脚本 + LLM 日志检查 + node llm_error_reload）
.\kubejs\tests\run_cchat_checks.ps1

# 纯逻辑/静态断言（改动这些脚本后必跑）
node --test kubejs/tests/creaturechat_tea_action.test.cjs      # 就座锚点/偏移断言
node --test kubejs/tests/reimu_food_roles.test.cjs kubejs/tests/creaturechat_rhino_syntax.test.cjs
node --test kubejs/tests/creaturechat_entity_lifecycle.test.cjs
```

- Rhino 套件的扫描规则：文件名含 `creaturechat` / `reimu` / `structure_location`。**新增不符合该命名的相关脚本必须同步更新 `run_cchat_checks.ps1` 的筛选规则**，否则不进回归。
- `node --test` 只做 V8 语法与替身断言，不证明实机行为；实机验收仍需 `/kubejs reload` 后进游戏。

---

## 7. 跨脚本协作主链路（速查）

```text
玩家发言
  ├─ localized_chat: 16 格内点名 → 本地化广播
  ├─ jev_intent_engine: Jev1 意图 → Jev1.5 选 resolver / DeepTurn → Jev2 终审动作
  │     ├─ HOLD_ITEM/STOW_ITEM → backpack_action（物理换手）
  │     ├─ SIT_DOWN/STAND_UP   → （见坑位 #3，实际由扩展动作 cchat:sit_down 生效）
  │     └─ 先验 fixture cchat:jev_pipeline 注入主 Chat
  ├─ chat: 主模型台词；可用 %%ACT%% 扩展动作（commit_task / sit_down / stand_up / stand_still / ysm:apply_presentation）
  │     └─ sit_down → tea_action 座位扫描 → actuallySitOn（座椅方块）/ sitOnGround（就地）
  └─ reimu_feed_quest: cchat:reimu_activity 活动事实 + 灵力结算

日常（无玩家交互）
  ├─ reimu_daily_routine: tick 分段 → 打扫(赛钱箱)/午饭(餐桌)/就寝(卧室)
  │     └─ 就座借 creatureChatSeat；MOVE 控制权借还有借有还
  ├─ reimu_shrine_barrier: 生成拦截 + 驱离 + 破魔扣血
  └─ reimu_structure_location: 地点自动定位 / 失效自愈
```

---

## 8. 已核实的坑位（改脚本前先读）

1. **盔甲架骑乘偏移是 1.48125，不是 1.75。** 原版 `Entity.positionRider()`：`乘客脚底Y = 座鞍Y + vehicle.getPassengersRidingOffset() + passenger.getMyRidingOffset()`，其中 offsets = `bbHeight × 0.75`。标准尺寸盔甲架 bbHeight=1.975 ⇒ 1.48125；Small=0.9875 ⇒ 0.740625；灵梦（`YoukaiEntity → PathfinderMob`）未重写 `getMyRidingOffset()`，取 0。旧注释臆测 1.75，导致坐鞍位置整体偏低。当前实现：原地下垫 `entity.y − 1.48125`；座椅入座 `座位方块表面 − 1.48125`（普通 `farmersdelight:tatami` 是全高实心方块、餐椅/沙发同，表面 `ty+1.0`；楼梯 `ty+0.5`）。`makeStandUp` 的 `+0.1` 微抬救不了陷进方块的实体——**锚点算对才是正解**。
1b. **榻榻米要分两种，别一刀切。** `farmersdelight:tatami`（TatamiBlock 无 shape 覆写）= 整格实心方块，表面 `ty+1.0`，是正常座位；`farmersdelight:half_tatami_mat` / `full_tatami_mat` 的碰撞箱都是 `Block.box(0,0,0,16,2,16)` = **只有 0.125 格高**，若按方块表面算座鞍会把乘客抬到浮空 0.8+ 格。当前 `getSeatKindAndPriority` 按 `_mat` 后缀只排除这两种席子，普通榻榻米保留；席子上改走原地下垫，脚底落在实际所站表面上。
2. **两条"坐下"入口半径不同**：`cchat:sit_down` 扩展动作扫 **10 格**；`daily_routine` 借 `sitAtCurrent(entity, 3.0)` 只扫 **3 格**；`feed_quest` 饭桌就座用 `sitAtCurrent(entity, 8.0)`。看到"明明有椅子却不坐"先查半径。
3. **JEV 的 `SIT_DOWN`/`STAND_UP` 全局动作目前是空转**：`creaturechat_jev_intent_engine.js` 调 `global.reimuTea.sitDown/standUp`，但全库没有任何脚本定义 `global.reimuTea`（历史上已移到 `tea_action` 的座位桥）。真正生效的是扩展动作 `cchat:sit_down`。要修请把这里改成 `global.cchatSeatBridge`，**这是已知待办，不是新 bug**。
4. **`sitOnGround`/`sitDown` 的本地隐形盔甲架兜底只在座位桥失败时触发**；正常路径是 `actuallySitOn` 锚定座位方块。调试"坐下位置不对"先看日志走的是哪条（`生成隐形座鞍入座成功` / `mount rejected`）。
5. **`llm_error_reload` 检查读的是运行中实例的 `logs/kubejs/llm.log.error`**：reload 边界之后残留的既有错误（例如 `REIMU_DAILY_REACTION event=rest-start` 的活动反应提交异常，feed_quest.js:1337 `entityUuidString` 路径）会让该检查失败，与本次脚本内容无关，需要实机 reload 后才可能清空。
6. **`creaturechat_reimu_food_catalog.js` 每次 `/reload` 都会全量重扫**并覆写 `kubejs/exported/reimu_food_catalog.json`，别把它当手工维护文件。

---

*本文件随脚本变更同步更新；如与代码冲突，以代码为准并把差异写回此处。*

## 2026-10-12 classiccam / LockOn 简单联动

- `yh_classic_control_camera.js` 仅导出严格的自有游戏镜头状态（绑定启用、YH classic 模式、非退出阶段、场景身份一致）；不再认领其他调用方镜头。恢复优先绑定原生 KubeJS 日志并保留 class-filter 失败回退。
- 替换持续 `getYRot` 报错的 `yh_classic_lockon_aim.js` 原型：左键不触发，只按 Z 允许锁定；不使用玩家朝向冒充屏幕鼠标方向、不新增高度差阈值。射击方向与三维追踪由原系统负责。默认选敌仍受 LockOn 原有距离/视角/视线配置约束，屏幕方向由近到远的理想策略尚未实现。
- 独立选敌回调返回 Entity / null / undefined 分别表示请求目标 / 解锁 / 保留；回调存在时完全替换默认策略。缺少 LockOn 或 API/策略异常只记录一次对应警告，不阻断相机。
- 新增 startup 输入桥接防止 LockOn 的 T 键在同 tick 内重新启用鼠标移动；保存并恢复玩家原临时开关，不改持久配置。镜头模式下无 Z 时 O/Tab 不绕过门控；Z 下手动切换仍可用。
- 验证：`tests/classic-lockon/run.ps1` 17 项、`tests/camera/run.ps1` 28 项及真实 CMDCam/Brigadier/Component 互操作通过。`tests/client-console/run.ps1` 的全部客户端脚本编译阶段通过，后续 CChat 面板共享 console 隔离测试失败，属于未改动脚本已有问题。
- 已写入实例目录，**本次需重启客户端**注册新 startup 桥接；未执行游戏内重载或实机输入验收。备份 `backups/classic-lockon-20261012-124309`，详见 `docs/review/2026-10-12-classic-camera-lockon-glue.md`。

## 2026-10-06 经典镜头退出与宣言模板修复

**2026-10-07 客户端日志保护（native-log-v5）**：扫描全部 8 个客户端脚本，现有 5 个使用日志的文件 `yh_classic_control_camera.js`、`creaturechat_fsm_diag_client.js`、`keybind.js`、`mob_battle_music_marker_test.js`、`smartkey/smartkeytest.js` 均改为保存 `Java.loadClass('dev.latvian.mods.kubejs.script.ScriptType').CLIENT.console`，不再读取共享 console。即使 AUI 已覆盖该名称后再加载脚本，也能取得原生日志对象；镜头保留日志异常隔离。未改 AUI JAR、共享 console 属性、server/startup 脚本或玩家设置。新增客户端脚本应在自身函数作用域采用同样绑定。26 项镜头回归与原生互操作、全部客户端脚本 Rhino 编译、4 项面板/按键覆盖前后回调测试通过，备份旧脚本可复现失败；尚未执行实机重载。备份 `backups/client-console-guard-20261007-170951`，详见 `docs/review/2026-10-07-client-console-guard.md`。

**2026-10-07 实机证据补充（16:56–16:57）**：sync-trace-v4 已加载，开启绑定后连续八轮 YH 模式事件触发自有镜头启动请求、停止请求与释放完成，期间没有 classiccam off；自动同步链路已有日志支持，画面恢复和操作手感仍待玩家确认。另直接核对安装版 AUI JAR：其自带 global.js 声明 `let console = window.getConsole()`，ApricityJS 在 KubeJS 客户端 topLevelScope 执行该脚本，且 Window.Console 没有 info，确认 AUI 页面作用域隔离缺陷。未修改 AUI JAR；详细调用链和证据边界见 `docs/review/2026-10-07-camera-console-ownership-fix.md`。

**2026-10-07 sync-trace-v4 诊断补充**：玩家确认手动 on/off 正常，但 YH 模式自动联动仍异常。客户端脚本新增自动事件次数、tick/轮询次数与提前返回条件，记录 YH 状态变化、自动模式事件、自有镜头停止请求和释放完成；无参数 classiccam 同时显示计数。仅状态变化写日志，不逐 tick 输出。本次未修改自动绑定语义，不能算自动联动已修复。25 项原回归及互操作通过；直接加载已安装 YH/KubeJS 的真实 `ClassicControlModeEventJS`，确认 event.classic 与 event.isClassic() 在 true/false 两态都正确，排除 bean 属性转换猜测。需要重新加载客户端脚本后，沿玩家原入口切换 YH 模式取得日志。备份 `backups/classic-camera-sync-20261007-165347`。

**2026-10-07 console-v3 修复**：文件和已加载 feedback-v2 均未回退。实机 16:02:53 的 ApricityUI 日志确认全局 `console` 已被替换为没有 `info` 方法的 `Window.Console`；经典相机启动成功后的日志抛错进入启动失败分支，删除自有场景引用，导致自动退出、平移、滚轮全部失效。`client_scripts/yh_classic_control_camera.js` 现捕获加载时的控制台对象、隔离所有日志异常，并将成功日志移出启动异常处理块。旧版可被新增断言稳定复现，新版 25 项脚本场景及 Java 控制台替换/原生场景/命令互操作通过。已遗留镜头需手动 `/cam stop` 清理一次；依次 `/kubejs reload client_scripts`、`/cam stop`、`/yhstg classiccam on` 后复测 YH 模式联动。未重置高度/偏移或自动更改已保存的绑定开关，未执行游戏指令。详见 `docs/review/2026-10-07-camera-console-ownership-fix.md`。

**10:20 反馈热修补充**：已确认实例 KubeJS 的 `CommandSourceStackMixin` 隐藏原版 Supplier 签名，脚本 `sendSuccess` 需要直接接收 Component。客户端相机命令已改为 `source.sendSuccess(Text.of(message), false)`，修复聊天栏打印 `ArrowFunction`；命令真实状态同时记录到客户端日志，加载标记为 `2026-10-06 feedback-v2`。此前测试替身错误地模拟了原版 Supplier，此次已纠正，并增加与安装版一致的 Rhino `HideFromJS`/`RemapPrefixForJS` + Component 参数、真实 Brigadier 命令检查。新测试可复现旧函数文本泄露，并检查 on/off 的状态和正文。只需 `/kubejs reload client_scripts` 加载，无需重启；未替玩家执行重载。

- `client_scripts/yh_classic_control_camera.js`：退出/关闭绑定时保留正在等待目标或平滑退出的镜头引用，tick 持续处理晚到的自有镜头；YH 状态读取失败时记录一次错误并释放自有镜头，事件钩子缺失时仍以轮询同步。其他调用方的播放、等待和淡入淡出阶段均保持占用；现代模式不再直接覆盖其他相机视角。
- `/yhstg classiccam`（无参数）新增 YH 实际模式、镜头归属及输入阻断原因。`on/off` 仅开关相机绑定，不切换 YH 战斗/操作模式。左 Shift+WASD 与滚轮只修改本脚本持有的镜头，输入计算保持原有行为；保存的高度与偏移未重置。
- `startup_scripts/yh_classic_control_camera_scroll.js` 保持原有监听注册。客户端脚本更新需重新加载客户端脚本或重启游戏；服务端 `/reload` 不等于客户端脚本重载。本轮未执行游戏重载。
- 补齐 `config/cmdcam/scenes/remilia_spellcard_show.json`，原样来自 CMDCam `examples/remilia`。它是 2000 ms 的 tracking 场景资产，调用入口为 `start tracking`，不是 `start preset`，也不会自动触发 YH 动画。原全局 JSON 目录与当前世界 NBT 镜头库均为空。
- 验证：`tests/camera/run.ps1` 使用实例同版 Rhino，通过 22 个脚本场景；另以真实 CMDCam 场景/选项、Java 布尔值、Map、UUID 验证平移、滚轮与退出，宣言 JSON 通过原生编译。旧脚本在“等待目标后退出模式”回归上失败。图形呈现和当前实机输入故障仍须玩家复测。
- 详情、调用命令与限制：`docs/review/2026-10-06-classic-camera-script-fix.md`。本轮未替换任何 JAR，也未改变 CChat 镜头门禁。

## 2026-10-05 Scene S0-S3 部署更新

目标源码：CreatureChat 根 0ce6612f、独立 Web d17f9cf。仅替换已验收代码，普通 Scene / 镜头门禁保持关闭；运行中的旧 Java 进程须完整重启才加载新实现。本次没有执行 /reload 或 Scene 实机运行。

| 文件 | 当前职责 |
| --- | --- |
| cchat_scene_contract.js | scene-1 版本、依赖、绑定、时钟与策略验证；不授权执行 |
| cchat_scene_host.js | 宿主能力/哈希预检、固定实体/观看者绑定、FSM 与相机窄适配 |
| cchat_scene_runtime.js | KubeJS Scene 轨道、all 屏障、PLAYING ready、预置文本、暂停/取消与独立清理监督 |
| cchat_action_registry.js | 镜头 v2 诊断与 cmdcam_start_bound v3；普通能力门禁关闭 |
| cchat_action_runtime.js | 真实资源推导、受限无身体镜头、Scene 身份/pin 与控制预检 |
| cchat_action_host.js | Java CameraBridge 接入、Scene 所需宿主操作与原归属清理 |
| cchat_action_tests.js | Scene 发布加载/诊断会话/运行控制的游戏侧复核与联合回执 |

Web 连接器另部署 scene_publication.py 及 server 配套模块，发布目录独立于日常运行资产。CMDCam/CreativeCore 保持原安装版本。


## 2026-10-05 Scene 哈希契约单文件修复

实例 `server_scripts/cchat_scene_contract.js` 已替换为根仓库 `3587d734` 的数值型 codePointAt 规范化实现。SHA-256：`8f4be3b4d903f3d5f3770dd0eb3a1507fb26657e486299bfbcc3a751fd72c32b`。备份：`D:\.Minecraft\mchxx\.minecraft\versions\归家之梦ReSt\kubejs\cchat_web_studio\deployment-backups\scene-hash-hotfix-2026-10-05T11-40-10Z`。generation 3 原已发布文件离线 Rhino 加载/哈希验证通过，资产身份未改；尚未重载脚本或取得游戏 loaded ACK。未替换 JAR、Web 构建或项目；Web 生成来源清单仍属于之前部署批次，后续完整部署需按生成器统一更新。


## 2026-10-05 Scene 连续台词替换

已部署根 741ab250 / Web cc38c00。仅更新 cchat_action_tests.js 的 Scene 发布适配，使用既有 queuePolicy FORCE，让到点的新句替换旧句，保留实际发送失败检查。普通 NPC API 默认策略未改；不取消正在处理的 LLM。脚本 SHA-256：`18eafea4366492518007eae1125a9f7f9b1f70d85b410642781b667842a231d1`。Web 对话编辑说明同步更新。备份：`D:\.Minecraft\mchxx\.minecraft\versions\归家之梦ReSt\kubejs\cchat_web_studio\deployment-backups\scene-text-replace-20261005T143618Z`。未执行 reload 或重启游戏；运行中脚本需下次加载后生效，尚无新实机回执。


## 2026-10-05 Scene 流程画布增量部署

更新 Scene 契约、宿主、运行器及动作宿主／注册表／运行器／诊断桥，共七个脚本。新增 scene-2 结果分支、玩家选择、并行汇合和实际公共地点的修订冻结；保留 scene-1 与台词 FORCE 顶替。Studio 同步画布编排与 scene-2 发布模块。旧 JAR 及其镜头宿主保持，未复制源码新版镜头适配器。

来源快照：`af17ca6d18683b076db733686fdd84e381f71fe1b9d78eb0fa27a86b26342fc6`。备份：`D:\.Minecraft\mchxx\.minecraft\versions\归家之梦ReSt\kubejs\cchat_web_studio\deployment-backups\scene-canvas-20261005T155828Z`。安装文件已核对；未执行 reload／游戏启动，本轮尚无实机 scene-2 回执。

5200 Studio 服务重启被自动审批策略拒绝，Python 发布模块仅磁盘更新，待手动重启服务；游戏脚本也尚未重新加载。

## 2026-10-08 玩家选择组件与 Story 拒绝诊断

根仓库 0af36188 / e8f8723e，Web 测试配套 df74357。实例 server_scripts/cchat_action_tests.js 使用 Component.literal + setStyle + ClickEvent 原生组件构造选择，实际构造探测代替 Serializer.fromJson 重载/完整签名探测。server_scripts/cchat_story_runtime.js 把拒绝子场景及其原因汇总到顶层 reason/reasons，供当前 Web 显示。

2026-10-08 00:20:02 已替换两脚本并核验源/实例 SHA-256 一致：cchat_action_tests.js = 455FBB3A89E35AB82ECCC292714E7B8C9A81783F6148F98232891C42D5A9077D；cchat_story_runtime.js = 85114FA4B21FCAA401A6B627EE0E9B1C4205CB7885587212E05DCDDD57DB2026。备份及部署记录：kubejs/deployment-backups/choice-native-builder-20261008-002002/。现有 generation 3 Story manifest 前后哈希一致。

验证：真实安装 Rhino/Minecraft/Mojang mappings 的生产选择组件构造与投递捕获通过；Story Node 13/13、Web IO/Scene/Story Node 46/46、包含 choice 的浏览器/Python/生产运行器联动通过。部署时尚无新回执；其后实机重载、加载和选择成功证据见下一段。

**00:21–00:23 实机补充**：context `2e1120ad-1afb-4624-b009-f1b887cb4f94`，00:21:29.883 服务端重载无 KubeJS 错误；Story/三个 Scene 均 loaded。客户端日志显示两组原选择文本；Scene `8040bc68-7530-4bc1-a627-ef260d9aa98f` 的 participate 与 `1036c4f3-3139-44a6-805c-b9a80161bb10` 的 choose_path 均 completed、offered=true、answer=investigate，作答者与绑定玩家一致。用户确认选择成功。后者调查 MOVE 轨道分别因既有 lifecycle.max_ticks=1200 以 MAX_TICKS 取消，清理 confirmed；这不是选择/加载失败。点击反馈 Unknown 另由下述标准模块修复。

## 2026-10-08 Scene 玩家选择引擎模块与 Skill 工作流

来源：根 `26c99072`，Web 部署/回归 `1e80f8f`、skill `eb33d0f`。新增 `server_scripts/cchat_scene_choice.js`，统一选择组件、投递和选择命令；`cchat_scene_host.js` 默认接入，`cchat_scene_runtime.js` 继续核对玩家/context/期限并在选择回执增加原 name，`cchat_action_tests.js` 移除专用选择桥。无需每段剧情重新注册自由脚本或命令，直接使用 Scene choice 节点与选项 ID 出口。KubeJS 引擎层职责，没有新增 Java 调度器。

Unknown 根因是把 Supplier 函数传给安装版 KubeJS 的 `sendSuccess(Component, boolean)`；现改为直接传文本组件，成功反馈为“已选择：”加原选项名称。组件构造继续使用原生 Component/Style/ClickEvent。

2026-10-08 00:39:38 完成脚本增量部署；源/实例 SHA-256 一致：choice=8851ce0ef0105b94c30cdab086863fdf889c2044b4881df76f69c17a26165b54，host=0fcb7de853d0c3106b6e7b4ef6237af4adef411271486bd37e1b31f95e104d6f，runtime=ede4992a76de340d2edf474feba76fa41c2410f273beacb9e66b6d70355fc8a3，action_tests=793dbe5faaff496cead6ffa8cdb6384faf2359ac2cec15526489b61282bad294。备份/记录在 `kubejs/deployment-backups/scene-choice-engine-20261008-003938/`。实际部署 JSON 中 Story 已是 generation 4、source_hash=sha256:565f8831b5115b2f22b194a2651072d28bc2b99fa89a7f450e32e1fc734c3f78，manifest 哈希保持；原说明误沿用旧回执写成 generation 3，已更正。未替换 JAR 或重建 Web/生成来源清单。

验证：根 choice/Story/语法 87/87、Web IO/Scene/Story/部署 52/52、authoring/native兼容/编译 20/20；安装 Rhino/Minecraft/实际映射完整选择模块及类型化 Component 反馈通过，安装 Rhino Scene 运行器和浏览器/Python/生产运行器联动通过。新模块及反馈待下一次 /reload 后实机核验，旧选择回执不当作新模块验收。

`creaturechat-author` 已补“自由脚本原型→复用/补齐真实引擎节点→规范化原生数据→行为验证→技能经验记录”的工作流与 choice 使用经验，并安装到 `C:/Users/qq237/.codex/skills/creaturechat-author`；不会自动执行、注册或无损转换任意自由代码。根交付记录：`D:/IdeaProjects/creature-chat/docs/review/2026-10-08-player-choice-rhino-deployment.md`。


### 2026-10-12 OYSM 0.4.0 / YH 0.34.0 preset 切换

`creaturechat_reimu_debug_command.js` 的绘马演练使用 `global.cchatYsm.applyPreset` 与
完整 `youkaishomecoming:shake_the_ceremonial_wand`，由 global.cchatYsm.applyPreset 调用 OYSM 的服务端契约。
已存 10 项预设一次性转换到 OYSM 文件，模型 scope 为 youkaishomecoming/remilia/main 和
 touhou/reimu2.0.5.ysm/main；后续编辑由 OYSM 原生 editor 完成。

### 2026-10-12 OYSM 0.4.1 / YH 0.34.1 稳定性补丁

`cchat_reimu_daily_engine.js` 的默认模型路径补齐 `/main`，喝茶和挥御币常量改为
`youkaishomecoming:drink_tea_leisure`、`youkaishomecoming:shake_the_ceremonial_wand`。
`kubejs/exported/cchat_reimu_engine_graphs.json` 和 `cchat_reimu_routine_asset.json` 中的调用参数
同步切换到这些完整 preset ID；发布资产递增 generation，并按编译器规则重算内容 hash。
修复实机日志中 `source_daily_rest` 反复出现的 `YHYSM_PRESET_MISSING:drink_tea_leisure`。
这次是调用数据的一次性更新，没有向模组或脚本加入旧 ID 兼容读取，CreatureChat JAR 不变。
旧文件及转换记录保存在 `mods/backup/oysm-0.4.1-model-catalog`。
离线检查覆盖原生目录/应用/释放以及两个实际发布资产的 preset 引用和内容 hash，28 项通过；未代替实机。


2026-10-12：OYSM HCD 0.5.0 / YH HCDRS 0.35.0 将模型绑定、preset 应用、动画/参数请求和 owner 清理统一到 OYSM。World Director 使用 entity.ysm 事实与 ysm_presets 目录，适用于任意绑定模型的实体。CChat Java 不变；旧通用脚本入口已删除，persona 注入仍保持关闭。

### 2026-10-15 琪露诺 Stage 1 Loquat 化

.7 通关提示（当前）：返回物品成功发放后，通过 execute as UUID run tellraw @s 向该玩家发送绿色“你已击破关卡，使用物品返回主世界”。满背包成功掉落也提示；发奖失败时不提前提示，补发成功再提示；沿用每玩家已领取状态，重载、重复死亡或后续 tick 不刷屏。26 组安装版 Rhino 行为回归与语法检查通过，新增多人、满背包、重试、实例隔离与提示去重覆盖。此前 .6 已于 23:12:02 加载，23:12:33 有 main target defeated 和 return item granted，证实发奖命令成功；日志本身不证明物品已拾取。.7 提示需 /reload 后验证。

.6 发奖修复（当前）：.5 的 23:05:47、23:06:40 日志已确认 Boss 击破，发奖失败来自 give 裸 UUID 的玩家参数解析，不是满背包。现使用 execute in dynamicstage:stg_stage as UUID run give @s kubejs:touhou_return_to_overworld 1；活动 Minecraft 1.20.1 GiveCommand 核对满背包会掉落且返回成功，不重复补发。已保留 MainTargetDefeated/ReturnEligible/ReturnRewarded 原状态，同一未重建区域 /reload 后会补未领取者，无需重打；已重建区域不跨实例补领。25 组安装版 Rhino 行为回归与语法检查通过，新增旧命令负对照、满背包一次掉落和持久失败补发；.6 实机掉落待验证。下述 .5 为此前功能记录。

当前 runtime=2026-10-15.5：四波按结构本地 +Z 平面 13.5/17.5/35.5/49.5 触发（含等号），X/Y 仅用于实例 boundary 隔离，不再球形判定。TriggerPlayer 保存来源；AD 妖精生成当 tick 及后续逐 tick 通过原生 setTarget/NeutralMob 怒气接口选择本实例最近有效玩家，排除创造/旁观/死亡，取消旧 30 格限制；YH Boss 保留 8 tick 开场。主要目标第 4 波 Cirno 需同时核验类型、区域与 Boss 槽位标签；isBeaten 或普通死亡确认后，给胜利时同实例存活非旁观玩家各发 kubejs:touhou_return_to_overworld×1。区域持久化 MainTargetDefeated、ReturnEligible_<UUID>、ReturnRewarded_<UUID>，防重载重复；失败每 20 tick 补发，晚到者不领奖。脚本 priority:10 先于 stage_key_items 的 beaten discard 读取确认。22 组 Rhino 行为回归、语法和 NBT 审计通过；.5 发奖尚待实机。未改 NBT/模组，也不追溯推断已消失的旧 Boss。

平面版 .4 实机日志：22:50:44 加载，22:51:12/12/15/16 四波生成完成，22:51:16 开场完成；latest.log 有同刻台词和 22:51:27 的 Cirno Victory。未专项验证多人目标切换；该日志不作为 .5 发奖验收。以下按历史版本记录此前排障，球形和 AngryAt-only 已由当前规则替代。

.5 已于 23:05:13 在 server.log 确认加载，77/77 服务端脚本加载、0 errors/0 warnings；本次读取尚无击破/发奖记录，不能将成功加载视作奖励实机通过。

2026-10-15 实机接通：用户已确认；server.log 于 22:39:16 加载 runtime=2026-10-15.3，22:39:18/27/29/31 记录四波 spawn complete，22:39:32 记录 Boss 开场流程结束。本段加载后的日志无新关卡脚本异常。两处实际接口陷阱、阶段日志排障和恢复方法已同步到 kubejs/skills/stage-nbt-author；下文“待确认”为此前排障时状态。多人、重建和崩溃恢复未另做专项实机验收。

2026-10-15 二次实机修复：22:32:12 重载后坐标异常消失，22:32:29 出现 getGameTime 不存在，流程已到保存 Triggered 后的生成函数。核对活动 KubeJS LevelMixin，其 @RemapForJS 将 Minecraft 游戏时钟重命名为 getTime；已修补刷与 Boss 延迟两处调用。测试替身加相同注解后复现原错，runner 检查活动 JAR 映射，再通过包含四波中断恢复的 10 组行为回归。脚本增加 runtime=2026-10-15.3 加载标记、每波生成完成/首次失败与开场完成日志，失败重试不逐 tick 刷屏。已触发未刷怪的区域在 /reload 后继续，无需清存档或重建；实机恢复仍待新日志。

2026-10-15 首次实机修复：日志确认 Loquat/plugin 与关卡脚本已加载，但实例重建起每 tick 的 Number(origin.x/y/z) 被 Rhino 的重映射同名字段/方法绑定阻断，抛 FieldAndMethods.getDefaultValue 空实例异常。已改为 Vec3 的显式 x()/y()/z()；增强 Java 替身后先复现相同异常，再通过绑定负对照与原 9 组回归。首次脚本尚未写入触发标志，游戏内 /reload 后即可重新靠近检测点验证；真实生成与 Boss 开场恢复仍待实机确认。本轮未改 NBT 或模组。

2026-10-15 完成补验：使用 execute summon 保留原始实体 finalizeSpawn，再逐项追加标签；每槽位持久化、失败间隔 20 tick 补刷，仇恨逐 tick 更新，Boss 成功生成后 8 tick 开场。开场选择本区域 Boss 与当前附近玩家，玩家离开时等待；0 点伤害返回 0 不重复开场。安装版 Rhino 的 9 组 Java host doubles 行为回归及完整 NBT 对比通过。部署官方 Loquat 2.1.5 / Kiwi 11.10.3 / Lychee 5.2.1 和 Dynamic Stage 1.6.5-cirno.2（以原定制 JAR 为底，仅替换 overlay 补丁类和版本号，保留所有其他条目），未做 Forge 实机验收。详情与重启步骤见 [迁移记录](../review/2026-10-15-cirno-stage1-loquat-migration.md)。

新增 `server_scripts/battle/danmaku_battle/cirno_stage1_loquat.js`：接管 `touhou:level1` 中四组独立球形接近触发、原始敌人数量和生成坐标、琪露诺开场伤害/台词以及局部 `AngryAt` 目标绑定。触发状态保存在 Loquat 区域 attached data，并按 Dynamic Stage 实例区域 UUID 加实体标签，因此不会跨实例串线，也不依赖固定世界坐标。`level1.nbt` 已移除旧命令方块、红石中继器和结构保存方块，保留场景与方块实体并新增四个 `minecraft:box` Loquat 区域。原始 NBT 备份位于 `backups/cirno_stage1/level1.original.nbt`。


## 2026-11-15 LockOn / YH 统一选敌筛选

- 新增 `client_scripts/yh_lockon_targeting.js` 和 `server_scripts/battle/yh_lockon_targeting.js`：显式接入 LockOn EXTERNAL 筛选，服务端直接调用 YH 现有 `GrazeHelper.isUntargetedPlayerSpellTarget`，不复制敌我规则、不以查询创建战斗会话。
- 仅订阅玩家每 5 tick 扫描附近实体，范围受 YH 当前 64 格上限约束；仅 UUID 集合/维度变化时同步。换世界/重生/重载/登出清旧快照，退出 EXTERNAL 退订。
- LockOn 0.2.2 的初选、Tab、直接 API 与保持统一筛选；原 `lock_on_all_entities` 改为 `target_filter`，实例设置 EXTERNAL。只读候选 API 为后续自动敌机 HUD 预留，本轮没有绘制 HUD 或标记开关指令。
- 原生生产规则/Handler 26 项、Node 103 项、安装版 Rhino 103 项及 BiPredicate 互操作、经典锁定 26 场景通过；BDFL 审查通过。新 JAR 已部署，旧件在 mods/backup；未重启/重载、未实机验收。详见 `docs/review/2026-11-15-lockon-yh-targeting.md`。

## 2026-11-15 LockOn 战斗显示、队色与 Ping Wheel 清理

- 修改 `server_scripts/battle/yh_lockon_targeting.js`：读取已有 `YHStgApi.isInDanmakuSession`，将只读战斗状态加入快照及变化检测；不更改允许锁定的实体集合，不创建战斗会话。
- 修改 `client_scripts/yh_lockon_targeting.js`：通过 LockOn 0.2.4 的独立显示回调安装 YH 战斗条件，非战斗时隐藏普通标记及手动锁定目标的边缘箭头，换世界/重载/登出时清理回调。显示状态初始关闭，等待有效服务端快照。
- 当前整合包 EXTERNAL 模式下，手动开启 YH 战斗模式、NPC 会话或 PvP 均视为战斗；HOSTILE/ALL_LIVING 独立模式不绑定 YH 显示条件。队伍颜色由 LockOn 原生读取计分板，脚本不复制队色表。
- 移除 Ping Wheel 的专用 `assets/pingwheel/textures/ping.png`、两份独立配置及按键残留；没有专用 KJS 脚本可删。旧 JAR 仅归档到 `mods/backup`，活动模组目录不再加载它。
- 验证与部署详情见 `docs/review/2026-11-15-lockon-combat-team-markers.md`；新增 Java API 需要完整重启客户端，未代重启或热重载。

## 2026-11-15 LockOn / YH 战斗刷新修复与客户端显示偏好

- 修复 `server_scripts/battle/yh_lockon_targeting.js` 的生产错误：当前 KubeJS 不提供 `ServerLevel.getGameTime()`；改为订阅玩家自己的 tick 计数，每 5 次玩家 tick 扫描一次，订阅时仍立即发首份快照。不再依赖世界时间方法，重新订阅重置计数，登出删除状态。
- 修改 `client_scripts/yh_lockon_targeting.js` / `server_scripts/battle/yh_lockon_targeting.js`：移除多余的玩家弹幕战总门槛及状态同步，仅依据 YH `GrazeHelper.isUntargetedPlayerSpellTarget` 的逐实体结果显示目标。因此普通敌对怪物、敌对小妖精及已交战 NPC 无需玩家进入弹幕模式也能标记；和平中立 NPC 与盟友继续排除。
- LockOn `0.2.5` 将已有 `target_markers.auto_mark_targets` 明确作为整项新图标功能的开关，关闭时也隐藏已锁定目标的边缘箭头，保留原世界空间锁定准星。`/lockon markers on|off|toggle` 保存同一客户端偏好。
- 桥接回归逐次触发真实数量的 tick，覆盖扫描周期、重订阅、普通敌对与 NPC 敌我切换；并直接核对安装版 YH 选敌策略与 Rhino Java 引用恒等行为。
- 发布映射修复合并 amend 于同一 `0.2.5`：向 SpecialSource 继承解析提供完整 Minecraft 类路径，增加直接 SRG 正负例门禁，避免反向映射功能测试掩盖旧包的 28 个漏转成员。交付、配置与验证边界见 `docs/review/2026-11-15-lockon-client-marker-config.md`。

## 2026-11-15 LockOn 0.3.0 长按连续锁定原生化

- `client_scripts/yh_classic_lockon_aim.js` 移除物理 Z 判定、目标发现/重复重锁及镜头退出时解锁；只保留镜头鼠标控制协调、经典模式下的 YH 符卡瞄准同步。独立跟随镜头不启用 STG 瞄准，锁定键与目标生命周期统一归 LockOn 原生。
- `startup_scripts/yh_classic_lockon_bridge.js` 继续在原生处理前协调鼠标与符卡瞄准；不消费锁定/Tab 按键，不自行选敌。旧的无使用方 selector/try-target 脚本包装一并删除。
- `client_scripts/smartkey/yh_classic_camera_prompts.js` 在镜头内外读取同一实际绑定，提示短按锁定/解锁、长按连续锁定，删除固定 Z 提示。
- 原生 0.3.0 采用约 0.5 秒长按识别；仅按住时自动重锁，松开即解锁。当前目标有效时无额外扫描，空目标每五客户端 tick 重试；敌我、范围与视线继续沿用现有接口。回归与交付边界见 `docs/review/2026-11-15-lockon-030-continuous-lock.md`。
