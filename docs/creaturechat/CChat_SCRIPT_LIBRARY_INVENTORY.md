## 弹幕关卡、镜头与翻滚

- `battle/danmaku_battle/cirno_stage1_loquat.js` 在本地 Z ≥ 13.5 开启第一波。第 2–4 波等待本实例前序波的所有槽位生成完毕并确认击杀，区块卸载和重载保留进度。详见 [琪露诺关卡迁移](../review/2026-10-15-cirno-stage1-loquat-migration.md)。
- `client_scripts/yh_classic_control_camera.js` 在战斗预设中央切回默认时结束脚本拥有的镜头，交还原版视角。开启竖平面瞄准时可进入临时第一人称，离开时恢复之前的视角。
- `battle/yh_dabr_dodge.js` 区分普通伤害和弹幕保护窗口。足额手动翻滚中的擦弹由 `startup_scripts/graze.js` 转发给 `battle/yh_roll_graze_time.js`，将该维度降到 4 TPS，维持 120 tick 后用 30 tick 恢复。TimeClock 的所有权豁免允许触发者和所属弹幕按正常速率推进。

## CChat 关系数值管理指令

- `cchat/actions/cchat_relation_admin.js` 提供权限等级 2 的 `/cchat_script relation`。可读取、设置或增减好感、信赖与气氛，默认使用准星目标和执行者，也可指定 NPC 与在线玩家。
- 命令沿用关系账本的迁移、持久化与实际差值反馈。回归覆盖权限、目标选择、上下限和错误处理。

## 伤口护理与清醒值

- `cchat/actions/battle_damage.js` 持久化伤口首次全覆盖的护理回执和药效时限。`cchat/actions/injury_care.js` 通过工具总线处理绷带、冷敷、药膏和身体刷，并向 `cchat/actions/bridge_feeding_fact.js` 和心愿运行时报告动作。`client_scripts/bandage_tool.js` 显示当前伤口和剩余药效，`startup_scripts/injury_care_items.js` 注册物品和模型。
- `cchat/wishes/cchat_wish_core.js` 和 `cchat/wishes/cchat_wish_runtime.js` 接入 `injury_care` 状态提供者。开放伤口和烫瘀伤触发对应心愿，护理完成或伤口愈合后结束。`bridge_feeding_relationship.js` 结算护理回执，接受醒后回放的正向 `scale`。
- `body_contact_state.js` 读取醉酒、战败、催眠与睡眠，`body_contact_lucidity.js` 管理叫醒、醒后回放、边界回执与宿醉。醒后通过原有关系结算记录一次越界，并写入 `rest:neg/boundary/impaired/` 羁绊。`touch_dialogue_focus.js`、`body_contact_decision.js` 和 `cchat/dialogue/body_morph_urge.js` 用清醒状态约束接触与衣物审批。`cchat/dialogue/cchat_pmx_touch_urge.js` 在不清醒时停发普通接触奖励，`cchat/actions/touch_tools.js` 在投喂前检查饮品资格。
- `cchat/actions/bridge_relation_display.js` 在关系槽后附加情境图标。`client_scripts/cchat_relation_feedback.js` 和 `client_scripts/cchat_relation_details.js` 分别接收情境变化和当前状态。深层友谊设计见 [深层友谊与考验](FRIENDSHIP_TRIALS_DESIGN.md)。
- 身体刷替换旧清洁刷 ID，Forge 缺失映射保留已有存档物品。涂鸦宽度按 Item Drag 探针和目标模型比例计算。工具动作、擦洗反馈、合成和心愿兑换共用身体刷。
- 身体接触脚本从 JSON 文本读取醉酒等级数组。审批和护理检查遇到暂不可用的状态读取器时，等待脚本加载完成。
- `startup_scripts/massage_ball.js` 注册带有体素外壳的按摩球，配方使用黏液球和羊毛。`cchat/actions/bridge_feeding_seat.js` 将喂食面板的就座切换接到现有座位服务，并在起身时释放姿势。
- 模型数据脚本按 PMX 变体标识定位模型目录及各自的 sidecar，按哈希核对语义与战损几何。衣物状态识别普通版灵梦当前使用的目录名。

## CChat 私聊关系印象

- `cchat/actions/bridge_relationship_perception.js` 在生成请求时读当前玩家的关系账本和正式好感。NPC 清醒且看清玩家时，一对一私聊收到一句分档印象，气氛平常时省略气氛分句。事实使用 `P2_PRIVATE_WORLD_STATE`，仅传自然语言摘要。
- 好感在 10、30、60 分档，正式好感为负时描述为反感。信赖在 5、20、40 分档。气氛在 ≤−25、≤−8、≥15、≥40 分档。CChat 关闭对话追踪时照常计算。
- 12 项定向 Node 测试及安装版 Rhino 编译通过。Forge 47.4.16 使用 ReSt 的 CChat 及脚本向本机端点发送 5 条实际 CHAT 请求。两条可辨认私聊各有一句印象，气氛换档后更新。公开发言、隐身私聊和入睡私聊均无此事实。

## 照料工具门槛与关系数值速度

- `cchat/actions/bridge_feeding_relationship.js` 对互动好感采用 `0.25 + 0.005 × 信赖` 的正向倍率和 `0.25` 的负向倍率。信赖的正负倍率分别为 `0.12` 和 `0.20`。气氛按原事件值、部位递减和每 400 刻回归规则计算。食物、部位、日额度与回执在逐玩家账本结算。
- `config/care_tool_thresholds.json` 以（好感，气氛）配置拒绝下限与直接同意线。干湿海绵分别是（0，−18）和（0，0），按摩球是（4，−8）和（12，18），裁缝针是（8，−5）和（20，22）。任一项低于下限即拒绝，两项都达到同意线即通过。
- CChat Web Studio 的「数值管理」使用此配置文件。公共门槛适用所有有 CChat 角色的 NPC。可选的 `npcs` 按角色实体 UUID 保存各工具的独立门槛，缺省工具继承公共门槛。保存后执行 `/reload` 更新实机判定。
- 清醒且可认出玩家的 NPC 会在持工具按中键时先收到对应工具的请求，`touch_dialogue_focus.js` 收到许可才开屏并显示「对方默许你…」。关系低于下限时直接显示门槛，达到通过线时直接同意。只在中间区间调用 `body_contact_decision.js` 的 `tool_request`，按玩家、NPC 和工具缓存 200 刻，服务失败时按两条线的中点判定。从背后请求时，先等待 NPC 看清发起者。
- `cchat/actions/bridge_care_tools.js` 对本次获准工具继续检查拒绝下限。NPC 转身后仍可使用同一工具，跌破下限后撤销当前工具许可。界面内换用其他工具时按其门槛判定并显示结果。手指触摸通过通用申请处理，隐身海绵清洁保留免询问路径。
- `cchat/actions/surface_tool_bus.js` 与 `client_scripts/surface_tool_bus.js` 提供服务端和客户端表面工具注册表，F8 拖动保留食物采样、按摩敲击和耐久连续性，并按描述符分发缝补、护理、海绵及涂鸦笔工具。
- `kubejs/tests/care_tool_admission.test.cjs` 覆盖三个工具的直接通过、拒绝、边界缓存、异常降级和叫停。关系数值、擦洗与缝补的结算由 `rest_relation_display.test.cjs`、`surface_care.test.cjs` 和 `clothes_mending.test.cjs` 验证。
- 本次 103 项定向脚本回归通过。隔离 Forge 47.4.16 用拖拽采样验证了请求、明确拒绝、一次临界 JEV 同意与上背按摩结算。运行中的 ReSt 需依次执行 `/reload` 和 `/kubejs reload client_scripts`。

## 按摩与触摸的同部位奖励递减

- `cchat/actions/bridge_feeding_fact.js` 传入按摩区域，实例 `server_scripts/touch_dialogue_focus.js` 在手势完成时传入 PMX 识别的部位。`cchat/actions/bridge_feeding_relationship.js` 在 `rest:feeding_state` 按 NPC、玩家和部位保存最近结算，左右肩分别计数。
- 同一部位连续结算的正向好感、信赖和气氛按 100%、50%、25%、0% 发放，间隔满 400 游戏刻后恢复。现有每日额度仍适用。红晕续印继续按原手势处理，越界及粗暴动作仍按原判定扣分。
- 定向 Node 回归 76 项通过，三份服务端脚本通过安装版 Rhino 编译。隔离 Forge 存档验证同肩递减、续印去重、换肩全额、400 刻恢复。已更新 ReSt 脚本，运行中的存档在服务端重载时加载。

## CChat 收起态关系数值与圆环反馈

- CChat `0b3801da` / Forge `1.4.0-dev+29+1.20.1`。`cchat/actions/bridge_relation_display.js` 同时提供 `slotMetrics` 和 `slotRings`。对话气泡展开时，右上关系框容纳三枚圆环。头顶气泡收起后，每枚环下方直接显示当前数值。数值更新时，变化的弧段在 2.4 秒内闪亮并渐退。
- 1940 项 Java 单测、7 项脚本测试和 Forge 构建通过。默认皮肤与蓝色资源包在 Forge 47.4.16 隔离存档验证了展开、收起、增减高亮及侧栏按钮。ReSt 已安装新 JAR，运行中的实例在下次启动时加载。

## CChat 对话关系圆环

- CChat `96235e44` / Forge `1.4.0-dev+28+1.20.1`。`cchat/actions/bridge_relation_display.js` 为心形、盾牌、表情各提供一个圆环。好感和信赖按 0 至 100 填充，气氛按照正值 0 至 100、负值 0 至 −50 各自映射。精确数值可在「查看关系」读取。
- 同一排布局用于头顶气泡、底部对话栏和侧边对话卡片。Forge 47.4.16 隔离存档用 ReSt 脚本和贴图实测短句、长句、全零和底部对话栏。1936 项 Java 测试及 43 项脚本测试通过，新 JAR 已放入 ReSt。

## CChat 关系数值变化反馈

- `cchat/actions/bridge_feeding_relationship.js` 在互动或管理员改级结算后，按账本差值向对应玩家发送 `rest:relation_feedback`。`cchat/wishes/cchat_wish_runtime.js` 复用此反馈发送实际心愿奖励差值。读档同步、气氛自然回归和无变化的回执不触发提示。
- `client_scripts/cchat_relation_feedback.js` 在右侧直接绘制有变化的关系图标和彩色加减号。潜行或在身体触摸界面按住 Shift 时，通过 KubeJS 的 `PaintScreenEventJS.text` 绘制带正负号的数值。同一 NPC 450 毫秒内的变化合并，2.6 秒后消失。

## CChat 气泡数字与外框

- CChat `5b98657d` / Forge `1.4.0-dev+27+1.20.1`。气泡标题栏内绘制关系图标及其对应数值，发言冲动有有效进度时沿气泡外沿显示。紧凑卡片保留图标。
- `cchat/actions/bridge_relation_display.js` 在 dev+27 起绑定三项账本数值到图标槽。旧 dev+26 继续接收贴图槽。1933 项 Java 测试、41 项脚本测试和安装版 Rhino 投影验证通过。ReSt 已换入新 JAR，游戏内显示待重启验证。

## CChat 互动关系图标

- `cchat/actions/bridge_relation_display.js` 注册当前玩家的三枚对话气泡图标和「查看关系」按钮。心形与盾牌各用五档填充，表情随气氛正负切换。贴图在 `assets/rest/textures/gui/relations/`。
- `cchat/actions/bridge_feeding_relationship.js` 将三项关系数值设为客户端可见。`client_scripts/cchat_relation_details.js` 读取 CChat 按接收玩家投影的快照，显示正式友谊等级及好感、信赖、气氛原值，打开期间随同步刷新。

## 灵梦左袖互动权限

- `server_scripts/body_contact_sleeve_permissions.js` 接入 MmdSkin 的 `BodyManipulationApi`。管理员可用 `/reimu_left_sleeve <目标UUID> <alt|pull|remove> <allow|deny>` 调整当前命令执行玩家与目标之间的左袖权限。三个选项分别控制放宽袖子的形态键、布料拉动和拆卸规则。该脚本加载时无需预设限制。

## 2026-12-07 灵梦、早苗与幽々子全身清洁与按摩

- `config/skin_care.json` 为两份灵梦、早苗和幽々子设置皮肤区及外衣、裙摆和鞋等独立材质区。`deposition` 定义各类表面的干地速率、泥地增量、贴花范围和不透明度。`coveredBy` 阻止衣物下的皮肤积污，`layers.hiddenBy` 读取服务端已提交的衣物形态键。海绵按命中材质选区，旧存档的分区脏污和种子继续使用。
- 服务端 `cchat/actions/skin_care.js` 支持绑定了已配置模型的非玩家活体，可用模型的 `entities` 字段限制实体类型。出生、接触和每 20 tick 的已加载实体扫描都能发现绑定，只对匹配的实体执行常规积灰、入水清洗和贴花同步。
- `config/massage_regions.json` 为两份灵梦和幽々子各标定 21 个骨骼局部区域，早苗标定 19 区，`Body` 的足踝和脚尖骨骼均无皮肤顶点权重。幽々子的双腿和双足使用 D 骨，前臂使用有皮肤权重的 `手捩2`。`client_scripts/massage_surface.js` 和 `cchat/actions/massage_contact.js` 都按模型及区域校验材质，沿用朝向、部位标签、慢滚和快敲。
- `SurfaceCanvasApi` 统一绘制脏污、血污、热痕、伤口、绷带和颜料。客户端 `skin_care.js` 已删除，客户端 `battle_damage.js` 只负责衣物切口和射线探测。
- `tests/surface_geometry.py` 读取四份 PMX，验证所有皮肤材质的静止姿态顶点覆盖、骨骼、法线和命中。`tests/surface_care.test.cjs` 验证多实体、跨材质擦拭、存档迁移、16 槽贴花预算和按摩结算。`tests/run_cchat_checks.ps1 -SurfaceCareOnly` 用安装版 Rhino 编译相关脚本。心愿沿用原有 ID 和触发动作。

## 2026-12-06 逐玩家互动好感

- CChat `8bb74929`、Bridge `3092b3c` / `e462035`、实例玩法脚本 `dc8dbae`。Forge 加载 `creaturechat-forge-1.4.0-dev+25+1.20.1.jar`，SHA-256 为 `9bc23f77ce951102be49018a72c7e1ff18a852ee8cfbee93b5a64b6b01cf0d53`。
- `cchat/actions/bridge_feeding_relationship.js` 按 NPC 和玩家 UUID 结算 affection、trust、mood。`cchat/actions/bridge_relationship_promotion.js` 注册互动及餐食晋级条件，并同步管理员改级。下调至正等级时两项长线值回到目标基线，未加载的 NPC 按最后目标对齐。
- 服务端 `cchat/actions/touch_tools.js`、`cchat/actions/bridge_feeding_fact.js`、`body_contact_speech.js`、`touch_dialogue_focus.js` 和 `cchat/dialogue/cchat_pmx_touch_urge.js` 接入结算，客户端同步 `touch_dialogue_focus.js`。灵梦餐食、原地等待及特训分别更新 `cchat/roles/reimu/cchat_reimu_feed_engine.js`、`cchat/actions/creaturechat_tea_action.js`、`training/creaturechat_reimu_training.js`。
- 等待、保护、冒险与特训的执行端回归用例在 `kubejs/tests/relationship_gates.test.cjs`。直接右键投喂灵梦的实机验证使用生存模式，核对手中一份食物的实际消耗。

## F8 身体接触的面板入口

- `kubejs/config/body_contact_optional_models.json` 按模型目录名限制可选 PMX 的身体互动。`server_scripts/touch_dialogue_focus.js` 使用同一份玩家 UUID 名单过滤 CreatureChat 按钮、开屏、换目标和服务端接触许可。灵梦 A/B 的资源安装与绑定见 [ReSt 灵梦 A / B](../reimu-optional-model.md)。
- 玩家隐形期间，`cchat/dialogue/cchat_pmx_touch_urge.js` 把当前手势的触觉来源记为匿名，`touch_dialogue_focus.js` 释放朝向该玩家的注视。显形时仍在持续接触并被角色看见，才生成新的认人事实。
- PMX 触觉观察给 CHAT 提供自然部位、动作幅度、次数和松手状态。同一触摸者在 200 tick 记忆窗内对同一可辨部位连续使用同一手势时按起点计数，包括相邻发束和同侧衣袖；睡眠和来源只在实时触觉摘要说明一次，附近有可辨玩家时保留“没看清是哪位玩家”。原始坐标与权重仅在开启脚本的 traceSettlement 后进入调试日志。
- `startup_scripts/body_contact_opening.js` 在 Forge 打开 F8 前检查当前目标的准入回执。
- `server_scripts/touch_dialogue_focus.js` 单独授权松手后的姿态保持。站立催眠和睡眠中可依次保持两条手臂，翻身时由 MmdSkin 收回姿态。服装数据包定义穿回前置条件和 8 刻复位时间，`client_scripts/body_contact_item_wear.js` 将同款玩家 PMX 的本地目录映射到服务端模型 ID。
- `server_scripts/touch_dialogue_focus.js` 通过 MmdSkin 0.6.8 的 `BodyInteractionApi.interrupt(playerUuid, targetUuid)` 中断视野外的普通触摸。隐形、睡眠、催眠和已获准的接触允许角色走动，失去可达性时仍会退出。
- `server_scripts/touch_dialogue_focus.js` 在正面发起请求时取得驻足 Goal，同意后沿用，拒绝、取消、超时或失去可达性时释放。普通 F8 与 CChat 面板都在获准后开屏，叫停后关屏。匿名接触中看清玩家时，另写 `rest:touch_recognition` 视觉事实。催眠免询问进入时等概率选择静默或一次随机反馈。
- `server_scripts/body_contact_decision.js` 将本次已同意普通触摸的事实传给可辨认来源的部位判定。触摸判定为推理和 JSON 共预留最多 1024 个输出 token。`server_scripts/body_contact_stop_action.js` 向普通 CHAT 提供绑定当前接触的叫停动作。
- `client_scripts/touch_dialogue_focus.js` 在世界动作栏显示请求、冷却、超时和状态变化，获准后打开实际目标的 F8。同意时显示「对方默许了你的行为」，中途叫停立即关屏并显示「对方不想让你摸下去了」。抽中嫌恶时直接向目标 PMX 请求 3 秒嫌弃表情。

## 妖归击倒动作

- `server_scripts/yh_beaten_pmx.js` 读取妖归实体的 `isBeaten()`。已绑定 PMX 的角色播放 `3d-skin/CustomAnim/beaten.vmd` 一次，保持末帧，恢复时还原之前的动作或重新应用当前类型规则。
- 倒地期间，普通中键、Shift+中键和 CChat 面板可直接打开触摸界面。服务端暂停触摸叫停和准入冷却判定。NPC 恢复行动时强制关闭界面，再发起一次 CHAT 选择是否再战。空手触摸、海绵和按摩球的已确认接触可进入该次判断。多人同时打开时每名 NPC 只发一次恢复 CHAT，优先采用已认出的真实接触者。
- Bridge `9224c37`。四份服务端脚本与一份客户端脚本已部署。170 项脚本测试通过，安装版 Rhino 编译通过。存档内请重载服务端和客户端脚本，实际复战及台词表现待游戏内验收。

- MmdSkin 0.9.2 从 `kubejs/data/rest/mmd_body_profiles/reimu_clothes.json` 加载灵梦的模型部位和动作。通用脚本 `server_scripts/body_contact_morph_rewards.js` 读取 `kubejs/config/body_morph_rewards.json`，按已完成的规则 ID 给操作玩家发物品。
- Item Drag 0.5.2 提供 PMX 表面右键事件。`startup_scripts/body_contact_item_wear_events.js` 将事件交给客户端的 `body_contact_item_wear.js`。服务端同名脚本验证选中物品和目标部位，并提交形态键切换。灵梦的蝴蝶结通过头顶发丝区域佩戴，成功时扣除一件。

## F8 连续触摸的对话

CChat dev+23 的公开事件 CHAT 在生成台词时也可为本次触摸选择继续、仅退出、退出并对本玩家禁摸 200 tick，或退出并开战。动作来自 KubeJS 为该触觉事实注册的 `EVENT_SCOPED` 选项。只有认出了原触摸者且其当前可交战时才提供开战。妖归角色对原触摸玩家发起弹幕战。

MmdSkin 0.6.14 默认用中键打开身体互动，进入后中键拖动平移镜头，Esc 退出。普通中键和面板点击都会向清醒角色请求触摸，从背后发起也会等到答复。普通请求被拒后仍可用 Shift＋中键从视野外偷偷接近。对话中明确禁止继续触摸的冷却对两种入口都有效。若在第一个手势前被看见，该角色直接拒绝。客户端对实际目标调用 MmdSkin `DigitalHumanApi.setMoodOwned`，以 `rest:touch_refusal` 持有 `skeptical` 表情 3 秒。表情脚本提交 `c426f79`。已进入的手势仍由对话决定是否中止。睡眠、催眠沿用原有入场条件。普通请求被拒时三种反馈等概率出现。脚本提交 `782d259`。

- Bridge `4523068` / `63685ec`。客户端 `smartkey/body_contact_prompts.js` 对准可触及的 PMX 角色时显示当前触摸绑定和 Shift 组合，等待时提示取消请求，开屏后按空手或拖拽物品显示手势、镜头、快捷栏和物品操作。`smartkey/ui_toggle.js` 将该组归入「交互与工具」。186 项 Bridge 测试、安装版 Rhino 编译和 SKP API 检查通过。客户端脚本重载后生效。
- Bridge `21fd2b0`。准星指向可互动的 CChat 实体时，提示当前聊天键，主手有物品时另提示潜行键加聊天键来展示物品。触摸界面在快捷栏外只显示一条拿取指引，光标进入九格时显示三种拿取数量和退出键，暂停镜头提示。189 项脚本测试及安装版 Rhino 编译通过。
- Bridge `d65ed75`。普通触摸准入的 ACTION_DECISION 最多等待约 6 秒。超时、无有效结果或判定名额已满时，按当前玩家与 NPC 的正式好感走 0%、25%、50%、75%、100% 兜底，依次对应负等级、0、1、2、3 级。关闭、替换或失效的会话立即取消自己的准入判定并释放名额，过期回包不会开启新会话。193 项脚本测试及安装版 Rhino 编译通过。

JEV 读取实测动作分档，脚本在每次符合条件的手势上结算一次 urge。抚摸使用表面移动速度、拉扯使用被抓表面点的位移、捏动使用形态权重变化量；轻、中、大三档分别乘以 0.6、1 和 1.8。CHAT 的每个可用动作都带完整回复示例。CHAT 返回显式动作时直接执行，仅在属于本次触觉事件的公开台词缺少触摸动作时，由 JEV 读取完整台词补选一次。已有动作、取消、旧会话和无关发言跳过补判。仅在原触摸者已被辨认且当前可交战时允许开战。补判失败保持本次状态，播放期间合并后续触摸。脚本提交 `e3990f9`。

清醒角色在偷偷触摸过程中回头认出玩家时写入具名事实。触觉发言仍绑定原玩家、NPC 和本次界面，关屏或换目标后旧回复失效。普通 CHAT 和作者脚本也可调用既有的叫停接口。

## 灵梦肩背按摩与物品接触

- Item Drag 0.5.0 提供渲染后的物品工作端与碰撞半径。 `startup_scripts/massage_ball.js` 注册按摩球，黏液球与任意羊毛可以合成。对清醒灵梦获准后，从身体互动快捷栏拖出即可使用。
- `config/massage_regions.json` 的三处骨局部坐标取自存档模型「不思幻式灵梦r18改」的身体三角面。左肩淡蓝、右肩淡紫、上背金色。`client_scripts/massage_photon.js` 维护 Photon 光点，`client_scripts/massage_surface.js` 将命中和短时波纹绑定至同一动画骨骼。静止模型从左右侧面可接近对应肩部，从后方可接近上背。
- `server_scripts/cchat/actions/massage_contact.js` 在既有物品拖动和身体互动许可内，按连续样本判定慢滚或快敲。相对骨骼的移动与物品世界位移均需成立。一次连续动作只结算一次，原地按住不会重复结算。松开后仍可显示已结算的短时反馈。
- `bridge_feeding_fact.js` 使用角色自己的 itemUse 权重。普通物品接触结束乘 0.6，完成一遍慢滚乘 1.5，快速敲击乘 3，吃完一份沿用乘 20。刷新轨迹只更新事实。物品模块提交 `8ca31e5`，玩法脚本提交 `17d5e65`。灵梦真实 PMX 的三个标定点、受击方向、安装版 Rhino 和 Photon 已离线校验；画面和手感待存档内验收。

实机首次拖球时区域表未传入客户端，脚本在创建光点前报错。修订 `7038d22` 将配置原文传给客户端解析，在投影位置显示部位名称，并记录已创建的光点和服务器结算的动作。存档已加载 Item Drag 0.5.0。

灵梦正面已记录创建左右肩 Photon 光点。使用 Forge 47.4.16 安装包复核实机标签重载歧义后，`da47393` 改用单一的 `drawWordWrap` 入口，文字层单独处理异常。普通物品拖动、粒子和声音可独立继续。

ReSt 存档实测通过。玩家确认可见标记，渲染日志记录左肩、右肩和上背光点；同一只灵梦的服务端日志记录三区快敲及上背慢滚。现版短波纹随骨骼移动。

## 触摸方向与 JEV 结算

- Bridge `63151cb` 与 CChat 示例脚本 `5feade1e`。五份服务端脚本已写入实例。顺重力拉动可整理部位和向零回调形态键时，PMX 感知报告部位、方向、动作幅度及可测的耗时。CHAT 自行表达角色反应，ACTION_DECISION 按本次动作、已知关系和角色边界选择结果。
- 具名获准的整理可得到照料奖励，也可判为普通、太重或「帮了忙但太急」。最后一种在每日额度内增加 1.5 好感，信赖增量为 0，气氛减 5。轻微玩笑沿用容忍度，明确拒绝优先。三档幅度保留，最终回执只结算一次。
- 睡眠或催眠期间海绵仍能清洁，角色无法用海绵的对话动作叫停。物品触碰、敲击、按摩的 itemUse 冲动按当前感知策略乘 0.1。
- Bridge 161 项和 CChat PMX 31 项测试通过。安装版 Rhino 编译了五份实例脚本。实例保留 Stage 1/2 好感存储改动，游戏内落账需要含 `registerRelationMetric` 的 CChat 构建。

## 灵梦的局部材质与清洗

- Bridge `f4d1bbe`。服务端按当前触摸目标受理干湿海绵；已进入未询问会话的玩家可擦洗双肩、上背、小腿及雨雪层，叫停后立即停止。睡眠目标接受海绵表面命中。首个命中绑定 `itemUse` 事件的公开 CHAT 与 JEV 叫停。客户端用 ApricityUI 支持的日志方法完成覆层同步。

- 绷带用共享的 `skin_paths.js` v7 计算预览和落带。在有 PMX 邻接数据的近点按连续三角面走，分开的表面拒绝连接。ItemDrag 松手结算当前链，退出或右键取消会清掉预览，握手晚到可在下一次有效拖拽 TICK 接续。
- `body_morph_urge.js` 在清醒 NPC 衣物审批完成时复核触摸许可、在线玩家及实际衣物，成功交付与感知共用 `transitionId`。护理申请共用工具用途表，冷敷物和湿刷子命中有效伤处后向事实桥报告 `WOUND_COOLED`，一次拖拽对同一 NPC 记一次。

- MmdSkin 0.9.25 的 `SurfaceCanvasApi` 通过通道、笔刷和统一贴花接口绘制静止 PMX 空间中的表面内容。Item Drag 把拾取三角面的静止坐标传给 `client_scripts/touch_tools.js`，`server_scripts/cchat/actions/touch_tools.js` 将已校验的命中提供给玩法。
- `client_scripts/touch_tools.js` 用 ApricityUI 兼容的 `console.log()` 记录触摸模式拖拽汇总。日志异常时照常提交松手或取消，客户端重载可替换清理失败的旧处理器。
- 表面刷沿用 `kubejs:cleaning_brush`。`startup_scripts/surface_brush_state.js` 保存刷毛颜色和蘸水状态，`cchat/actions/injury_care.js` 按副手和耐久切换清洁、上色及液体涂刷，并按当前用途检查接触许可。旧涂鸦笔的注册和配方已移除。
- MmdSkin 0.9.32 的画布擦除结果提供颜料颜色和擦除量。刷毛饱和后用累计混色上色。右键水源洗净，刷毛保持湿润 12 秒。湿痕最长约 4 秒，副手桶的液体使用对应贴图，淡色保存在画布上。Item Drag 0.6.2 支持拖动时更新刷毛 NBT 和拾取水源。
- 表面刷与拖拽会话使用安装版 KubeJS 的 `getNbt()`、`setNbt()` 和 `getTime()`。回归用安装版 Rhino 检查持刷、混色、冲洗和干燥，并保留物品的其他 NBT。
- 蘸水使用原版玻璃瓶的水源射线与水标签判定。触摸模式复用空桶的服务端方块命中校验，在右键时检查遮挡、距离与方块互动权限。蘸水恢复刷毛耐久，水源留在原处。
- `config/skin_care.json` 标定灵梦的双肩、上背与双小腿。`server_scripts/cchat/actions/skin_care.js` 将分区脏污强度和纹理种子写进实体存档。干地走动会缓慢积灰，泥巴、灰化土、耕地等加快累积；干湿海绵在同一区域连续擦动可清洁该处。实际浸水达到 0.75 格或站在完整水源中并随水面浮动时，每 5 tick 检查一次。连续 60 tick 后开始洗，每秒清洁各区 5.5 个百分点。
- 脏污、热痕、血污、伤口、绷带和颜料由 MmdSkin `SurfaceCanvasApi` 同步渲染。表面工具注册表由 F8 客户端和服务端按工具描述符路由。

存档实测已确认上背按揉和快敲会显示动作提示，皮肤能留下两个同时可见的独立红晕。服务端用统一的 tick 记录落点和时长。持续滚动按摩球时，每再滚过 0.85 PMX 单位且间隔至少 8 tick，可再留一个红晕。每个角色最多保留 11 个，另 5 个材质覆盖位置留给脏污。动作结算和 urge 仍按原手势计次。对应提交 `25b7c08`、`d408507`。

拖出按摩球后，部位文字、底部提示与 Photon 定位光点在前 30 个客户端 tick 显示，接下来 10 tick 渐隐。重新拿球会重新计时。拾取、命中波纹和皮肤红晕继续按实际接触生效。计时位于 `client_scripts/touch_tools.js`，标签和发射器分别由 `client_scripts/massage_surface.js` 和 `client_scripts/massage_photon.js` 更新；对应提交 `c337c36`。

- 实机核对：灵梦左右小腿分别被海绵擦净；17:14:35 入水，17:14:38 开始清洁，17:14:42 五区全部归零。水源识别改用 Forge FluidType，修正 Rhino 对 FluidState.is 的重载歧义（玩法 `529198c`）。

## 雨雪局部擦拭

- `server_scripts/cchat/actions/weather_wipe.js` 接收已准入的手指轻抚，`touch_tools.js` 传入拖拽海绵的有效表面采样。服务端按同一手势、材质索引和静止 PMX 坐标连线，把线段发给正在跟踪目标的客户端。手指半径 0.24、海绵半径 0.68，单位均为 PMX。
- `client_scripts/weather_wipe.js` 调用 MmdSkin 的 `SurfaceWeatherMaskApi.stroke`。独立控制水珠与流痕、湿膜、积雪及指尖带出的水。持续满强度降雨或降雪时，手指痕约 3 秒、海绵痕约 5 秒回填；遮蔽处沿用模型的自然消退。每个材质最多 32 段，近直线自动合并，与脏污/红晕的色层独立。临时视觉效果不写入存档。
- 已安装 MmdSkin 0.7.1（`e37564e`）和玩法脚本（`661bbc3`）。离屏验证用 ReSt 的灵梦实际 PMX 和打包材质程序核对左右肩，Toon 及 Iris 材质编译通过。整合包内的手感及观感待玩家验收。

## F8 投喂脚本

- Item Drag 0.4.0 可直接点底部九格快捷栏，左键选一件、Shift＋左键选整叠、右键选一半（向上取整）。物品工作端按玩家方块、实体触及距离拾取目标，右键支持原版使用和放置。取水和取餐时工作端发光、轻抖并播放粒子。`server_scripts/cchat/actions/touch_tools_blocks.js` 支持农夫乐事厨锅和盛宴，也按妖怪归乡成品锅所需的容器分餐，例如用小铁锅取一份锅装奶油马铃薯浓汤。盛好后同一次拖动可直接将食物移到嘴边。
- 取水成功后调用完整 Rhino 方法签名记录用桶统计和流体拾取事件，避免 Minecraft 的重载方法在统计阶段中断。
- 投喂自己复用 PMX 嘴部定位和玩家进食条件，未单独标定的玩家模型使用 `feeding_mouths.json` 的 `$self` 头骨范围。每份使用独立进食回执，选取的食物有余量时接着投喂，选取份数耗尽后收起模型。进食后的停留已从触摸事实与关系结算中移除。
- Item Drag 0.2.1 在拖动时优先绘制已绑定的主手 PMX，默认显示大小为 0.2.0 的 1.5 倍。互动界面中 Shift＋滚轮整体缩放，Shift、Ctrl、Alt 分别配合 X/Y/Z 与滚轮调单轴缩放、旋转、偏移。设置按物品和 PMX 资源保存到客户端 `config/itemdrag/display.json`。MmdSkin 0.6.13 提供装备网格和实际命中材质名。大勺工作端由 `assets/youkaishomecoming/itemdrag/work_ends/big_spoon.json` 标定。
- `startup_scripts/touch_tools_events.js` 转发拖动、拾取和骨骼对准事件。`client_scripts/touch_tools.js` 将勺尖引向动画嘴骨，上传命中点并播放口型。角色感知在 `bridge:apple_feeding` 中按拖动、实体和模型记录物品、材质、持续 tick 和 PMX 轨迹。空勺在一次接触结束时结算物品接触，食物满足嘴部停留条件后才扣一份。
- `server_scripts/cchat/actions/touch_tools.js` 使用服务端时钟结算投喂和扣物。将此文件移出脚本加载范围并执行 `/reload` 即可停用；恢复文件后再次重载即可启用。模型嘴部范围在 `config/feeding_mouths.json`。
- Bridge `2934a95`。所有已标定模型及自喂后备口型的进食椭球三条半轴放大至原来的 3 倍，配置由服务端同步给客户端，勺尖对准也使用扩大后的范围。已部署，执行 `/reload` 后生效。
- Bridge `c7d6638`。进食以拖拽物品碰撞体和当前帧的嘴部为准，碰撞体缺失时沿用 PMX 表面点；实际表面轨迹仍由拾取提供。5 tick 内短暂失去命中会保留进度，服务端只累计通过距离和遮挡检查的有效样本。同时修复倒地动画跟踪删除 Java 对象时的 Rhino tick 报错。177 项脚本测试和 3 份安装版 Rhino 编译通过。
- Bridge `42b0149` / `5caaa4c`。按 NPC 和触摸者累计真实投喂中断，逐次按 2×N 乘角色的 itemUse 权重，CHAT 接收实际累计 N；吃完或间隔超过 400 tick 后重新计数。关系账本沿用独立的 400 tick 内三次中断与 40 tick 宽限结算。背景方块和旧轨迹过期不会打断仍然有效的嘴部探针，探针事实不附旧袖口轨迹。180 项测试及安装版 Rhino 编译通过。
- 同目录的 `bridge_feeding_fact.js` 写入玩家互动事实并结算连续撤回的发言冲动，`bridge_feeding_seat.js` 通过已有座位接口处理请坐与起身。

> 2026-11-07 dev+9 空间判定撤回版已部署：两份空间脚本已删除，普通请求期 observer 与其他感知保留。2026-11-07 19:24:20 +08:00 确认游戏已退出后完成修订 JAR 替换及 SHA-256 回读（`cab3c37780b38d719e89559caf084658cfff47f9b7a200aded3c3cb970a48bee`），旧件归档到 `mods/backup`；未代启动，加载／实机待验收。下方 dev+7 部署信息仅为历史记录。

## 2026-11-29 博丽特训副本隔离

- `server_scripts/training/creaturechat_reimu_training.js` 只为 Dynamic Stage 已确认的特训模板和实例 UUID 建立会话。擦弹、首领和掉落按本轮实例结算。离开副本时清理旧会话和 BossBar，延迟退出也重新核对实例。服务端执行 `/kubejs reload server_scripts` 加载。

## 2026-11-23 Photon 尾迹渲染帧采样

- `client_scripts/windcut_photon_trails.js` 在每次人物渲染后更新 Photon `TrailEmitter` 的翼尖 Transform，并调用新增的 `TrailEmitter.sampleHead(partialTicks)`。KJS 以固定 `0.01` 格间距写入渲染帧历史点，粒子寿命仍按客户端 tick 衰减。Photon CPU Catmull–Rom 现按线段长度细分，避免快速移动时平方级顶点增长；曲线插值间距下限为 `0.05` 格。
- Photon 基准仓库 `D:\IdeaProjects\Photon` 仅修改已注册的 `TrailEmitter` / `TrailParticle`，没有新增 emitter 类型、反射或 JavaAdapter。活动 `mods/[光子] photon-forge-1.20.1-1.1.17.jar` SHA256 为 `20A6C31590DDA1153F26614B954DAA2CD4BB4BF68103EF646290B60BBE09AD6E`；旧 JAR 已移入 `mods/backup`，旧 SHA256 为 `3BD09A759744E9E3B3E7315EAAFA9DCD27945EF13331148E8B8169950560E5FB`。
- `python tests/spirit/run-trails.py` 通过 72 项安装 Rhino、原生 Photon/LDLib 构造、历史节点、曲线、SRG 坐标和清理回归。当前只有离线和夹具验证，没有高刷新率 GPU、光影或性能实机回执。加载新 Photon JAR 需要完整重启客户端，之后脚本参数修改仍可用 `/kubejs reload client_scripts`。

## 2026-11-19 Booster 短按接入翻滚动量

2026-11-22：`server_scripts/battle/yh_dabr_dodge.js` 为所有获准的纯上下翻滚接入 YH 的范围消弹。在起手位置仅调用一次，默认 3 格，可设 `vertical_erase_radius=0` 关闭；左右、斜向和冷却拒绝不调用。耗尽灵力的成功翻滚同样消弹但没有弹幕保护；认证试炼由 YH 跳过。没有改写弹幕归属或速度。

2026-12-03，`client_scripts/windcut_photon_trails.js` 在 Forge `AFTER_ENTITIES` 为本地滑翔玩家采样 PMX 骨骼。常见腰部和躯干骨骼使用 `kubejs/config/windcut_trails.json` 的 `pmxDefaults`，按模型指定挂点时优先使用 `pmxAnchors`。挂点使用 MMDskin 0.6.0 含整模滑翔姿态的实时世界矩阵。当前帧没有有效骨骼时使用通用起点，YSM 渲染时使用现有挂载路径。

`windcut_trails.json` 的 `fallbackInset` 将 PMX、YSM 及原版的通用尾迹起点沿各自的后方轴向身体收近半格，后移距离不足半格时收至挂点平面。

实机日志记录 PMX 分支在读取 `LocalPlayer.getUUID()` 时停用。模型查询改为通过 KubeJS 的 `player.profile` 读取玩家 UUID 和名称。

实机切换到 TDA Miku Evil Witch 主模型后，补录主模型与 NCHL 变体各自的 ID。未配置的模型会记一次日志。挂载和回退日志在发射器更新后写入。

2026-11-22：`client_scripts/windcut_photon_trails.js` 为滑翔中未匹配专属模型的风切、灵梦装甲和魔理沙装甲保留一条 Photon 尾迹。YSM 后备挂点相对 Root 枢轴向后偏移 1.25 格（缩放前），跟随整条父骨链；缺命名 Root 时选 AllBody、唯一顶层骨或渲染原点。无模型时按玩家朝向取后方位置。装备样式读 Booster 槽物品与 Active，专属模型沿用原骨骼挂点，切换时旧轨迹淡出。

2026-11-22：`server_scripts/battle/yh_dabr_dodge.js` 按起手时的 DABR 机体方向区分灵梦 Booster 翻滚：纯 W/S 沿上下轴做碰撞扫掠并闪移，保留三轴速度；A/D 沿侧轴用 `setDeltaMovement` 追加一次冲量（推进中 7.5，普通滑翔 0.75）。斜向输入只取侧向冲量。按键和鼠标手势共用这项判定。

`client_scripts/keybind.js` 在首次检测到 Booster 按下时立即启动推进，松开停推。推进中按方向键即可翻滚。`client_scripts/smartkey/smartkeytest.js` 同步显示“按住推进”。

`server_scripts/battle/yh_dabr_dodge.js` 为所有成功翻滚提供普通伤害保护（当前 4 tick），不拦绕过无敌的伤害；弹幕保护仍需足额灵力。

2026-11-20：`client_scripts/yh_dabr_dodge.js` 与 `server_scripts/battle/yh_dabr_dodge.js` 允许装备推进器时照常使用 DABR 鼠标翻滚手势。两种输入在起手时采样 DABR 的 yaw、pitch、roll，共用机体方向换算、装备位移、碰撞、灵力与冷却。只有按键触发额外的客户端旋转播放。

2026-11-20：`client_scripts/yh_roll_playback.js` 收到成功回执后，在渲染帧开始时用 DABR 三参数 `changeElytraLook` 转动本地玩家 400 ms。OpenYSM 通过 `hcdrs_flight_follow.js` 读取姿态，CMDCam 在滑翔跟随时从同一玩家采样并防抖。支持客户端脚本重载。`battle/yh_dabr_dodge.js` 让灵梦沿输入方向扫掠玩家碰撞箱至首个方块遮挡前，传送后同步原三轴速度。

2026-11-20：`client_scripts/smartkey/ui_toggle.js` 转发已注册的键盘按下事件，`client_scripts/keybind.js` 捕获两个 tick 间的短促方向输入，与轮询去重。`client_scripts/yh_dabr_dodge.js` 记录请求和回执，三者可用客户端脚本重载。

2026-11-20：快速翻滚 W/S 始终为上翻/下翻，A/D 左右翻。`yh_dodge_events.js` 在第一人称相机事件叠加俯仰或侧滚；`battle/keybinds.js` 在翻滚后的首个推进 tick 保留实际闪避速度。

2026-11-20：客户端翻滚姿态 `global.yhDodgePose` 在启动、切换世界、退出和动画结束时统一写 `false`，供 Forge 玩家渲染事件安全读取。

2026-11-20：`startup_scripts/yh_dodge_events.js` 使用 KubeJS 内置 `Platform.isClientEnvironment()` 判断物理端，避免启动类过滤器阻断注册。在客户端 END 最低优先级读取本 tick 的最终路线预测，只有 PREDICTED_HIT 且装备可用推进器并正在滑翔时请求救援。角色翻滚由成功回执触发。`battle/yh_dabr_dodge.js` 让灵梦 Booster 的 W/S 分量转为向上/下冲量；`battle/00_yh_spirit.js` 统一按风切 75% 消耗、150% 自然恢复结算。不足额翻滚清零、照常冷却，不授予弹幕保护。

2026-11-20 更新。`client_scripts/keybind.js` 支持长按 Booster 推进期间新按方向键触发一次闪避，`smartkey/smartkeytest.js` 显示对应提示。`battle/yh_dabr_dodge.js` 将旧 DABR 手势限定为未装备可用 Booster。`client_scripts/yh_dabr_dodge.js` 收到快速闪避成功回执后播放本地角色一圈翻滚。

- `server_scripts/battle/keybinds.js` 把已验证的 Curios 槽位、Forge 物品 ID 和 `Active` 读取结果提供给 `server_scripts/battle/yh_dabr_dodge.js`；扫描有效装备所在槽位，不依赖旧 `inboost` 标记。
- `server_scripts/battle/yh_dabr_dodge.js` 通过共同入口完成灵力扣除、保护、追加冲量与速度同步。WASD 短按用旧翻滚的 0.75 / 7.5 两档，原速度保留，对角线归一化；两种闪避继续共用 10 tick 冷却。`tests/dabr-dodge/run.ps1` 对照两档同方向冲量、非首槽装备和客户端速度回执。

## 2026-11-19 Booster 门槛与灵力条低值显示

- `client_scripts/keybind.js` 把 Booster 启动门槛改为 200 毫秒，`client_scripts/smartkey/smartkeytest.js` 同步为 0.2 秒。滑翔中的短按方向闪避和长按松键停推沿用原逻辑。SKP 随状态切换短提示：未滑翔只显示长按推进，滑翔时补充短按方向闪避，推进时提示松开停推；有飞行权限时才额外显示跳跃组合。0.2 秒的操作说明保留在 `docs/yh-spirit-windcut.md`。
- `client_scripts/yh_spirit_hud.js` 修正 30% 及以下的琥珀色和 15% 及以下的红色取样。旧偏移取到了两行空槽；正确填充位于 Y=10 和 Y=20。少量剩余灵力仍显示填充，归零时保留空槽，位置不变。`tests/spirit/run.ps1` 读取实际贴图像素验证低值颜色。

## 2026-11-19 Booster 长短按边界修复

- `client_scripts/keybind.js` 按单调时钟记录按键持续时间。按住满 750 毫秒即发启动请求，松开停推。滑翔中短按读取重绑定的移动键，方向键提前松开时保留本次按键内最后的有效方向。
- `server_scripts/battle/keybinds.js` 收到启动请求后立即核对装备、灵力与原生滑翔资格，并应用首个推进冲量。同一服务端 tick 不重复扣费，紧接着收到松键时仍保留首个冲量。推进中按住跳跃再松开 Booster 时，继续按原有飞行资格切回自由飞行。
- `client_scripts/smartkey/smartkeytest.js` 显示 0.75 秒启动、松开停推和滑翔短按闪避的操作。
- 从 `c14b662` 恢复长按触发时的客户端原生滑翔入口及包顺序，再发推进请求。Forge 按键状态漏更新时读取当前已绑定键，保留重绑定和修饰键。成功启动和拒绝原因分别写入 KubeJS 日志，拒绝时同时在动作栏显示原因。
- 实机日志显示客户端请求发出后服务端未启动，长按改回 `c14b662` 的无载荷 `global.boosterKey.press`。松键按是否切回自由飞行分为两个无载荷事件。推进仍使用原火焰弹音效、按 tick 扣灵力和 `setDeltaMovement`，启动时记录首个冲量前后的速度和剩余灵力。
- 存档核对确认 `kubejs:reimu_valkyrie` 在 Booster 槽第 0 格。服务端推进改从 Curios 的槽位接口读取实际装备，用 Forge 注册表识别物品，并直接读写字节类型的 `Active`。日志区分读取失败、空槽与不支持的物品。
- 09:09:03 服务端已收到长按请求，Rhino 随即在读取装备时报 `redeclaration of var inventory`。修复 `server_scripts/battle/keybinds.js` 的块内变量声明，覆盖装备扫描、飞行权限同步及启动日志。`tests/spirit/run.ps1` 用安装版 Rhino 和 Java Optional 对同一份已加载脚本重复触发服务端按键和 tick；修复前复现原异常，修复后通过装备识别、启动音效、首个冲量、持续扣费及松键停推。游戏内需 `/reload` 后复测。

## 2026-11-19 Booster 滑翔回调崩溃修复

- `startup_scripts/booster_gliding.js` 处理 Fabric Elytra 回调触发的 Rhino `FAILED ASSERTION`：入口通过启动脚本的 Rhino Context 对资格检查执行一次 `callSync`，移除手工 top-call 与嵌套重入。安装版 Rhino 回调跨线程回归通过；需完整重启客户端实测飞行 tick。跨 Java 桥传入的实体仍在作用域内重新包装后校验玩家类型。
- 上一版把 Java 类型存入 KubeJS 的 `global` 后，Java Map 解包导致玩家类型判断失败。滑翔资格依赖现保留在启动脚本作用域。装备判定仍读取 Curios 槽和物品标签。
- `server_scripts/battle/yh_dabr_dodge.js` 修复短按闪避的 `getYRot()` 映射错误。优先读取服务端玩家 `yaw`，映射缺失时按服务端视线的水平投影确定方向。
- `client_scripts/yh_dabr_dodge.js` 修复 00:37:51 的 `applyCameraModifiers` 崩溃。DABR 从原生鼠标处理调用无闭包的入口，在客户端 Rhino Context 内恢复作用域再观察转动。
- `tests/spirit/run.ps1` 在安装版 Rhino 和 Java Map 下验证滑翔资格，并通过推进、灵力与切回飞行集成回归。`tests/dabr-dodge/run.ps1` 验证服务端短按方向、共享冷却及原生 DABR 直接回调。00:49 重启加载通过。00:51 的单人存档快照显示灵梦女武神已装备、胸甲槽为空、玩家仍在原生滑翔。长按推进和短按闪避已有集成回归，当前日志没有操作成功回执。

## 2026-11-18 灵力条低值提示与 Booster 短按方向闪避

- `client_scripts/yh_spirit_hud.js`：灵力填充低于 30% 改为琥珀色、低于等于 15% 改为红色；固定叠放在经验条槽位，不修改原版 HUD 行布局。配置底部锚点为 H-29。
- `client_scripts/keybind.js`：以第一个按键 tick 起算 15 tick；短按只在有 WASD 方向时调用 `global.yhDabrDodgeQuick`，长按仍通过服务端 Booster 会话启停推进。
- `startup_scripts/keybind.js`：Booster 按键映射直接在 startup 阶段交给 Architectury 缓存，确保早于 Forge `RegisterKeyMappingsEvent`；不再通过过晚的 `ClientEvents.init` 注册。
- `server_scripts/battle/keybinds.js`：装备有效推进器时授予生存飞行权限，卸下时仅撤销自身授予且避开关卡飞行；推进滑翔中的 Booster 松键包携带重绑定跳跃键状态，服务端校验有效装备/会话后退出滑翔切回飞行。
- `client_scripts/smartkey/smartkeytest.js`：SKP 的 Booster 提示区显示长按推进、短按方向闪避；推进滑翔期间显示跳跃键组合提示。
- `client_scripts/yh_dabr_dodge.js`：新增 `quick` C2S 请求发送器，绑定当前玩家/维度、滑翔、YH 移动限制、共享冷却和未完成请求；手动请求在 YH 正接管速度或中键镜头调整时让路，未来 YH 明确信号可用 `source='auto'` 进入同一服务端扣费入口。方向由服务端按玩家朝向重新计算，服务端仍负责推进器资格、20 灵力、10 tick 冷却及弹幕保护。
- Auto Dodge 讨论：YH 0.38.0 尚无最终路径失败事件；`foundAlive == false` 还会混合预算/超时结果，不能直接视作无安全路径。建议新增可区分完整无解与搜索不确定的状态，仅对连续危险状态边沿发本地客户端事件，并由 YH 为已接受的服务端闪避让出短暂速度控制；事件/交接接口需在 `Youkai-Homecoming-hd-stable` 实现，KubeJS 不以轮询预测。
- 验证入口：`tests/spirit/run.ps1`、`tests/dabr-dodge/run.ps1`；新增飞行权限授予/回收、关卡状态保留、松键切换与 SKP 提示检查。大冲量快捷斜向的全精度速度回执已覆盖。实机重载与方向手感尚待验收。

## 2026-11-19 CMDCam 非滑翔自动镜头要求经典操作模式

- `client_scripts/yh_classic_control_camera.js`：非滑翔自动跟随要求客户端实际读到 YH 经典模式，并且已有服务端同步的弹幕会话。切到现代模式或读取失败时释放非滑翔自动镜头。滑翔仍独立触发并优先使用原滑翔视角；Shift+F5 手动开关不受模式限制。

## 2026-11-18 CMDCam 按滑翔 / 弹幕会话自动启停

- `client_scripts/yh_classic_control_camera.js`：自动入口改为玩家 `isFallFlying()` 或已同步的 YH 弹幕会话，现代 / 经典操作模式都可触发；两条件重叠时保持同一镜头，最后一个条件退出后才释放自动镜头。保留 normal / gliding 双视角、中键编辑、避障、近身隐藏和现有配置。
- 新增 `server_scripts/battle/yh_follow_camera_state.js`：每 5 tick 查询 `YHStgApi.isInDanmakuSession(ServerPlayer)`，仅状态变化同步；登录、服务端重载及客户端握手强制发当前快照。客户端按玩家 UUID 校验，首次进入 / 客户端重载后握手，未同步时每 20 tick 重试，滑翔入口无需等待服务端。
- Shift+F5 仍可手动开关；手动关闭抑制当前整轮自动触发，直到滑翔和会话均结束。`/yhstg classiccam on|off` 兼容旧名称，只控制新的自动入口；`global.yhClassicCameraIsActive()` 仍严格要求经典模式，仅用于符卡瞄准权限。
- 验证与重载步骤见 [自动跟随镜头说明](../review/2026-11-18-cmdcam-auto-follow-triggers.md)。本轮只更新脚本，不替换模组或重置玩家镜头设置；游戏内尚未重载验收。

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

## 2026-11-16 CMDCam 近身隐藏模型（near-player-visibility-v14 / 0.2.5 amend）

- `client_scripts/yh_classic_control_camera.js`：normal/gliding 和自有活动场景重载显式开启独立的 `hidePlayerWhenClose`；旧 0.2.5 缺字段时明确要求更新最新修订、完整重启。保留当前 JSON 视角、滤波参数和输入方式。
- 原生 `LevelRenderer.renderEntity` HEAD 仅在自有 TrackingMode playing 且 localPlayer 时判定，用本帧 cameraXYZ 与按 xOld 插值的身体包围盒；外扩 0.25 格进入隐藏、外扩 0.40 格之外恢复。取消在 dispatcher 前，原版/custom/YSM 和附属层一起跳过；背包预览、其他玩家/NPC 不受影响。状态在 start/finish/禁用时清零，不改实体隐身或透视/DBR。
- 取舍：硬隐藏而非透明渐变，存在显隐跳变，附属层与该次实体影子一起跳过；原生身体包围盒不代表巨大自定义饰品的真实 mesh。能力默认关闭，调用方选择开启；不增加位置平滑、第一人称切换或 tick 轮询。
- 完整构建 **206 JUnit**、**71 相机场景 + 6 SKP 场景**、真实 Java/Rhino 和安装 DBR API 通过；真实 Forge 目标/回调签名字节码契约与最终 SRG refmap 检查通过，只读 BDFL 复核通过。图形实机未代验收。
- 0.2.5 提交已 amend 为 `792d5eb7e6c5582341872aadd0dfcb15883842e2`；已部署同名 `mods/cmdcam-0.2.5.jar`，SHA-256 `597d98817faf49bc5c5e0d304317ce0ccb31fdf4d5ae5f888a4b3954036f7cc7`。旧修订只进 `mods/backup/cmdcam-0.2.5-before-near-player-20261116-134709.jar`，哈希回读一致，活动 CMDCam 仅一份。**已经运行的 0.2.5 也必须完整重启客户端**，未代重启或重载。详见 [设计、取舍、验证与部署](../review/2026-11-16-cmdcam-near-player-visibility.md)。

## 2026-11-15 CMDCam 跟随镜头方块避让（block-collision-v13 / 0.2.5）

- `client_scripts/yh_classic_control_camera.js`：normal/gliding 两套自有跟随视角显式启用 `TrackingOptions.blockCollision`，客户端重载更新原活动场景，要求 CMDCam 0.2.5+；没有改动用户当前视角 JSON 或快速桶滚 540/360/120 ms 参数。
- 原生在最终飞行整架变换后，沿目标锚点→镜头连线检查视觉方块形状，遇墙缩近，无遮挡立即恢复原目标位置；中心加八角探针留小间距，不改变角度、roll、FOV 或保存的镜头距离。退出过渡也检查遮挡，原 DBR 四元数插值保留。默认关闭，剧情镜头只有显式开启才受影响。
- 取舍：不新增位置阻尼、侧向绕障或 tick 轮询；人物大小随距离变化，几何变化可使距离立即跳变；极窄空间/锚点在块内不保证存在无遮挡点，可缩到零距离。液体和实体不触发避让。
- 完整构建 189 JUnit、70 相机场景、6 SKP 场景、真实 Java/Rhino 和已安装 DABR API 全通过，只读 BDFL 复核通过；贴墙观感待实机验收。
- 源码提交 `21838f7dd3b87200cd2350f6f23d044cbe651e5d`；已部署 `mods/cmdcam-0.2.5.jar`，SHA-256 `511355d3341fe1d0327089f20d63c4c5ce5e126260b3d5a2054c7c4c67a16b33`。旧 0.2.4 仅移入 `mods/backup/cmdcam-0.2.4-before-block-collision-20261115-234832.jar`，活动 JAR 仅一份，哈希回读一致。**需完整重启客户端**，未代启动或重载。详见 [实现、取舍、验证和部署](../review/2026-11-15-cmdcam-block-collision.md)。

## 2026-11-15 CMDCam 滑翔快速翻滚滤波（flight-rotation-filter-v12 / 0.2.4）

- 用户后续参数试调：实际 `config/yh_classic_control_camera.json` 改为 540°/s 触发、360°/s 镜头预算、120 ms 半衰期。只改 JSON，不改原生 / 脚本缺省值或两套视角；读取生效需客户端 `/kubejs reload client_scripts`，未代执行重载。本次仅 JSON 解析 / 定向回读，不把初版回归计作此参数的实机验收。
- `client_scripts/yh_classic_control_camera.js` / `config/yh_classic_control_camera.json`：在自有滑翔 profile 显式开启原生快速姿态滤波，默认半衰期 120 ms、输入超过 360°/s 触发、快速阶段镜头预算 180°/s；普通 profile 关闭，位置 damping 仍零。保留用户两套视角，编辑 / 双击复位保留滤波参数，重载应用到自有活动场景，状态反馈显示参数。
- CMDCam 原生整架四元数滤波，同时作用镜头相对位置和朝向，锚点即时跟随玩家；快速结束后衰减修正并组合实时目标，不回到旧快照或强制水平。新增显式参数默认关闭，copy / NBT / 命令 / JSON 一致，无对整合包、闪避或推进器状态的硬编码。
- 取舍：快速手动转向也滤波，整圈快速翻转变为受限倾斜；阻尼设 0 可关闭。恢复预算只限制修正，普通转向可叠加；超过 250 ms 的渲染间隔重新采样，可能跳过残余缓动。手感待实机验收。
- CMDCam 全量 169 JUnit、68 相机场景、6 提示、真实 Java/Rhino nullable 字段与嵌套 Map 自定义参数 / 生命周期、安装 DABR API 通过；覆盖多 FPS / 三轴 / 极点 / wrap / 即时锚点平移与构图。只读 advisor 审查通过。
- 原生仓库提交 `2f2f07502509641c1e265b91d17899f1da089a93`，提交后干净；已部署 `mods/cmdcam-0.2.4.jar`，SHA-256 `951b4199f1cafabc089f3d96b8473e87bfa51f80ed7e1d2eabd14339bc753252`。旧 0.2.3 只进 `mods/backup/cmdcam-0.2.3-before-flight-rotation-20261115-142239.jar`，新旧哈希回读一致。**需完整重启客户端**；未代启动或重载，后续仅配置变化可 `/kubejs reload client_scripts`。详见 [实现、取舍、参数和部署](../review/2026-11-15-cmdcam-flight-rotation-filter.md)。

## 2026-11-14 SKP 切换分类时底部漂移修复（scaled-anchor-v1 / 1.1.3-hotfix.2）

- 用户截图确认切换分类时常驻两条提示随总条目数上下漂移。根因是原生 HUD 用 `promptCount * 14` 估算整块高度，绘制却用 `16 * scale` 行距；当前 `scale=0.8` 时两套高度不一致。
- 仅修改 SKP 原生 `HUD.java` 的坐标计算：每行都按同一缩放行距相对于屏幕锚点定位。底部布局先计算距列表末尾的行数，再一次取整，最后两行固定为剩余 1、2 行，消除小数缩放取整造成的逐像素漂移。普通提示向上展开；中置布局同步按实际缩放行高居中，顶部与准星坐标保持原公式。不新增脚本、配置、动画或逐帧补偿状态。
- 取舍：之前使用错误块高度的底部／中部布局会一次性落到修正位置；其后底部两条坐标不随分类条目数变化。继续沿用固定基准的源码覆盖构建，上游完整 Gradle 构建的外部 Curse/OELib 依赖解析问题未在本轮扩改。
- 模组仓库 `D:\IdeaProjects\SmartKeyPrompts` 独立提交 `aa95019d164413f0e3502165e2420bf815029a41`（`Fix scaled HUD anchors when prompt counts change`），源码工作区已干净。源码说明与覆盖构建工具、Gradle 测试入口同步更新。
- 验证：1,244 项真实原生坐标断言和既有 10 项排序／身份检查，分别在 named 编译类与最终 SRG JAR 上通过；覆盖两种底部布局、不同条目数量、0／0.1／0.625／0.8／0.875／1／1.25／2／10 缩放、不同窗口高度、顶部／居中／准星布局。38 项安装版 Rhino 分类／隐藏／生命周期／底部优先级场景、Java 集合／Config 互操作及真实 JAR API 检查通过；30 个未修改方法 ABI／符号字节码和其余 JAR entry payload 校验通过。Advisor 审查通过；未代启动或进行图形实机验收。
- 已部署 `mods/[灵活按键提示] smartkeyprompts-forge-1.20.1-1.1.3-hotfix.2-all.jar`，SHA-256：`6534c92605fe50fb54c2c56a5131517202d1a29bb7a400a59bd7363c4bd96bc2`；旧件移入 `mods/backup/smartkeyprompts-1.1.3-hotfix.1-before-layout-20261114-230737.jar`，SHA-256：`611d7331df0a4a1f57aa852c790a58970b53e5fc34378f18502196d8d6f1dc08`。哈希回读一致，活动 SKP JAR 仅一份。
- **需要完整重启客户端加载修复**；脚本重载无法替换已加载的 HUD 类。SKP 缩放／位置／黑名单配置和分类偏好文件未修改。
- 上游交付：已提交 [Tower-of-Sighs/SmartKeyPrompts PR #13](https://github.com/Tower-of-Sighs/SmartKeyPrompts/pull/13)「支持提示显示顺序并修复缩放布局漂移」，目标为上游 `master`。独立工作树 `D:\IdeaProjects\SmartKeyPrompts-upstream-pr` 的 `feat/stable-prompt-order-layout` 分支提交 `8a3e40214f41cee947fee3b9a34bb4dbc2996818`，仅 6 个文件（两份生产源码、两份测试、Gradle 检查入口、通用文档），不包含本地覆盖构建／部署文件或版本号修改。PR 已回读核对正文、文件列表、提交 SHA 和 OPEN／非草稿状态，未自动合并。PR 分支重新编译并通过 10 项排序与 1,244 项坐标断言；离线 Gradle 因 JEI／Curse／OELib 等依赖未缓存而未完成的限制已在正文披露。

## 2026-11-14 SKP 控制提示固定置底（display-order-v1 / 1.1.3-hotfix.1）

- 当前分类内其他提示顺序保留；「Tab + 滚轮 / 提示分类」固定为倒数第二条，「Tab + F / 显示/隐藏按键提示」为最后一条。分类、隐藏、布局、缩放和玩家黑名单的行为不变。
- `client_scripts/smartkey/ui_toggle.js`：两种复用 builder 分别调用 `withOrder(2147483646)`、`withOrder(2147483647)`。各分类新建与重载后的 builder 都设置优先级；不增加 tick/render 排序监听、不改公共列表、不使用私有反射，不放宽 KubeJS 类过滤。
- 模组基准仓库 `D:\IdeaProjects\SmartKeyPrompts` 基于上游 `master` 的 `f54f99580d2d2a4bc27062f25ede2e35fd6045a3`（与已安装 1.1.3-hotfix 同版），新增通用 `KeyPrompt.order` / `withOrder(int)`。默认零，数值升序、同序稳定；原生 HUD 只对复制的绘制快照在计算缓存 hash 前排序。原提示身份、去重、输入、布局、crosshair 分区和提交集合不变，模组中没有整合包组名或快捷键硬编码。
- 部署 `mods/[灵活按键提示] smartkeyprompts-forge-1.20.1-1.1.3-hotfix.1-all.jar`，SHA-256：`611d7331df0a4a1f57aa852c790a58970b53e5fc34378f18502196d8d6f1dc08`；旧件在 `mods/backup/smartkeyprompts-1.1.3-hotfix-before-order-20261114-225358.jar`，旧件哈希回读为 `e27139471830c700b6d461274651fdaa377944814bb34fe7062037c671e530d4`。
- 构建取舍：上游部分 Curse/OELib 依赖已不可解析，未为此替换依赖版本。专属仓库的 `tools/build-source-overlay.ps1` 用真实两份源码、固定 SHA 的基准 JAR / 官方 Forge 47.3.0 API / MC 1.20.1→SRG 映射 / FART 1.0.2 进行可复现覆盖构建。验证另外 33 个方法的符号化字节码/ABI一致，仅更新两类和版本 metadata，其余 JAR entry（含兼容类与内嵌依赖）payload 字节完全相同；无反编译文件。构建说明见源码仓库 `docs/display-order.md`，回执位于 `build/local-overlay/build-receipt.json`。
- 验证：10 项真实原生快照/身份检查分别在 named 编译与最终 SRG JAR 上以 `-Xverify:all` 通过；38 项安装版 Rhino 分类/隐藏/生命周期/底部优先级场景通过。另验证真实 Java 集合及当前已部署 JAR 的 `withOrder` / MAX_INT 转换，测试启用了禁止 `java.lang.Class` 和反射类的过滤。脚本 Node 语法检查通过，图形实机尚待复测。
- **需要完整重启客户端加载新 SKP JAR**；仅重载 client_scripts 会继续使用 JVM 中旧版 SKP，旧版没有 `withOrder` 接口。

## 2026-11-14 SKP 分类与中键滚轮高度（分类初版，排序扩展见上）

- `client_scripts/yh_classic_control_camera.js`：高度调整改为按住物理中键滚轮，普通滚轮继续切换快捷栏；Tab+滚轮交给 SKP 分类，即使 Tab 与中键同时按住也优先切分类。沿用 -2～20 高度范围、normal/gliding 独立保存及原输入门控。滚动（包括顶到高度边界）不计入双击复位；切换滑翔状态后须释放并重按中键才能继续编辑。
- `client_scripts/smartkey/yh_classic_camera_prompts.js`：高度提示改为「中键 + 滚轮」，指令帮助同步。中键拖动、中键+WASD、双击中键复位及 Shift+F5 开关保持可用。
- `client_scripts/smartkey/ui_toggle.js`：Tab+滚轮循环切换「全部 → 镜头 → 战斗 → 飞行与载具 → 交互与工具 → 其他」；向下下一类、向上上一类。默认全部，HUD 常驻显示当前分类，切换时用操作栏确认；Tab+F 与分类操作为各类共有提示。隐藏期间切分类不自动显示 HUD。

| 分类 | 原生 SKP group / 内容 |
| --- | --- |
| 镜头 | `yh_follow_camera`、`yh_classic_camera`：开关、平移、转向、高度、复位 |
| 战斗 | `lock_on`、`tacz_skp`、`slashblade_skp`：锁定、经典 Z 瞄准、枪械、拔刀剑 |
| 飞行与载具 | `do_a_barrel_roll`、`yh_booster`、`parcool`、`immersive_aircraft_skp`、`iceandfire_skp`：桶滚、助推器、跑酷、飞机、龙骑乘 |
| 交互与工具 | `diligentstalker`、`jei_skp`、`emi_skp`：遥控/无人机、配方查看器；用户原有 JEI/EMI 黑名单仍优先 |
| 其他 | 后续从 SKP 公共提示缓存/列表发现的未知 group |
| 各类共有 | `skp_ui`、`smartkeyprompts`：显示/隐藏、分类与原生 SKP 配置控制提示 |

- 使用安装版公开 `Config.UNIT.setValue` / `save` 与原生 group 黑名单统一过滤脚本、兼容与数据包提示，不改私有绘制缓存或目标 JAR。`kubejs/config/smartkey_ui.json` 保存分类、上次显示位置和脚本自动追加的过滤组；切类先移除自身追加项，再合并当前用户黑名单，切回全部仅还原用户基线。缩放、布局与 Tab+F 隐藏状态保留。每 tick 仅查看现有提示集合、复用提示对象；只在操作、首次恢复需要修正或发现新过滤组时保存，不在空闲 tick 写盘。
- `client_scripts/smartkey/smartkeytest.js`：助推器提示从泛用 `kubejs` 组拆为 `yh_booster`，避免把未来其他 KubeJS 提示混入飞行分类；原助推器与 Curios 条件不变。
- `startup_scripts/smartkey_ui_toggle.js`：新增一次注册的 Forge `MouseScrollingEvent` 桥，调用可重载的 `global.skpUiHandleScroll`，已接受 Tab 组合时取消快捷栏滚动。沿用游戏内、存活、有世界、无菜单、未暂停、窗口激活和鼠标捕获门控；注册变更需要完整重启客户端一次。
- 验证：37 项安装版 Rhino SKP 场景、64 项相机场景、6 项镜头提示场景、26 项经典锁定场景通过；另通过真实 Java List/Set、Config 同签名 List 构造器与 Java Map 偏好的 Rhino 互操作，以及既有 CMDCam 原生选项/回读测试。涵盖分类循环、数据包组、用户黑名单恢复、未知分组、重载、隐藏状态、普通滚轮、中键滚动后不误复位、两修饰键优先级及跨滑翔手势隔离。相关客户端/启动脚本 Node 语法检查通过；未进行图形实机验收。

## 2026-11-14 Smart Key Prompts UI 开关（Tab + F，以下为初版记录）

- `client_scripts/smartkey/ui_toggle.js`：新增独立「Tab + F 显示/隐藏按键提示」提示与开关，控制全部 SKP 提示，包括数据包、相机、LockOn 和推进器提示；隐藏后仍可用同一组合恢复，并用一次操作栏消息提示。与 Curios、镜头模式无关。
- 通过安装版公开 `Config.UNIT.setValue` / `save` 切换原生隐藏布局 position=2；原生 drawHud 在 position=2/6 直接返回。恢复原显示位置，保留缩放、黑名单；上次显示位置仅在隐藏时保存到 `kubejs/config/smartkey_ui.json`，不逐 tick 写盘。隐藏状态由 SKP 原生配置持久化，无第二套显示状态。
- `startup_scripts/smartkey_ui_toggle.js`：注册一次 Forge `InputEvent$Key` 桥接，客户端脚本可重载。仅游戏内按住 Tab 后按 F 触发，长按不重复切换；接受组合时消费匹配的原版交换副手按键队列，普通 F 保留。聊天、菜单、暂停、失焦、鼠标未捕获、死亡及无世界时不触发。
- `tests/smartkey-ui/run.ps1`：20 项安装版 Rhino 回归通过，涵盖提示对象复用、原版 F、组合键消费、重复事件、隐藏恢复、原布局/缩放/黑名单保留、重载、上下文门控及可选模组缺失；Node 语法检查通过。公开配置 API 和隐藏布局分支已核对安装版字节码，未遗留反编译或临时库文件；图形实机尚未验收。
- 初次加载新增 startup 监听需要完整重启客户端；无 JAR 更换，无需服务端重载。

## 2026-11-09 非滑翔 / 滑翔双视角（dual-view-v11 / CMDCam 0.2.2）

- `client_scripts/yh_classic_control_camera.js`：根据原生 `isFallFlying()` 自动选择 normal / gliding；悬浮飞行仍用 normal。沿用同一自有场景，切换不重启相机、不改变玩家朝向。默认 normal 俯视，gliding 为后背越肩并跟随完整飞行俯仰及可选桶滚。
- 两套独立保存高度、平移与角度，中键拖动 / 中键+WASD / Tab+滚轮只编辑当前视角，双击仅恢复当前默认值。切换清除上套手势与双击历史，按住中键必须松开重按后才能编辑新视角。Smart Key Prompts 的复位提示同步为「恢复当前视角默认值」。
- 保存文件仍为 `kubejs/config/yh_classic_control_camera.json`，新结构包含 enabled、normal、gliding；现有单套自定义读入 normal，首次真正保存后写新结构，未手动覆盖运行中玩家配置。切换时只读玩家状态，未编辑不写盘；没有新增偏好切换指令。
- CMDCam 新显式 API `TrackingOptions.alignToFlight`（默认 false）负责四元数整架绝对姿态，脚本仅选择配置；滑翔关闭时立即清除绝对飞行变换。补修精确竖直朝向的 Euler 极点转换。自有镜头即时入场，避免平滑入口叠加飞行姿态造成短暂翻转；退出仍 450ms。原生模组不识别 Booster 或整合包模式。
- 63 项相机、6 项提示、26 项锁定场景及原生 Java Map/选项互操作通过；Booster 的 51 项场景在 Node 与安装 Rhino 均通过。CMDCam 定向 32 项 JUnit 和构建通过。源码 `de2c74d`；已部署 0.2.2，新旧哈希回读通过，旧件只进 `mods/backup`，manifest 仅更新目标记录。需要完整重启客户端，图形实机待验收。详见 `docs/review/2026-11-09-follow-camera-dual-views.md`。

## 2026-11-09 Booster 空中启用滑翔修复

- `client_scripts/keybind.js`：仅实际按下 Booster 键且装有未激活的可用推进器时准备滑翔。先退出悬浮飞行并同步 abilities，再调用原生 `tryToStartFallFlying()`，成功后先发 `START_FALL_FLYING` 包，再发原有启停请求；停用、空槽及无效装备不触发滑翔，空闲 tick 不新增 Curios 扫描。日志捕获加载时的 console，缺失/替换/异常不阻断请求，不加载 KubeJS 内部类。
- `server_scripts/battle/keybinds.js`：通过原生入口及实际滑翔状态确认后才激活；不能滑翔时不播放成功音效、不推进，并给出提示。只修改当前 `flying`，保留 `mayfly`；尝试失败时恢复原悬浮状态并同步。结束滑翔、落地、入水、攀爬、骑乘、旁观、死亡或恢复悬浮时停用，保留三种推进器原有速度公式和运动同步。
- `tests/booster/run.ps1`：51 项行为夹具分别在 Node 与安装版 Rhino 通过，含真实 Java Byte 的 NBT 数字转换、禁止内部类加载时仍注册监听及日志缺失/异常/被替换。旧服务端脚本可复现飞行权限误改，旧客户端脚本可复现缺少滑翔启动包。不代表已完成游戏内联机/动画验收。
- 12:27:09 实机日志补修：此前直接加载 `dev.latvian.mods.kubejs.script.ScriptType` 被类过滤器拒绝，导致整个客户端按键脚本未加载；原 46 项夹具错误地允许该类，未覆盖此环境限制。本次已移除该依赖，补测可先复现该加载失败再验证修复；当前实例 Booster 绑定为 Caps Lock，不改玩家绑定。本次热修只需客户端 `/kubejs reload client_scripts`，尚未取得修复后的实机加载回执。
- 仅两份运行脚本及文档/定向回归，无 JAR 更新。需服务端 `/reload` 和客户端 `/kubejs reload client_scripts`；未代执行重载。详见 `docs/review/2026-11-09-booster-glide-entry.md`。

## 2026-11-09 独立跟随镜头与桶滚（independent-flight-v10 / CMDCam 0.2.1）

- `client_scripts/yh_classic_control_camera.js`：Shift+F5 独立启停，不依赖 classicmode；保留自动绑定及配置。分离 `yhFollowCameraIsActive` 和严格 classic 门控，手动关闭抑制本轮自动重启，手动开启跨模式保留，重载保持会话、死亡/登出清理，外部场景占用不被抢占。
- `client_scripts/yh_classic_lockon_aim.js`：两种跟随入口共用 Z 锁定和临时鼠标操纵保护；独立入口不启用 YH 符卡瞄准，从 classic 转独立清空服务端符卡目标，退出恢复原 LockOn 偏好。
- `client_scripts/smartkey/yh_classic_camera_prompts.js`：新增 Shift+F5 开关提示，按独立镜头状态提交原有镜头操作提示，避免在镜头运行时显示冲突的中键锁定提示。
- CMDCam 模组层处理热键消费、编辑时鼠标隔离、可选桶滚公开接口采样及四元数整架姿态组合。脚本仅设置 `gameplayControls` / `barrelRollFollow`，不逐帧重算底层飞行。
- 安装 Rhino：51 项镜头、6 项提示、26 项 LockOn 及真实原生互操作/安装桶滚接口检查通过；原生 147 项 JUnit 和完整 test/build 通过。已部署 CMDCam 0.2.1（源码 fe9ebc6），旧件仅移入 mods/backup，新旧哈希回读与 manifest 同步。需完整重启客户端，实机画面与组合 mixin 加载待验收。详见 `docs/review/2026-11-09-independent-follow-camera-barrel-roll.md`。

## 2026-11-08 经典镜头无阻尼跟随（rigid-follow-v9）

- client_scripts/yh_classic_control_camera.js 将原跟随阻尼 dampingMs 从 90 改为 0；CMDCam 原生 SmoothedTargetPose 在此值下直接采用当前玩家姿态，不再指数平滑追赶。进出镜头过渡保持原设置，中键操作、Tab 滚轮和保存的高度/偏移保留。
- client_scripts 重载时也把已保存的自有场景引用的 dampingMs 设为 0，无需重启/重建场景才能更新。加载标记为 2026-11-08 rigid-follow-v9。
- 46 项安装版 Rhino 场景回归及真实 CMDCam/Java 互操作通过，包含新建场景为零阻尼、旧场景重载消除阻尼；原生滤波器实测位置/角度立即跟随且停止后无追赶尾巴。未代执行游戏重载或进行屏幕位置实机验收。

## 2026-11-08 Tab 滚轮与低位镜头（tab-wheel-v8）

- client_scripts/yh_classic_control_camera.js：只有物理 Tab 按住时滚轮才调整高度并取消原滚动事件；未按 Tab 时不改镜头、不写设置，原版物品栏滚轮继续处理。保留原菜单/暂停/失焦/鼠标未捕获/外部镜头输入门控，不改 Tab 的原有按键绑定。
- 高度范围由 4～20 放宽为 -2～20（相对角色 55% 身高跟随锚点），允许镜头低于角色；默认高度 9、滚轮步长 1 和双击中键默认复位保留。负高度配置读写、原生选项和 client_scripts 重载均支持，未手动重置玩家配置。
- client_scripts/smartkey/yh_classic_camera_prompts.js 的高度提示改为 Tab + 滚轮，底层按键为 key.keyboard.tab；命令帮助和操作说明同步。46 项安装版 Rhino 相机回归、真实 CMDCam 负高度/重载/复位与 Java 命令及事件互操作通过；未做图形实机验收。
- 本次只改 client_scripts，无新增 startup 监听；原中键监听已加载的实例可用 /kubejs reload client_scripts 更新。未代执行游戏指令。

## 2026-11-08 Smart Key Prompts 经典镜头提示

- 新增 client_scripts/smartkey/yh_classic_camera_prompts.js，复用现有 CMDCam 的 global.yhClassicCameraIsActive 自有镜头门控。启用时通过 Smart Key Prompts 原生 KeyPrompt builder/withKeyAlias 显示四条：中键 + WASD「按住平移镜头」、中键 + 鼠标「按住转动镜头」、双击中键「恢复默认俯视与距离」、Tab + 滚轮「调整镜头高度」；存在经典 LockOn 胶水时另显示 Z「按住锁定瞄准」。
- client_scripts/smartkey/smartkeytest.js 的原「开启/关闭锁定」调用移入新脚本，由模式决定显示。普通模式仍读取 key.lockon.lock_on 的当前绑定，经典自有镜头不再显示冲突的中键锁定开关提示。桶滚/助推器逻辑保留；新提示独立于 Curios、饰品槽及装备。
- 固定提示对象首次使用时构建，按 Smart Key Prompts 的原生每 tick 缓存契约重新提交；不进行磁盘轮询、不重建渲染结构。菜单/暂停/失焦/鼠标未捕获/死亡/无世界时不提交，停用自有镜头时恢复普通锁定提示。提示组为 yh_classic_camera，沿用模组现有布局/缩放/黑名单。
- 安装 JAR 的 javap 核对了 builder、别名渲染和缓存接口，未写出反编译文件；安装版 Rhino 冒烟检查通过（相机/普通模式切换、改键、无 Curios 处理器、对象复用、上下文门控、异常恢复和可选模组缺失），Node 语法检查通过。HUD 布局和真实游戏显示待实机确认。
- 本次仅 client_scripts，/kubejs reload client_scripts 可加载提示；若前轮中键相机的 startup 监听尚未重启加载，仍需完整重启一次。未替换 JAR、改按键配置或代执行重载。

## 2026-11-08 经典 CMDCam 中键操作（当前 rigid-follow-v9）

- client_scripts/yh_classic_control_camera.js：平移修饰键由左 Shift 改为物理鼠标中键；中键 + WASD 保持原有 3 格/秒平移。按住中键拖动鼠标，通过 CMDCam 原生 TrackingOptions.yawOffset/pitchOffset 调整朝向，跟随游戏灵敏度及反转 Y 设置；松开停止调整并保存。
- 双击中键恢复原脚本默认俯视角、高度 9、后距 5.5 和零平移/旋转偏移。两次按下间隔不超过 300ms、首击不超过 250ms；超过 3px 的拖动或 WASD 平移不算首击。复位后的第二次按住不再调整镜头，仍吸收 WASD，防止误走动。
- startup_scripts/yh_classic_control_camera_scroll.js：新增 InputEvent$MouseButton$Pre 和 START RenderTickEvent 桥接，继续调用可重载的 client handler。中键原版选取只在脚本自有经典镜头中拦截；其他镜头、菜单、失焦、暂停、鼠标未捕获、死亡和退出均释放/清理手势。高度调整现需 Tab + 滚轮；原 HIGHEST 移动输入监听保留。
- 设置新增可选 yaw_offset/pitch_offset，旧配置兼容；客户端脚本重载从原生场景恢复未保存的角度与平移。拖动期间不逐帧写盘，松开或上下文退出保存；本轮未手动修改玩家现有配置。修复安装 Rhino 缺少 Math.PI 导致角度上限 NaN，以及快速 off/on 后旧退出标记阻断新镜头输入的问题。
- tests/camera/run.ps1：44 个安装版 Rhino 场景通过；真实 CMDCam 场景/nullable Double 角度/Java Map 重载、双击复位、Brigadier/Component、Java 鼠标 Consumer 与渲染 phase 回调通过。开发 classpath 自动跳过失效条目并补用现存映射 Forge JAR。tests/classic-lockon/run.ps1 24 项通过。
- 已写入实例脚本，**需完整重启客户端一次**以注册新增 startup 监听；服务端 /reload 或单独重载 client_scripts 不足以首次启用。未替换 JAR、代重启或执行游戏指令；画面手感、真实鼠标及 Z 锁定并用待实机验收。详见 docs/review/2026-11-08-classic-camera-middle-mouse.md。

## 2026-11-07 dev7 按需空间感知部署

- 部署时间：2026-11-07 13:39:14 +08:00；CChat 源码 `8c7b1aad`，安装 `mods/creaturechat-forge-1.4.0-dev+7+1.20.1.jar`，SHA256 `73636343F4BE1B3B14E956C1892AF91F072ADCFF98304F50E836F5FD54F010BB`。
- 新增 `kubejs/server_scripts/cchat/perception/cchat_space_engine.js`（priority 105，SHA256 `37A9EFF9B2ABE7B6B5A607EBAF37D2F6D83B2115D54A252A752A4F4696B36C15`）及 `cchat_space_host.js`（priority 104，SHA256 `85A4F00B017BC86430E54E6A40428DC3633369B2D42BFEEFD5FA416C3BD57ECC`）。两者与新 JAR 配套；没有部署临时测试脚本。
- engine 提供有界连通空间采样、精确列区间成员关系、共享预算和 LRU 缓存；host 注册 `cchat:current_space` 请求期 observer。开始生成对话、组装感知上下文时按需核对已采样区块令牌；稳定结果复用，没有几何 TTL 或后台定时重扫。
- 冷缓存/失效当次返回未确认，仅已排队扫描跨 tick 推进；所有 NPC、玩家及维度共享每 tick 256 次读取、512 步、2ms 协作预算。空队列直接返回。门开关及区块内无关/无效写入会保守失效；直接 section/palette 写及方块实体内部动态形状需作者显式失效。没有地点命名、导航接管或特定角色 ID。
- payload：`enclosure`、`roof`、`sky`、`reason`、`localDoors`；仅天空、实体遮蔽、封闭性与未确认等几何事实。producer 权限 P1_LOCAL_ENHANCED、fixture TTL 2000ms（与几何缓存寿命无关），MINIMAL 延续禁用非 grounding observer 的策略。
- 1841 项 common 测试、27 项 Node、安装版 Rhino、客户端编译和 Forge/Fabric 构建通过。固定模拟场景静态房间方块读取 34650→630；并非实机 TPS 结果。
- 替换前两次核实游戏未运行；旧 dev6 移入 `mods/backup/creaturechat-forge-1.4.0-dev+6+1.20.1-before-dev7-20261107-133914.jar`，SHA256 `54D2E20983EE4C0D189B4D04AED3902FA7908FB60A138495C7A490689F978075`。三个安装文件和旧 JAR 均已回读校验，mods 直接目录仅一份活动 CChat JAR。
- 未代启动游戏；下次完整启动加载新 JAR 和脚本，`/reload` 不能装载新 JAR。加载回执、户外/屋内/改墙/活塞/远离重返及多人/TPS 实机验收待确认。Web、Bridge、OpenYSM、音频缓存和存档未修改。

## 2026-11-07 dev6 Action 筛选与聊天按钮九宫格

- 部署完成：2026-11-07 11:46:51 +08:00；源码 fb2e476e（Action predicate）及 d10d03c7（九宫格）。
- 安装 mods/creaturechat-forge-1.4.0-dev+6+1.20.1.jar；SHA-256 54d2e20983ee4c0d189b4d04aed3902fa7908fb60a138495c7a490689f978075。
- Action 注册可选 availability／eligibility，提供只读实体 UUID／类型／维度／标签及关系快照；执行前重验，重载拒绝旧回调。
- 候选项、互动、发送按钮按原 75×21 素材九宫格绘制，保留边角、描边和高光；普通／悬停及原淡入淡出保持同一素材体系。
- 1837 项 common 测试、安装版 Rhino 实际接口联调、客户端编译、Forge/Fabric 构建及离线切片像素核对通过。
- 替换前两次确认目标游戏未运行；旧 dev5 JAR 位于 mods/backup/creaturechat-forge-1.4.0-dev+5+1.20.1-before-dev6-20261107-114651.jar，SHA-256 49e3422174e2d21b3afce9a3bd59e1138f6b035e1ef0f7a00b024c800c2791cd。
- 本次只替换 CChat JAR，未修改脚本、Bridge、OpenYSM、Web、音频缓存或存档。未代启动；新版本加载与功能／视觉实机验收待回执。

## 2026-11-07 dev5 底部对话栏输入

- 源码 5c1e3eb9；CChat 1.4.0-dev+5 JAR SHA-256 49e3422174e2d21b3afce9a3bd59e1138f6b035e1ef0f7a00b024c800c2791cd。
- T 将输入框、互动和发送展开在既有底栏；目标锁定、Enter 发送收起、Esc 保存草稿，建议只填入草稿。NPCtalk/Scene 继续原选择协议，公共聊天和礼物入口保留。
- 删除旧居中私聊窗口；修复光标模式 T 字符混入草稿，以及编辑器重开时旧临时注视阻塞当前呈现。
- 1826 项测试、客户端编译、Forge/Fabric 构建及 Fabric 客户端打包通过，BDFL advisor 终审通过。真实输入法、GUI 比例、渲染和游戏交互待实机验收。
- 仅退出目标游戏后替换 CChat JAR；旧 JAR 位于 mods/backup。Bridge 1.0.2、固定台词 helper、旧音频缓存及其他脚本保留。

## 2026-11-07 dev5 头像框与对话关注补修

- CChat 源码 cc701666（对话关注）及 5a5238a1（头像框）；JAR SHA-256 29c70ba5cffcc8f336566a96995c0eb2da9d8669e262f4a5add6d0a07568b17e。
- AUTO 缺素材及 HIDDEN 同时隐藏问号/像素头像和贴图内左上角外框，复用现有资源包标题切片。
- 普通定向聊天在玩家持续直视且角色空闲时限次走近并回望；已有任务、战斗及作者控制优先；身体随真实文字/语音呈现完成释放。固定 BARK / NPCtalk 和脚本默认 KEEP_TASK 保持既有契约。
- 1821 项测试、客户端编译、Forge/Fabric 构建及 Fabric 客户端打包通过。旧 UI 注视交接、自身路径重算退回静止和外来路径保护均有实际 Goal 宿主回归。
- 只在目标游戏退出后替换 CChat JAR，旧件位于 mods/backup。Bridge 1.0.2、固定台词 helper 及旧音频缓存不变；新加载和画面/路径实机验收待回执。

## 2026-11-07 语音缓存策略更新（CChat dev5 / Bridge 1.0.2）

- 自动 LLM 语音改为有界临时内存播放，不读取或写入磁盘音频缓存；旧 cchat_audio_cache 保留。
- 固定剧情台词通过 voiceCacheTag 显式选择可复用语音资产；未标记台词维持原文本路径。磁盘缓存总开关关闭时，标记台词仍可临时播放。
- 配套脚本：kubejs/server_scripts/cchat/dialogue/cchat_fixed_speech.js；SHA-256 55aa03fc5f25e8d44178f3e16106a8ccf700ceaf89ded83536d0e9ef5bdc3430。
- CChat 源码 d96eab2a，JAR SHA-256 cd0ddb9fb4b960377bb917e188f778067d0f52b21df766fe165a7b8f88df6fb6；Bridge 源码 444f3389438de475d88ad06cd79d40b31a0fba01，JAR SHA-256 70da73d9689e7f79dfb4cf53653e36657ad5350d70752b38b44f7244118d1d87。
- 隔离构建：1812 项 common 测试、Forge/Fabric 构建通过；Bridge 210 项测试、11 项部署守卫测试及 Forge 构建通过；脚本 4 项测试及安装版 Rhino 验证通过。运行加载与固定剧情实际语音播放单独记录于部署回执。

- dev+5 新增本机像素头像 AUTO / FULL / HIDDEN，默认 AUTO 缺素材隐藏；部署时游戏已退出，未代启动，下一次加载与实机视觉/语音待验收。

## 2026-11-07 碎の帆灵梦对话手势接线




- 修改 `kubejs/config/cchat_speech_gestures.json`，新增精确模型键 `HCDRS/博丽灵梦ysm-yakumo-v1.3.7（源）/main`；复用 `client_scripts/creaturechat_speech_gestures.js`，其他四个模型配置保持原值。
- 普通实际发言轮换 extra76–extra80，时长分别为 72/53/76/58/68 ticks；骨骼白名单从当前模型动画源文件提取，包括原生 Mouth 与 Mouth1–12。无台词、未显示文字、已完成阅读窗口不触发；逐字/音频未完成时持续衔接。沿用现有受击、战斗、睡眠、游泳、使用物品、骑乘等取消规则及叠层优先级。
- extra75、extra81–extra87 保留手动轮盘使用，本轮未接入语义情绪判断。仅当前客户端实际接收的 NPC 台词生效，未安装客户端脚本的其他玩家需同步该脚本与配置；不自动替换 NPC 的模型绑定。
- 通过已安装 Rhino 引擎执行生产客户端脚本（目标模型专用配置、完整五模型配置各一轮），覆盖续播、完成撤下、中断、换模、重载、断线和禁用。配置与动画时长、工程骨骼核对通过；已部署配置，未执行游戏重载，尚无实机画面回执。
- 客户端配置在脚本求值时读取；需重载客户端脚本或重启客户端后生效，单独服务端 `/reload` 不足。

# CreatureChat / 灵梦 KubeJS 脚本库实况清册

## 2026-11-19 YH 弹幕 Photon 特效

- `client_scripts/yh_danmaku_photon.js` 接收 YH 0.38.0 的真实和虚拟弹幕事件，按客户端资源中的 JSON 规则播放诞生、拖尾和消散。资源重载后只恢复现存弹幕的拖尾。创作流程见 [Photon 弹幕指南](../yh-danmaku-photon-prototype.md)。

## 2026-11-06 说话三方生命周期同步

- CChat 源码 33ab5860：请求身体 Goal 绑定实际 utterance 完成回执，取消/恢复清理；不再按 3.5 秒或 LLM 生成完成提前释放。
- 客户端 creaturechat_speech_gestures.js 持续衔接有限动画，snapshot.complete 后撤下并自然淡出，重载只恢复未完成句子。
- server_scripts/cchat/dialogue/cchat_embodied_dialogue.js 使用 generated / presenting 事实；生成完成不等于逐字/语音结束。显式 RELEASE 仍释放身体，KEEP_TASK 与战斗继续优先。
- 1810 common 测试、客户端编译、Forge/Fabric 构建及安装版 Rhino 回归通过。进程退出后部署 CChat dev4 JAR 和两份脚本，OpenYSM 与素材配置不变；下一次启动及长句实机同步待验收。JAR 构建包含已有工作区基线改动。
## 2026-11-06 客户端说话手势及实机映射修复

- `kubejs/client_scripts/creaturechat_speech_gestures.js` 监听 ClientEvents.tick，只遍历 CChat 实际接收并呈现的台词快照；未完成的逐字文本/语音期间连续轮换既有手势，完成后的阅读停留不再播放；私聊旁观占位不触发。
- `kubejs/config/cchat_speech_gestures.json` 默认 enabled=true；四模型、20 个既有说话片段的真实时长和骨骼由源资产生成。通过 OpenYSM 骨骼叠层保留基础动作，显式剧情/锁定/休息表现优先，活动中断规则由脚本决定。
- 首次实机 ClientLevel.getGameTime 在 Rhino 不可调用，导致每 tick 报错、动画完全不触发。改经 OpenYSM `gameTime(Level)` 与只读 `Activity`，由平台 JAR 承担 Minecraft 方法映射；不使用原版方法别名猜测或 SRG 反射。
- 配套 CChat dev4 与修复版 OpenYSM 0.6.1；安装版 Rhino 回归、OpenYSM common check、既有表现测试及 Forge/Fabric 构建通过。游戏已退出后替换 OpenYSM JAR 和客户端脚本，旧件位于 mods/backup；下次启动后的实际手势画面待验收。

## 2026-11-04 三月精关卡 Loquat 脚本化

- 新增 server_scripts/battle/danmaku_battle/sangetsusei_stage2_loquat.js，runtime=2026-11-04.1。原 22 个球形触发器（含 2 个清怪点）简化为 9 地面遭遇区、1 树屋区与独立中央战；保留 64 个妖精生成槽位和三月精/露米娅原始生成坐标。三位各自登场后回中央集合，优先复用仍存活未败北的 Boss，缺失/败北再补生成。
- touhou:level2 新增单个 Loquat 实例区域，旧 301 个命令/红石/结构方块显式改 air，其他 2,420,299 条记录及其他根字段原字节保留。原件 backups/sangetsusei/level2.original.nbt，活动 SHA-256 39c06aaf809f7f7ed9ea165dbe7975b7458e6d22b90d77e20eecca50f4a8ddbb。
- 修正错误维度、跨实例/随机选怪、全范围治疗/清怪和无效命令；妖精仇视本实例最近有效玩家。中央三人全部 isBeaten/普通死亡确认后，仅给胜利时同实例存活非旁观玩家返回物品及绿色通关 tellraw；满包掉落、失败补发、重载防重。区域 attached data 逐槽持久化，重建自然重置。
- 修正旧设计只改原版生命、未同步 YH 弹幕血量上限的问题：中央用现有 combatProgress.maxProgress / setCombatProgress / validateData 公共接口设 50 并补满，不重置复用者原生 session/法术相位。
- 安装版 Rhino 16 组行为回归和全量 NBT 审计通过，Node 语法通过。未改 JAR、startup、入口或 Cirno；未代重载/重建，尚待新实例 Forge 实测。几何、阶段条件、替代时序与验证入口见 docs/review/2026-11-04-sangetsusei-loquat-migration.md。保留本地 full/数据包 overlay 的现有模板设置。

## 2026-11-04 训练关卡与灵梦分叉教官规范化

- 六项已定向部署：server_scripts/cchat_stage_sessions.js、cchat_training_session.js、同路径替换 creaturechat_reimu_training.js、training/reimu_training.json、training/reimu_training_barks.json，新增 startup_scripts/cchat_training_events.js。规则与台词沿用旧配置，未改 graze.js、关卡模板/NBT 或任何 JAR。
- 教官仅由主灵梦原生 forkNpc 创建，主身日常保留；事件限本轮 membership/instanceId/arena。先确认 MERGED，再结算和退出；付款/奖励不确定时进入恢复，不重放。
- 真实命令为 /cchat_script training status、cancel、start <NPC实体选择器> <stage_id>。start 要权限 2，status/cancel 仅本人；保留原训练下拉入口，旧 /hcdrs、/cchat training 注册已移除。
- 前两关模板、首领 NBT 和 LOD 来源存在；第三关缺本地模板，拒绝且不扣费。第二关原快照带弹幕实体，倒计时体验待实测。
- 根源码 b41fa95a62128748ab8dc49d88a8e196e7599b2c，独立 Web 部署清单 473ae17b0c78134dca9cb017890e0d178444df31，六项哈希回读一致。Node 150/150、部署 4/4，安装版 Rhino 编译 60 脚本无失败组；均非游戏回执。
- 新 startup 桥需完整启动游戏，/reload 不足。本轮未启动游戏、发布草稿或执行训练。详见源工程 docs/scripting/stage-training.md 与 docs/review/2026-11-04-training-script-deployment.md。Dynamic Stage 源码缺口仅报告、未改。

## 2026-11-02 时令 v5：精简提示正文并去除活动重复

- 修改 seasons/cchat_seasons_bridge.js 的摘要格式：仅保留纪年、季节/亚季、节气日期及当日节庆名称；无节庆写“今日无节庆”，配置异常写“节庆未知”。删除优先级指令、原版 Day 解释及活动防御说明。
- 当前日历与感知摘要不再复制 knowledge_statement；完整活动背景只通过 gensokyo_active_festival 注入一次。原模组 API 数据来源、v4 无轮询机制、九条配置规则和文案均保持原实现。
- README 补齐事实来源、配置匹配、WORLD upsert/delete 与空关键词检索流程。明确 suggested_topics 未执行，当前只是知识注入，没有场景生成、NPC 调度或发奖。
- Node 44/44 与安装版 Rhino/感知缓冲/共享合并/六条渲染窗口/知识检索联测通过；新增精简正文精确断言与活动全文不重复回归。加载标记 calendar-brief-context-v5；未代执行 /reload，尚待实机加载。

## 2026-11-02 时令 v4：去除定时轮询

- 修改 seasons/cchat_seasons_bridge.js：删除 ServerEvents.tick 每 100 tick 回调和每 60 秒知识文件复核；保留原模组 API 数据来源。
- 新语义：世界加载/运行中脚本重载初始化，玩家消息事件在生成请求前按需读取；仅日期、节气、节庆或配置签名变化才核对并更新 WORLD 知识，同日不因时间经过而复核文件。无人交互时保留上次知识快照；NPC 自主对话无玩家消息钩子，不承诺其启动前刷新。
- 已核对 Ecliptic Seasons 的 SolarTermChangeEvent 与 SolarDataManager.sendAndUpdate：事件只在换节气时发布，不能当逐日事件。没有新增 tick/重复定时器、startup 桥接或模组变更。
- global.cchatGensokyoCalendar.syncKnowledge(server, true) 可显式强制修复编辑器中手工改动/删除的受管条目；失败在下一次玩家对话或显式同步重试。
- 回归 Node 43/43 和安装版 Rhino/集合/感知缓冲/六条窗口/知识检索联测通过；新增空闲无读取、禁止 tick 注册、冷启动/重载初始化、同日无周期复核、日期及年长变更、按需重试。README 已同步。加载标记 calendar-on-demand-v4；待游戏 /reload，未冒用 ENTRY 13 的 v3 回执。

## 2026-11-02 ENTRY 13：当前日历实机注入确认

- 日志回执：19:06:19.138 已加载 calendar-world-context-v3；19:06:25.831 WORLD 当前季历同步成功（第百三十季、小寒第 4 天）；19:06:36.782 灵梦时令夹具发送并回读成功。
- 用户提供请求 1bad155f-5e3f-4d14-b79b-875cb3a36306：Curated World Knowledge 和 cchat:seasons_environment 同时包含冬之月（季冬）、小寒第 4/7 天及今日无特殊节庆；灵梦回答“小寒”。普通日历注入及该次问答已实机确认。
- README 同步实机证据。节日切换、跨日、其他 NPC/维度仍待相应实机回执；本轮未修改运行脚本或模组。回复遗漏 voice JSON、擅自断言屋檐结霜另列为输出质量问题。

## 2026-11-02 时令第三次补修：不可变列表与六条夹具窗口

- 范围：seasons/cchat_seasons_bridge.js、同目录 README.md，配套回归 kubejs/tests/seasons_bridge.test.cjs、rhino/SeasonsBridgeRhinoCheck.java；未修改模组源码或 JAR。
- 实机证据：18:54:34 已加载 dimension-property-fix；18:54:41 WORLD 同步报 java.util.ImmutableCollections$List12 反射 IllegalAccessException。快照 entries 先复制到公开 ArrayList 再访问，避开 Rhino 对包私有集合实现的反射限制。
- 独立根因：安装版 EntityChatData 两条渲染路径均硬编码 maxItems=6。已直接调用安装 JAR 的 RequestBoundFixtureFilter、ContextBuilder 复现七条候选中的共享日历被淘汰；PerceptionBuffer 接受夹具不等于最终请求包含夹具。
- 修复：新增 WORLD 常驻条目 gensokyo_current_calendar；普通日也提供当前主世界季历，消息事件在请求前更新，心跳每 100 tick 核对。gensokyo_active_festival 保持按期插拔；无效配置只更新可靠日历，不删除旧节日。顺序写入使用每次返回的新 revision。
- 夹具保留，summary 限长 256，首次发送后经 listPerceptionFixturesForPlayer 回读确认并记录；集合回读同样复制到 ArrayList。加载标记 calendar-world-context-v3。已核对根目录及两个存档知识开关 enabled=true、maxInjectedEntries=8。
- 验证：Node 38/38；安装版 Rhino、OperationResult、PerceptionBuffer、请求共享合并、六条渲染窗口及 KnowledgeRetriever 联测通过。Minecraft 与知识落盘仍为宿主替身，不能视为真实 NPC 验收。
- 实机待验：/reload 后日志出现新标记及“当前季历 WORLD 知识同步成功”；新请求的 Curated World Knowledge 必须出现“世界时令”及当前季历。不能再以 cchat:seasons_environment 是否挤进六条窗口作为唯一验收标准。本轮未代执行游戏 reload/重启。

## 2026-11-02 时令夹具缺失：dimension 属性补修

- 实机日志：18:47:35 已加载上轮脚本，18:47:42 起持续出现 Cannot call property dimension ... it is "object"。上轮 32 项离线测试缺少 KubeJS 维度属性形状，未证明时令实际进入请求。
- 修复 seasons/cchat_seasons_bridge.js：直接 Level 的识别不再要求 dimension 必须是函数；兼容 ResourceLocation 属性与原生 ResourceKey 方法，维度元数据读取失败不再使有效日历整体失效。加载标记为 dimension-property-fix。
- 已参考 D:/IdeaProjects/Ecliptic-Seasons 的 EclipticSeasonsApi、EclipticUtil、SolarDataManager，以及 D:/IdeaProjects/creature-chat 的 EntityChatData 和 PerceptionApi；已安装 KubeJS 的 LevelKJS#kjs$getDimension 确认为维度属性来源。无需修改或替换模组 JAR。
- 新增两项补修前失败、补修后通过的 Node 回归；现共 34/34。Rhino 检查同时覆盖 Java getter 属性和原生方法形式，以及实际 OperationResult/集合调用。测试宿主仍为替身，未模拟完整 Minecraft。
- 补修已写入当前整合包，README 已更新；本轮未主动游戏 reload/重启。需重载后确认新的 LLM 请求出现 cchat:seasons_environment，不能仅凭离线测试宣称实机成功。

## 2026-11-02 四季节气桥接修复

- 脚本：kubejs/server_scripts/seasons/cchat_seasons_bridge.js；配表：同目录 gensokyo_festivals.json；交接：同目录 README.md。
- 使用内置 JsonIO.readString 读取配置，避开服务端 java.io/java.nio 类过滤；校验重复 ID、节气/季节矛盾和非法日期，失败缓存到显式重载，配置异常不按普通日删除持久化知识。
- 感知夹具删除不受支持的 timestamp，补齐 observedAt、subject、observerNpcId、authority、dimension；检查注册和发送的 OperationResult，失败不再冒报成功。直接 Level 保留原维度，无四季的维度回退主世界，对话优先取 NPC 的 Level。
- WORLD 作用域仅管理 gensokyo_active_festival：启动/重载按持久化快照清理残留，写入失败保留重试，同 ID 文案修改可更新；相同状态避免反复写盘，60 秒复核。配置重载会重置同步缓存。
- 盂兰盆保留 END_OF_HEAT 第 2/3 天，季节改为 AUTUMN；日期数组支持 -1。API 首年 1、节气日零基的换算经已安装黄道四季 0.15.5 字节码核对。
- 回归入口：kubejs/tests/run_seasons_bridge_checks.ps1；Node 32 项和已安装 Rhino/OperationResult 的 Java 集合、夹具、失败重试及重载清理检查通过。Minecraft、JsonIO 宿主入口和知识持久化在 Rhino 检查中为替身，未据此宣称实机验收。
- 本次仅文件修复，未主动执行游戏 reload/重启、替换 JAR 或提交；需 /reload 后做实际对话和节期切换验收。

## 2026-10-29 CChat 1.2.7 固定台词与 Web Editor 配套部署

09:04:15 +08:00 安装 CChat 1.2.7+1.20.1、11 份必要配套 server_scripts 和匹配实际安装来源的 Web Editor 单 HTML。根源码 4478b975097ddd392c8d25a78d5a4e6c2c0403e4，独立 Web c51c3d873a012a38900a6a0ff9aa649bf352680f。固定台词支持 TALK/BARK；共享入口透传第七参数，环境台词 BARK，既有明确玩家交互对白保持 TALK。原台词、距离和数值常量不改写。

JAR：mods/creaturechat-forge-1.2.7+1.20.1.jar，SHA-256 876836b56ffc37534a4e6b8f5fefa660ca72dba11bbb7855414b382a3e5ba594。旧 JAR 已移至 mods/backup/creaturechat-forge-1.2.6+1.20.1.20261029-fixedspeech.4a374c264be4.jar。Web：kubejs/cchat_web_studio/dist/index.html，4,732,160 字节、两个内嵌 Worker，SHA-256 4c91b122985c46e189b720100d8bb3d29d27d66176169c54e24b2887608756f4；5200 首页响应 200、字节及哈希均一致，无 Web 备份。

| 脚本（相对 kubejs/server_scripts） | SHA-256 |
| --- | --- |
| cchat_fixed_speech.js | d3bbe407322b2fd19d70a4702ae1120146430569511f32bad48e6ed1f07e4113 |
| cchat_focused_talk_engine.js | 3d1b69dc2616a398e745e3e1a63e16ab23e714ecf415a581e48cbd56121673cd |
| cchat_action_registry.js | 331f7e2ede09fc78bbab85b5541145ec174f0f92c1aa798640055f01d49f3c25 |
| cchat_action_runtime.js | 4031899d11e03e714bee83191c3deed13215b74be364a5036aafe2752b3ecc3b |
| cchat_action_host.js | dd99a441e993af73975132ddc8672902cc95b3383a2d4b283c5cbf0b1b08f828 |
| cchat_action_tests.js | af09934359b2fcb1f76ac66eabe363f58caf853760384b113f797fd791eb906a |
| cchat_scene_contract.js | c0b28ba8f7dc9ea57ff4837e86ad293038ca741ca44ef1a20f41230af0ff50c1 |
| cchat_scene_host.js | 82caa9d0837883718a5829016b02c6f4f664ff9437f50efe18507e26b5503b44 |
| cchat_reimu_daily_engine.js | a93e6c86306ca17e7a08a75bfc404d0545f94f25bbdcb576b7bd8a01c3d881d7 |
| cchat_reimu_feed_engine.js | 246de26c8f254a409ab721efda65212b4899aff1dabc429e115ec400c82aa7b2 |
| cchat_reimu_speech_engine.js | 20f8805226899a0a260a9465e54ce76e3e4d18dcde9ce957dea7960779e619d1 |

65 份实际来源与正式生成器清单逐项核验一致，snapshot 3a141861a1efe588b88e40a89ba0736f9e7fcc388ae237df3edb715c6b5618bf；保留 7 个 reviewed flow、8 个 unreviewed reference set 和 source_spar incomplete 提示，不放宽门禁。安装组合 Node 155/155、目标 Rhino 编译 11/11、生成器 --check、单 HTML 构建与浏览器验证通过。保留实例原有 cchat_reimu_engine.js 等本轮未选脚本。

09:00:08 显示真实 60 秒选择窗，09:01:08 实际超时采用规则授权的默认重启；09:01:39 请求正常关闭，09:01:41 收到 All dimensions are saved，09:01:44 确认旧 PID 58220 退出，未强杀。09:04:35 从原入口 D:/.Minecraft/主整合包/PCL/LatestLaunch.bat 启动目标 PID 77724。新日志 09:04:38 发现 1.2.7 JAR，09:04:52 核心及 Bridge 初始化，09:04:58 Bridge setup/SVC 插件初始化，09:05:03 客户端初始化完成。

截至 2026-10-29T09:05:53.366090+08:00 尚未进入世界，无新 server_scripts 加载回执；脚本为磁盘部署完成，服务端加载及真实气泡、聊天栏、Urge、多人旁听和语音播放仍待进世界验收。未代用户进入世界、运行剧情、执行 reload 或调用付费模型。草稿、配置、存档和原 Bridge JAR 未更改。源工程回执：docs/plans/2026-10-29-fixed-speech-127-deployment.md；机器证据：build/deployment-127-20261029/。


## 2026-10-26 灵梦日常台词不进入聊天框

23:45:04 +08:00 离线部署 CChat ba225536 与配套 daily/speech/util 三份脚本。publishNpcMessage 新增 showInChat（默认 true），日常引擎 reimu_daily 两条发布路径显式 false，共享 reimuSay 与其他调用默认不变；util 包装器在 NEARBY 和 PLAYERS 分支均透传该选项。只关闭左下角 ChatHud 投影，保留头顶气泡、打字机、独立发言收据、客户端历史与短期发言事实；日常 API 不可用时不再回退原版系统消息。Web 画布、生成资产、Bridge 和其他脚本未改。客户端与服务端须配套更新。

已安装 SHA-256：CChat JAR 4A374C264BE43C4CCD5BBB0001E625BDC6B1187B0B2E8D4C0545F3D5627D3B62；daily AA55EECF9E829E27A96376077EED9735D4260D9F36AAB887D38591BE75D47880；speech A5182DE3C6CD4155CA61D89042BE491A814AABA332582CAA0D705067526A92A0；util 1D81EA23C792598BE038FAC0F7D998BE8A5420C53978FAB722B266376889DD1B。common:test 1577/1577、Forge build、脚本回归 5/5 与 Web 日常/handoff 20/20 通过。目标游戏未运行，未终止进程或主动启动；仅磁盘部署，加载与实机气泡/聊天框验收待下次启动。旧 JAR 在 mods/backup，详情见源工程 docs/plans/2026-10-26-reimu-routine-chatbar.md。

## 2026-10-26 正式 NPCtalk 自由脚本库部署

安装 kubejs/server_scripts/npc_talk_focused.js，来源 CChat 3706cd8c，SHA-256：558B89654C8E43FF6C8A2F6957444F0E8C45740DFA90F7603CAC852F77071489。它是可选自由 KubeJS 源码库，导出 global.cchatFocusedTalk；只有作者显式 start 才发起谈话，不存在定时或 tick 自动开谈。

原生 CChat API 提供会话、closing、真实输入／证据与多人候选权限；该库只包装自己拥有的会话及回执。角色友谊确认和调查业务结算仍由自由脚本按需编写，不自动为全部角色启用。Web Editor 的 FSM／Scene／Story 继续通过既有节点、编译器、运行器及节点退出清理控制；本次未注册节点、descriptor 或手写 executor，也未改 Web 项目／发布图／引擎运行脚本。安装本库不代表完成可视化深谈节点集成。

配套替换 CChat 1.2.6（3706cd8c，SHA-256：5500D66B7B5FEE63F96F1A984FF7F779FFB35C9C30340074671466F3DDC7A432）和 Bridge（最终补修 8a73c68，SHA-256：B3733B68B1746217FFDA4E106BEF2FB52C400EF6A4113DFF1F3BEF7E723CA1A2）；客户端与服务端须配套更新。旧 JAR 留在 mods/backup，其他 server_scripts、语音配置及 Web HTML 哈希未变。

22:56:16 用户在实际重启选择窗选择立即重启；22:56:19 新日志确认世界完整保存，22:56:44 正常退出；22:58:56 离线成对替换与三文件哈希核对完成。原入口重启后，23:06:34 日志确认 npc_talk_focused.js 加载，随后进入集成服务端。

部署核验补修 Bridge 的 voice 绑定入口：实际 writer 已走六参数解析器，旧五参数 hook 会被绕过；修复和字节码红绿回归完成，最终 178 测试、11 项隔离部署测试及 Forge build 通过。23:07:40 用户再次选择立即重启，23:07:49 世界正常保存退出，23:08:48 离线单独替换 Bridge；23:09:05 从原入口启动 PID 10536，23:09:21 确认 CChat／Bridge 初始化，23:09:25 setup 和 SVC 插件初始化完成。补修后 23:09:45.401 再次加载 focused 自由库，82/82 服务端脚本零错误／警告，23:09:54.547 SVC API 绑定；23:11:10 核对全部目标哈希及进程正常，无本次相关加载异常。补修未再改脚本或 Web 引擎。真实追问、多人候选和语音播放仍待玩法验收。详细记录见源工程 docs/plans/2026-10-26-focused-npctalk-deployment.md；两轮机器证据位于 build/deployment-focused-20261026 和 build/deployment-focused-voicefix-20261026。

## 2026-10-25 00:01 FRP 浏览器绑定指令提示修复

仅替换 cchat_web_studio/story_access.py，将退役的 /cchat-story-device bind 提示修正为已安装游戏脚本实际注册的 /cchat_script story_device bind。来源独立 Web 45b5dd994e420ff9897a979a2d23c1327e32a6fe；已装 SHA256 216fbe820885e1e7025b07c7ae0e44be211abe8671e45c47815a30cfd0d48fb7。保留远程登录、OP、一次性码、时限和撤销检查；不自动授权。

通过现有接口正常重启 Web 后台并验证新 boot ID，本机与 FRP 公网页面均恢复 200，HTML 哈希未变；项目身份和 revision 保持一致。用户需重新登录、重新申请码，由游戏 OP 执行新指令；真实玩家绑定未代行。设备授权/命令树/HTTP 回归 16 项通过；分享套件有 1 项在未改动基线上复现的既有短密码失败，未删断言。未更换 JAR、游戏脚本或前端，未游戏重启/reload、未创建备份。详情：源工程 docs/plans/web-device-bind-command-deployment-20261025.md。


## 2026-10-30 1.3.1 远离不截断脚本修复

2026-10-30T20:37:33.292355+08:00，仅更新 cchat_embodied_dialogue.js，源码 0fe427d5ca21e98f6edb6735623abef383b4881a。
普通 7.5 格 / 伴行 12 格退出改为 RELEASE：只释放移动/注视，不取消生成、逐字或语音，不追加离场断点；听众距离保持原生 hearRange / 私聊收件人规则。
SHA-256：9e1b7ebae5c28b9db695357a714e8b2ac20091aae9892a0a6a418a849a6f8855。Node 15/15、Web 25/25、安装 Rhino 生产回调检查通过。
游戏保持运行，只更新脚本，未替换 JAR、HTML、用户草稿或存档；其余 87 份脚本哈希保持。磁盘部署完成，待玩家 /reload 后验收。
源工程记录 docs/plans/2026-10-30-departure-hearing-131.md；机器回执 build/deployment-departure-131-20261030/。


## 2026-10-30 1.3.1 发言生命周期配套部署

20:24:12 +08:00 离线安装本体 1.3.1-dev、Bridge 1.0.0（协议 5）、11 份既有正式脚本及单 HTML。
根源码 973888f1ec56864f6f5f4150dbe8dcddc4512ce8；独立 Web 23e86e6832a109b193835ade7b8896c56c3b64c7；Bridge dcccfa3。
日常忙时静默丢弃、保留台词等待实际文字/参与音频完成、interrupt_speech 显式取消并交接；不引入全局发言优先级。

| 文件 | SHA-256 |
| --- | --- |
| cchat_reimu_speech_engine.js | 46c78611c2923d687638b7cd62c6a94e29a0355fa3ba9c453353b9b74750df29 |
| cchat_action_host.js | c265b5ecdd4528073aedb1485d27123dca331f426a6f48ff4dea587ae3139a4f |
| cchat_action_registry.js | 0b9ed6a781bffea580f464f42d11c1987d2899706b20a40023eedbb011f69c27 |
| cchat_action_runtime.js | 564b0b98508551d7833637f255fabce6283107dc0a916f2912016dc4acd04b42 |
| cchat_action_tests.js | 698305550bba5369b6ac34f679e2db08e83858d5610e55f3a7a2c3bb1d8348d7 |
| cchat_fixed_speech.js | 7e5679fde935f9908912ed0f8b421488f90928174e29abfc7e453501314d00d9 |
| cchat_fsm_contract.js | e1521b7dcc05fe8864761d3407906188c2e9674c591205bd6691b1e3a15fbf77 |
| cchat_reimu_adventure_engine.js | e184607b5fc44422dd33f837d30941f1cdf148c37ef0ff83b0983742721bc850 |
| cchat_reimu_daily_engine.js | 6517026f55b2aaa2fefdfb8e810e691fbd28430a3808a0204a69aaedcd32781a |
| cchat_scene_host.js | 78e2156d01639a9cceb9b9063846a972eedd1d9c448fe95a7a2060c7bfe98dce |
| cchat_scene_runtime.js | 446e9d2584a3c47d27e80903c3f28996e4e8eed054304a8d86eae39c44978fa0 |
| creaturechat-forge-1.3.1-dev+1.20.1.jar | 79a2a8edce50073da9abb8975ec526d235d6c4d87adb7d0fc19c0878d813b67e |
| cchat_voicechat_bridge-forge-1.20.1-1.0.0.jar | 7e8bdbcd97f0ef7a9e2fbf0da6ac6e586d4839f8b55483b20f71b0d99dbcf4d3 |
| index.html | c070bd471e5a490985721329ced09f3ef3f161ec9c1693040c4b802d790d53ff |

正式来源生成器按 prospective 组合生成、--check 通过；base 68 份实际来源哈希均匹配，角色源包含 audited baseline，保留 source_spar incomplete 提示。
目标 Rhino 64 文件、8 宿主场景及 singleton/reload 通过；单 HTML 构建和浏览器验证通过。HTML 4,816,264 字节，5200 首页 GET 与磁盘一致。
旧两份 JAR 仅移入 mods/backup；活跃目录各一份。77 份未选脚本及 3870 份配置/工作区/草稿哈希不变，未写存档、无 Web 备份。
游戏进程为 0，未启动或 reload；加载及真实气泡/语音验收待玩家启动。源工程回执 docs/plans/2026-10-30-speech-lifecycle-131-deployment.md；机器证据 build/deployment-speech-131-20261030/。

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
- 可见序号按物品 ID 与附魔列表去重，和 JEV 菜单一致。整合包默认关闭通用对话的 `hold_item`、`stow_item`、`drop_item` 注册。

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
- YH 来源 ID 为 `youkaishomecoming:<key>`，editor 新建为 `editor:<key>`。普通对白的 persona 片段、动作候选和执行均按 `kubejs/config/cchat_ysm_dialogue.json` 的模型白名单筛选，仅开放有限时长的纯参数表情。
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
- **关卡**：`reimu_training_1/2/3`（早苗 / 魔理沙 / 蕾米莉亚配置，第三关本地缺模板）。主身留在原世界；原生分叉灵梦作为教官进入已确认的独立实例，不用命令字符串代替 provider 回执。
- **三星（三条件完全独立）**：生存满 45 秒（`durationSeconds`）、擦弹 ≥100 次（`grazeTarget`）、击破首领；结算文案与 Actionbar 全部读 `cfg`，不再有硬编码 60/100。
- **成长**：每星 hit_box −5%（1/2/3 星 −5/−10/−15%）、2 星起 graze_effectiveness +5%、3 星 +10%；永久 AttributeModifier，两条固定 UUID。
- **掉落与结算**：处理范围限本轮 membership/instanceId/arena，无全维度 drops 拦截。击破沿用原符卡奖励，确认原生 MERGED 后才结算、退出，完成回执防重复。
- **注册**：统一 `/cchat_script training status|cancel|start <npc> <stage>`；保留 `cchat:training_select` 下拉，未注册旧训练顶层命令或不存在的调试子树。
- **钩子**：`startup_scripts/cchat_training_events.js` 桥接真实 Forge 擦弹与胜利事实；`graze.js` 保留原 XP/消弹业务。`global.onBossDefeated` 兼容入口限本轮首领；导出 `global.reimuDanmakuTraining`。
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

2026-11-26 起由 YH 负责弹幕战锁定、标记和鼠标位移。ReSt 已移除独立 LockOn 及其四个桥接脚本，CMDCam 负责镜头，Viewpoint Radar 通过 YH 状态同步。

| 脚本 | 作用 |
|---|---|
| `startup_scripts/graze.js`（priority 10） | 擦弹/中弹判定；经 `player.persistentData.cchat_live_graze` 与 `global.onDanmakuGraze` 把计数同步进服务器脚本上下文 |
| `startup_scripts/reimu_feed_bridge.js` | 反射读取 `ReimuEntity.feedCD`（这些 API 只在 startup 环境可用，server 侧经 `global.reimuFeedBridge` 消费） |
| `startup_scripts/stage_dimension_state.js` | dstage 维度进出状态持久化（特训/冒险跨维度判定依赖） |
| `startup_scripts/danmaku_no_knockback.js`、`mob_battle_music_marker_firework.js`、`llmcore_purpose_registry.js`、`kjs_item_registry.js`、`register_sounds.js`、`keybind.js`、`yh_classic_control_camera_scroll.js` | 弹幕击退、MBM 时间线 marker、LLMCore Purpose 注册、物品/音效注册、按键与相机监听（Forge 监听需重启客户端）。`achievement.js` 为空占位文件，不参与加载逻辑 |
| `client_scripts/creaturechat_fsm_diag_client.js` | FSM 面板客户端（LDLib UI + 三个网络通道的发起/回传） |
| `client_scripts/lockon_radar_sync.js`、`danmaku_radar.js`、`yh_classic_control_camera.js`、`smartkey/smartkeytest.js`、`dim_sync.js`、`mob_battle_music_marker_test.js` | Viewpoint Radar 读取 YH 的有效鼠标平面及确认锁定目标，登出清除雷达目标。其他脚本负责弹幕雷达（Curios memory 物品缺失时禁用）、经典控制相机、维度同步等客户端表现。 |
| `client_scripts/smartkey/yh_classic_camera_prompts.js` | 根据当前绑定显示 YH 弹幕战锁定、切换目标和切换鼠标平面的提示，另提供 CMDCam 镜头操作提示。 |
| `client_scripts/yh_classic_control_camera.js` | 读取 YH 手动战斗飞行的镜头预设，应用独立的俯视、背视或第一人称视角。中央的第一人称转视角预设立即结束自有跟随镜头。滑翔沿用自己的档案，第一人称请求释放后恢复原视角。 |
| `client_scripts/keybind.js` ↔ `server_scripts/battle/keybinds.js` | Booster 按已绑定按键启停（默认 K）：客户端原生滑翔准备/包顺序，服务端校验后激活与持续推进；状态切换仅一次清除三维侧向速度，保留视线轴速度，超出原版逐轴 ±3.9 时同步全精度快照；不修改飞行权限，停止滑翔即停用。注册沿用 `startup_scripts/keybind.js` |

---

## 6. 测试与回归入口

```powershell
# 全量（Rhino 执行脚本 + LLM 日志检查 + node llm_error_reload）
.\kubejs\tests\run_cchat_checks.ps1

# 纯逻辑/静态断言（改动这些脚本后必跑）
node --test kubejs/tests/creaturechat_tea_action.test.cjs      # 就座锚点/偏移断言
node --test kubejs/tests/reimu_food_roles.test.cjs kubejs/tests/creaturechat_rhino_syntax.test.cjs
node --test kubejs/tests/creaturechat_entity_lifecycle.test.cjs

# Booster 启停/原生滑翔调用顺序（Node + 安装 Rhino 行为夹具）
.\tests\booster\run.ps1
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


## 2026-10-25 08:37 Story 恢复脚本部署（未实机加载）

目标：归家之梦ReSt/kubejs/server_scripts。来源根仓库原子修复 360abe3fe4d79fda62e49d550d67d643ad64a981 和 7e673459469d9258f2a64de72a57422f4459542b。2026-10-25 08:37:54 +08:00 仅替换下列四份脚本，复制前核对旧文件，复制后逐一验证源文件与安装文件 SHA256 相同。

| 脚本 | 已安装 SHA256 |
| --- | --- |
| cchat_story_runtime.js | B8C91295B4DF193A573A0BDE52B7F509C3D466B1C6E849C9F581F21567EC5B29 |
| cchat_story_tasks.js | CE390F53E541F8A2C8BDBB9F80F54552E0A39947ED3D383DE2F3387C883AA42C |
| cchat_story_bridge.js | DBCFE231ED03F8084066E75ABC793279B70149781BA849460CAAAB236B3CFC58 |
| creaturechat_jev_intent_engine.js | 45C9C8E4847CBCA491E41837D88B221F272A47451CF84E640D887042555EE880 |

真实安装 Rhino 离线验证：61 份相关已安装脚本编译通过，8 项既有宿主替身场景通过；直接读取已部署生产依赖的 Story 恢复组合用例 23 条断言通过。引擎 rhino-forge-2001.2.3-build.10.jar，SHA256 FED2211429301BF043864183CAB9AB8E92D4CC4DBB9E488CE6C75217C54584A6。根测试仍有已复现的 5 项基线失败，未删除或改弱断言，不能称全仓全绿。

部署时目标游戏未运行，唯一 Java 进程为 Gradle Daemon。当前仅确认磁盘部署；下次启动整合包并进入世界时加载，无本次 reload/游戏加载或 Story 通关回执。未更换 JAR、Web 成品或 Python，未停止任何进程，未改写草稿、Story/Scene、运行历史或实体状态。未知归属的旧等待、缺失 fallback、内嵌旧 Scene 及对话拒绝仍需分别核实。

保留本清册先前未提交内容和两份 config 的修改。详细记录：源工程 docs/plans/2026-10-25-story-recovery-deployment.md。

## 2026-10-25 13:18 NPCtalk topic urge 与沉默收尾配套部署

来源：根源码功能 5b680e68，构建源码 f7a45aaf775795630f576b0670ca59e4b2454f54。部署 ID 20261025-131817-0f3dc116。目标游戏在构建准备期间已退出；代理未关闭或强杀，没有正常保存回执。部署时再次核实无目标游戏进程，离线安装下列四项，逐一核对 SHA256：

| 安装路径 | 已安装 SHA256 |
| --- | --- |
| mods/creaturechat-forge-1.2.5+1.20.1.jar | 8219DB68CC75042B89919880581C048037D3CE5B2374C1FD1D02A264943C4747 |
| kubejs/server_scripts/npc_talk_topic_urge.js | C8786B4CE2EA393F354AD6DDE447FE86D71F6B9B0452EC6B31B610600D199077 |
| kubejs/server_scripts/npc_talk_encounters.js | 094EB993AE9F694772638CA8B7DDA64FC1C62FD2710F9075A9EED64FC654BFDE |
| kubejs/server_scripts/npc_talk_hybrid.js | FDA039FE320C3F0BC032FE4D633C193E5B2D2C046E188287F0904FF6C141BC2E |

新增 priority 2 的 topic_urge 账本／话题裁定，priority 1 的 encounters 复用真实事件门槛并保留原六项策略参数；hybrid 在 topic_closed 后停止信箱续聊。进行段固定沉默入口触发 closing 收尾，收尾不开新问题或候选；非一对一正式会话，也未实现模型主动收尾或多人发言权裁定。

Node 135/135、定向 Java 138/138、安装版 Rhino 三脚本编译及生产账本／策略执行通过，Forge remapJar 成功。旧 JAR 仅备份于 mods/backup；两份旧 JS 回滚件仅在源工程 build 暂存。没有改 Bridge、其它运行脚本、用户配置、Web 成品或存档，保留本清册此前未提交内容。13:19:12 校验 gameDir 后通过原 PCL/LatestLaunch.bat 发起启动；游戏加载、真实模型话题选择和点击沉默自然收尾另待回执。详见源工程 docs/plans/2026-10-25-npctalk-topic-deployment.md。

本次加载增量：新目标进程 PID 67392；实际新日志在 D:/.Minecraft/主整合包/logs，目标 JAR 于 13:19:17 被 Forge 识别。13:19:52.786～13:19:52.967 三份 NPCtalk 脚本成功加载，汇总 81/81 服务端脚本、0 errors／0 warnings；hybrid 扩展及指令树注册正常。启动后四文件哈希再次一致。没有主动触发付费模型或代替玩家提交选项；自然收尾效果与异常场景仍待实际交谈验收。


## 2026-10-28 Story Recast Web 单 HTML 部署

独立 Web 2c52359a9184c0d24f0679e04dffd8b8ebc8ba2a，根镜像 55b0710738b9a2a6dea74d5a96d1765bbb984324；仅替换 kubejs/cchat_web_studio/dist/index.html，4715216 bytes，SHA256 7951f866e1330192561bf291bbc1959d7fdeb4418d696173c76be3496ecbdbdd。真实安装来源 snapshot 1ef3cf86d661902451378cd77c85d308bc94f186bf806ff291f7d298309c2ac6，63 文件与六份契约部署前复核。没有部署源码、脚本、JAR 或备份，没有重启/reload。

换角、事务保存、两项 P2、严格运行门禁、真实离线编译、生产懒加载、单 HTML、主工作区四项性能复验通过。实装组合单测 171/172，唯一失败为未安装 npc_talk_focus 的新增字段用例；原断言与失败保留，未知能力不展示为已安装且执行编译拒绝。非全库全绿。

磁盘、本机 5200、FRP HTTPS 均返回同一新成品；只读真实页面已确认主页和已有 Story 的换角面板。未代替玩家应用、保存、试演或调用模型。草稿/revision 保留；实机剧情效果未验收。详见源工程 docs/plans/web-story-recast-120x-deployment-20261028.md。保留本清册原未提交内容。

## 2026-10-30 1.3.1 多角色 JEV 批量仲裁部署

源码：4863e797767b17d9020b34dfbfcc090ad511f496。正常保存并确认 PID 76352 退出后，配套替换本体与可选 JEV 脚本；版本仍为 1.3.1-dev。

| 文件 | SHA256 |
| --- | --- |
| creaturechat-forge-1.3.1-dev+1.20.1.jar | a9bc032dffcccbcc1da5a0de78e752060f76e4b30c36884b0d4bb5bab8b35941 |
| creaturechat_jev_chat_arbiter.js | 04e938261d7e3aa1abb9f4c87b798c5fd150b49416377f9a721fa5f047a77777 |

单请求 candidates 数组携带全部合资格角色的人设与相对几何；结果按 UUID 支持多个 TALK/URGE。Java 1697、Node 20、Web 51 及安装 Rhino 通过。Bridge、Web、其余脚本与用户数据保持原状；旧 JAR 只放 mods/backup。加载与实际多角色行为分别验收。

## 2026-10-30 npctalk_focus 可选指令脚本部署

源码 a5d510412076342e1344818703673fa0ab21fb5f；仅新增 kubejs/server_scripts/cchat_npctalk_focus_command.js，SHA256 cf34d0cca3c8663f9031e997ac41ba8d015eccb5faa2654d394bf0dadb542b8e。

/cchat_script npctalk_focus <玩家选择器> <NPC选择器> <话题>：单玩家/单 NPC，OP 2，沿用原生 Focus 适配器的默认值与会话所有权。依赖的 npc_talk_focused.js 与 npc_talk_hybrid.js 已核对与源码一致。

Node 104/104，安装 Rhino + Brigadier 命令/Java 列表/绑定/原生默认值/权限/失败/reload 取消通过；静态 inspect-js 与来源检查通过。只完成磁盘安装，需 /reload，未主动调用真实模型。未替换 JAR、Web、其他脚本或用户数据。

## 2026-10-30 npctalk_focus UUID remapping hotfix

Source e13981c7e50553f9a6f19cf4d257abe50f88d60e; replace cchat_npctalk_focus_command.js only. getStringUUID() corrected to the KubeJS-exposed getUuid(). SHA256 81c4d2a3766ff2eb1084485571f868c9f5228d26f58ca389331aca5b49d89bf1. Node 104/104 and installed Rhino RemapForJS + Brigadier passed. The former host double exposed an incorrect UUID alias; corrected checks hide native aliases. Other 88 scripts unchanged. No JAR replacement or reload; game acceptance pending.


## 2026-11-01 1.3.2 异步监视快照部署

离线成对更新 CChat 1.3.2-dev 与 cchat_action_host.js、cchat_action_tests.js。Java 后台线程完成 JSON 编码和原子写盘，脚本显式管理 owner 生命周期及 published 回执；实体采集仍在主线程，保留监视 2 tick / 全量 40 tick。源码 c6160092（实现 4bc85fff）、Web 6d6e847，来源快照 53705432db5cf1eee588ac3a8cd8625221570e315c034c159c5c56fc27f5d47d。

| 文件 | SHA-256 |
| --- | --- |
| creaturechat-forge-1.3.2-dev+1.20.1.jar | 36bb0e2b48dec1fa921b3d52a344e21c18d463373d9167f752e3f447298e3731 |
| cchat_action_host.js | 94e98276d1646eccbfaaff6b528606fca06a587312b117840680a35c527f21df |
| cchat_action_tests.js | 28a54d5671355eb9c4686660249e21b88cb775b30630da19fe4307f383968c55 |
| index.html | 2109ad15994fb7623835ad09685fa7d39d84017763e74706c549495a094b4163 |

Java 14 项、Node 105 项、53 生产脚本 Rhino 编译及生命周期/Scene 回归、Forge build、单 HTML 构建和浏览器验证均通过。旧 JAR 仅移入 mods/backup；Web 无备份，用户草稿和其余 71 份脚本哈希不变。用户真实选择立即重启，世界已正常保存并退出；磁盘部署及哈希核对完成，已从目标整合包工作目录调用原 PCL 入口重启，最终 PID 16844；14:15:23 确认加载 1.3.2-dev JAR，14:15:40 确认 CreatureChat 客户端初始化完成。当前未进入世界，服务端脚本及异步发布回执、TPS 效果仍待入世界复测。机器记录：源工程 .workspace/deploy-async-snapshot-20261101.json。

## 2026-11-01 1.3.2 配置复用与后台实例目录部署

源码配置提交 452353bc、索引/API v3/调用脚本提交 f0e4aa72、生成来源提交 5e3b0158；Web 83bea26。来源快照 8eac8b27bd6984ac1f08265799547eff7e05d7d56d40f09d47fd79b82f8c2be3。自动发言资格查询复用既有配置；显示绑定目录的扫描、属性读取与解析移到后台，实际控制准入仍为同步当前查询。冷目录保留旧帧，后台失败保留最后完整结果，监视 2 tick / 全量及目录采样 40 tick 不变。

| 文件 | SHA-256 |
| --- | --- |
| creaturechat-forge-1.3.2-dev+1.20.1.jar | 3f8cc1880d1c0db34c2e4e737796959acec8f0f268295b2ce43b96402c997286 |
| cchat_action_host.js | c7035af47a5861c115642108021edd56de61f71775ff766bb8804b7246917e4e |
| cchat_action_tests.js | 3c0db94bff3786ed9ac3d4e455972957eff7e4a230bef2356af9804aa8d1a37d |
| index.html | 2abc9963e3af0360d0c0302d9e57720e20c01bd369e4919bc11d6c33e6de7a99 |

Java 33 项、Node 134 项、安装版 Rhino 53 生产脚本编译及生命周期/Scene/Story bridge、Forge build、官方来源检查、单 HTML 构建及浏览器验证通过；独立顾问复核无阻断项。实际重启窗口 60.13 秒超时后按约定正常关闭 PID 16844，确认退出再替换；退出前未加载整合世界，无本次世界保存事件。旧 JAR 仅放 mods/backup，Web 无备份；用户草稿和其余 89 份 JS、1 份说明文件哈希不变。原 PCL 入口以目标整合包为工作目录重启至 PID 58700；14:44:18 公共初始化完成，14:44:26 客户端初始化完成，在线 5200 HTML 哈希一致。服务端脚本和后台目录回执、TPS 效果仍待进入世界验证；未主动加载世界或调用模型。机器记录：源工程 .workspace/deploy-read-path-20261101.json。

## 2026-11-04 弹幕特训面板桥接版本误判修复

- 仅更新 server_scripts/creaturechat_reimu_training.js；KubeJS Java-backed global 的数值标记先转 Number 再比较，修复事件桥已安装但全部关卡被误判为 TRAINING_EVENT_BRIDGE_RESTART_REQUIRED。原互动下拉选择直接启动训练，未以管理员命令替代。
- 源提交 c82c0bd34a07d9657ec5b3108346b0874a97b0a4；SHA-256 6087f83a8092971e2e1a2bd8faf0be7c99ef7a6b8148919d339b27761fde323c；部署后源/目标逐字节哈希一致。Node 153/153、安装版 Rhino Java Map 真实边界和 60 脚本编译通过；缺桥/错误版本仍拒绝。
- 日志确认本次游戏于 12:04:02 已加载 startup 事件桥；本补修不改 startup、JAR、模板/NBT 或规则 JSON。本轮未执行 /reload、未代启动训练，待用户 /reload 后重新打开灵梦面板验收。

## 2026-11-04 弹幕特训游戏时间接口补修

- 用户 12:25:30 重载无 KubeJS 错误，但 12:25:33 选关报 Cannot find function getGameTime in object ServerLevel。改为整合包映射后的 getTime，仍使用主世界持久游戏 tick，不用墙钟或重启归零的服务端计数代替。
- 提交 bbae416959072977b1a3787ca6d1ed344dd55842，仅替换 server_scripts/creaturechat_reimu_training.js；SHA-256 090201ee656575fbde60b9768e9977464ce186d2749b145ed14670f187ad01b0，源/目标回读一致。修正 Node 宿主替身后先复现 8 项失败，修复后 153/153；安装版 Rhino 对生产时钟的 getTime-only Java 宿主检查、桥接与集合检查、60 脚本编译通过。
- 未更换 JAR、startup 或用户数据，未代执行 /reload 或启动关卡；待用户再次重载后通过原面板验收。

## 2026-11-04 训练规范化撤回、原版恢复

- 用户实机验收失败（原自动开局/条件计分丢失、分叉教官未出现），按要求撤回本轮训练规范化。恢复 Git 原始 blob 的 CRLF 字节，SHA-256 1ab5f841de89e31c582a44ccc373ec19e5eaf701e96e3d2d62113efda9a942cb，与规范化前记录完全相同。
- 新增 cchat_stage_sessions.js、cchat_training_session.js 移出 server_scripts；cchat_training_events.js 移出 startup_scripts，放入对应 disabled 目录的 .disabled 文件。规则 JSON、成绩、journal 和用户存档保留。
- 根撤回提交 f671ee6ea70da5f62325a8888038f2bc2082c396，Web 撤回提交 782f5adc42d62247f9e9359fc6a4b5bcf71c847a，已移除自动替换训练的部署项。原版及其余脚本安装版 Rhino 编译 57 文件通过，Node 语法 104/104，部署防回归 2/2。未改 JAR、dstage 源码或关卡资源。
- 本轮未执行 /reload 或代启动关卡；/reload 加载旧 server script。已在内存注册的 startup 监听要完整重启才卸载，其隔离计数字段不参与旧版计分。

## 2026-11-04 就餐座位排序与三维距离修复

- 源提交 2d920c25；仅部署下列三个 server scripts。排序为 chair → canvas rug → tatami → stair，同类比较三维距离；有效旧楼梯地点允许升级，入座保持已选目标并拒绝隔空挂载。
- Node 座位/休息/语法 120、既有座位 13、就餐引擎 19 项通过；安装版 Rhino 座位、57 脚本编译和就餐互操作通过。未更换 JAR、startup、训练或用户数据。
- 源/部署 SHA-256 回读一致：
  - creaturechat_tea_action.js: 1cf36c7f9c006c3834d3f7498246aae71559ec29f9890db72627323321f612b0
  - creaturechat_structure_location.js: 4190ab35779f67ddf65c0c3dd4b1cb5e7b78fe9f671a11b5a2ca39a72e32bf97
  - cchat_reimu_feed_engine.js: c5aad35cccc3b133a14490cc0d0bc842faeb573511dec19cbbbff7371fbcde14
- 未代执行 /reload，未收到本次实机就餐回执。请 /reload 后验收；本次 server scripts 无需重启。


## 2026-11-04 1.4.0-dev 原生行为控制部署

- 根提交 2159b68b，Web 96e44c1；定向部署17文件。旧JAR仅移到mods/backup，Web无备份。保留训练撤回、座位修复和用户草稿，140份其他JS哈希不变。
- 进程40628已自行退出后替换；原PCL入口重启为38340。debug.log确认1.4.0-dev+1.20.1，Forge和客户端初始化完成；未代进入世界，服务端新脚本加载和剧情/控制/交还仍待实机验收。
- 5200服务正常重启，新HTML在线哈希匹配；源Java1749、相关Node/Rhino/浏览器及两平台构建已通过。具体验证步骤见源工程docs/review/2026-11-04-v140-deployment.md。

| 文件 | SHA-256 |
| --- | --- |
| mods/creaturechat-forge-1.4.0-dev+1.20.1.jar | c1bcaf433a7c081b69f3a1134efbf665fab5a2784dfb51c9f615fe0cce49c4d4 |
| kubejs/server_scripts/cchat_environment_sources.js | 0f00fdd17993ddece86f962637336b9c3390b2e3391c06b8776067af2b309403 |
| kubejs/server_scripts/cchat_fsm_contract.js | 435d50c5817b78accadc3c9513d7404e09cb090816da84e1e63f4eaa0c133110 |
| kubejs/server_scripts/cchat_action_registry.js | fff945fe4949d27cd03f9628fe9046c19948ee07161ac71e92beca974050705e |
| kubejs/server_scripts/cchat_native_capabilities.js | 02e70174ed26208d47b5745ca50eecd1b73616999789edffbcdc35abf7741702 |
| kubejs/server_scripts/cchat_action_runtime.js | 1897f72245b806b7778ac7890eaa12148a3ac52010549210ed1837e51eb3cfe2 |
| kubejs/server_scripts/cchat_action_host.js | 613b1972920f76a72c2109cf906f1a426228c601f651faa2af2322d6beca1319 |
| kubejs/server_scripts/cchat_action_tests.js | ef7f36270a2a257c33e6369741b80e0a1f397d55e60fa91086bae47116b09e8f |
| kubejs/server_scripts/cchat_scene_contract.js | b6a848ae93b8c155f40ce642c8522fc893f5ec44783bcf17a1276f8e7a1f2bc4 |
| kubejs/server_scripts/cchat_scene_host.js | c549a88e3788a932a3a2b5b5ca8bd201539f897a028e7cda729ac03d965d86b3 |
| kubejs/server_scripts/seasons/cchat_seasons_bridge.js | aab1f2ce6ee0bd762d09176d939c0e5a58d981dbd20dadb3064a0d7932eeb8fa |
| kubejs/server_scripts/cchat_reimu_feed_engine.js | eabc06537ff90b2346e5f165928c689014033f9b6f79dfb20774c41fecb47c72 |
| kubejs/server_scripts/cchat_reimu_adventure_engine.js | e1ab5bc1785ee305b898b62b4b2679eb35f7c056731b0a0965215ffe60b83ef9 |
| kubejs/server_scripts/cchat_reimu_engine.js | 8586f866bdc365199126a61f50204409e510b03e14c527b0d8068311a3b3ef35 |
| kubejs/server_scripts/creaturechat_reimu_shrine_barrier.js | 9c3881b85f8301e1e083e17116e354728b65e328373f7214aececb138bd5d5ae |
| kubejs/cchat_web_studio/studio_server.py | 74f8da3c45ad7441c4ae5193ad5aadd4aaf73d5ceb6dcd234a7eac6d0978c7f5 |
| kubejs/cchat_web_studio/dist/index.html | 52fb984760283ad68eb1f9b4346bbddf316aef8ff2c5457d8e69d52977265050 |


## 2026-11-09 HCDRS 滑翔与桶滚客户端姿态桥

- 2026-11-15：`client_scripts/hcdrs_flight_follow.js` 改用 OpenYSM 公开的 `PresentationRenderContext.isGui()`；物品栏、模型预览和纸娃娃绘制期间只将四个飞行根姿态参数归零，不读取实时 DABR roll。世界、第一人称采样公式不变，作者飞行动画与其他表情参数保留。需要配套本次 OpenYSM HCD 0.6.1 修订 JAR 并重启客户端；没有该 API 时桥接明确禁用，不热重载旧进程。备份在 `backups/oysm-inventory-preview-20261115/`。离线输入/作用域回归与实机验收边界见 OpenYSM 的 `docs/inventory-barrel-roll-preview-investigation-2026-11-15.md`。
- 同日启动崩溃补修：旧 OpenYSM wrapper 在 Forge 的 mouse 外层寻找实际位于 `renderEntityInInventoryFollowsAngle` 的绘制调用，导致注入 0/1；已在 OpenYSM 基准仓库按 Forge/Fabric 源集分别选择正确入口，版本保持 HCD 0.6.1。本次不改桥接脚本；作用域 19 项、两平台各 32 项 handler/真实类检查及两平台最终包各 6 项选择器检查通过，旧包在实例 Forge 47.4.16 上先复现失败。旧 JAR 移入 `mods/backup`，完整 Mixin 应用及物品栏画面仍待重启实机验收。

- 新增 `client_scripts/hcdrs_flight_follow.js` 与 `config/hcdrs_flight_follow.json`，只为 HCDRS 敌机外 8 份指定角色传入自身 DABR 视角/roll 参数；使用 OpenYSM 公共客户端 presentation API，不占用动画槽、不改 JAR 或 startup。
- 每模型新增三层无几何 Yaw/Pitch/Roll 父骨；仅 DABR 滑翔时抑制重复整体旋转及头部补偿。「博丽灵梦」的自转位移在此状态保持基位。原贴图、几何、局部/对话动作和非激活动画通路保留；敌机文件未改。
- 8 模型各 2 文件修改，1006 组旋转矩阵、8048 组 pivot、安装版 Rhino/OpenYSM/DABR 的 269 项离线检查通过，含 57 条 Molang 门控。实机未验收，未代启动或重载游戏。加载、备份、资源 ID 与取舍详见 `docs/hcdrs-flight-follow.md`。


### 2026-11-15 大肥鱼 V1.1 对话表现

- 新模型引用 `HCDRS/大肥鱼V1.1/main`；6 个重定向手势、30 个有限预设（24 表情 + 6 显式手势），自动说话配置启用其中 5 组讲话。原客户端 speech/flight 桥不改。
- `integrations/creaturechat_ysm_presentation.js` 通过新增 `kubejs/config/cchat_ysm_dialogue.json` 显式启用此模型普通对白：公开 API 读取 registry 完整 ID/语义；仅有限纯参数表情进入 persona 和扩展动作。原空 hint 实际不能隐藏 action，现 availability 在 offer/执行时核对实体当前模型；其他模型默认关闭普通对白注入，JEV/global 原目录和显式入口保留。
- 删除旧强制每轮 ACT 文本及站起/标签清理分支；表情不干涉物理状态。6 手势不交给普通对白模型直接触发，沿用自动 masked overlay 的活动门控；参数表情不占 body。
- 实装 Rhino+CChat offer/解析/执行+OYSM registry/state 132 检查通过，模型加载/往返 559 检查、完整 Head 链 25920 检查及配置/文件边界10117检查通过；测试实体/世界为fixture，未做真实LLM/游戏画面验收。
- 新目录、脚本、preset JSON 首次加载建议完整重启；缓存/路由限制、叠加/恢复语义、备份与完整30项ID见 [适配说明](../hcdrs-dfy-v11-adaptation.md)。


## 2026-11-15 YH 环形追逐组件补装与统一 Story 指令修复

- 补装 `server_scripts/cchat/integrations/cchat_yh_ring_chase_definition.js` 和 `cchat_yh_ring_chase.js`，分别提供生成能力定义与同 owner 续接执行器；复用 YHFlight v1，不安装旧自由脚本控制器。
- 更新 `cchat/actions/cchat_action_registry.js`（共享航点解析）、`cchat_action_runtime.js`（operation_result 快照）和 `cchat/story/cchat_story_bridge.js`（KubeJS Component 指令反馈）。五份文件 SHA-256 已与源码逐一回读一致，详见源工程 `docs/plans/yh-ring-chase-editor-delivery-20261115.md`。
- Web 服务 `story_publication.py` 修正生成入口为 `/cchat_script story play`；未新增顶层命令。
- 验证：16 项环形追逐、6 项 Story bridge、7 项发布/HTTP 测试通过；五份脚本通过整合包安装版 Rhino 语法编译。
- 用户已正常 `/reload`：12:38:52 日志为 101/101 服务端脚本、零脚本错误/警告，注册 `/cchat_script story`；实时 catalog 为 `yh_ring_chase` v1、implemented:true。
- 已选择性发布并请求加载 `animal_realm_ring_chase` 与 `animal_realm_ring_chase_story`，均为 generation 1，收到真实 ok:true / status:loaded / execution_supported:true 回执。Scene source_hash：`sha256:6c3fb110dc796f5407c603e543052015aa3fa77e58c9ec87fe3712e8b95d2453`；Story：`sha256:1c270fecdc4a0eb22bedc5c616bda28b74e3d8393a57b2344891dcbc0d36f150`。
- 实际 5200 编辑器确认八点、维度/玩家表单、已安装状态和两个 loaded 回执；只读验证没有 API 写入或页面错误。通过“运行绑定”选择一个现有 YH Boss 和玩家后可运行；未代生成/传送 Boss、未开战或请求 start，飞行实测仍待用户验收。
- Web 配套服务已通过官方重启接口生效；工作区/项目/草稿 revision 不变。原型 animal_realm_chase 指令不安装第二套控制器；播放配置统一生成 /cchat_script story play。


## 2026-11-15 YH 漂浮效果与妖精翅膀

- `startup_scripts/fairy_wings.js`：KJS 注册 `kubejs:fairy_wings`，背部 Curios 原生半血属性，装备事件调用可重载的效果刷新入口。
- `server_scripts/curios/fairy_wings.js`：按服务端 tick 每 20 tick 遍历在线玩家，检查真实 back 槽并刷新 40 tick 漂浮 I；脱下后自然到期，不清理其他来源的同名效果。需要含 `youkaishomecoming:floating` 的 YH。
- `client_scripts/fairy_wings.js`：中英翻译 tooltip；图标、背部槽 / 玩家槽分配与物品标签随包提供。物理与联机悬空资格在 YH 模组层，不在脚本推位移。
- 原图标来源为 GensokyoLegacy `e46c262a1d013dedcedc775d8c935f46358ef812`；`assets/kubejs/licenses/gensokyolegacy-lgpl-2.1.txt` 与 `gensokyolegacy-notice.txt` 保存许可证及来源。修正初次大写文件名导致的 KJS 启动错误，资源路径已纳入校验。
- `tests/fairy-wings/run.ps1`：Node 与整合包安装版 Rhino 各 9 个行为场景通过，另验 Java 服务端计时 getter / 在线玩家列表、玩家 level 属性、Curios Map / Optional 与跨脚本 global 回调；物理与渲染不由这些夹具模拟。
- 21:00:53 佩戴崩溃修复：`server_scripts/curios/fairy_wings.js` 的 `player.level()` 改为 KubeJS 的 `player.level` 属性，保留世界侧检查。旧测试错误地把 level 模拟为函数，未覆盖真实属性形状；修正夹具后 Node 与安装版 Rhino 均先复现同一 TypeError，再验证修复后各 8 场景通过，新增客户端 Curios 回调/空玩家不扫描不授予效果检查。每 20 tick 刷新、40 tick 漂浮及背部半血规则不变；仅服务端脚本修复，重进存档或正常 `/reload` 后生效，未代重载/重启。
- 22:52:44 自动授予修复：用户确认半血有效、命令授予的漂浮有效；用户 `/reload` 后的单次诊断实测 `tickCount=undefined, refresh=addEffect=true`，确认旧 `event.player.tickCount % 20` 条件永不成立，非 Curios 槽识别或漂浮物理故障。正式脚本改用 `ServerEvents.tick` 的 `event.server.tickCount`，每秒统一检查在线玩家，保留装备事件即时刷新；临时诊断已删除。夹具不再虚构玩家 tickCount，并在内存恢复旧实现后复现授予失败；修复后 Node / 安装版 Rhino 各 9 场景及 Java 多玩家遍历检查通过。22:56:00 用户再次 `/reload`，正式脚本加载成功，KJS 共 104/104 个服务端脚本、0 errors / 0 warnings；持续佩戴确认待用户回执。仅改服务端脚本，未代执行游戏命令或修改存档。
- 仅背部饰品，暂无胸甲双槽、3D 翅膀模型或合成配方。新物品与新模组效果需要完整重启；本轮不自动启用漂浮、不修改玩家数据或重启游戏。
- YH 实现 / 公共 API / 认证规则见基准源码仓库 `docs-dev/danmaku-protection-and-floating-0.38.0.md`。新保护窗口内避弹可维持认证，其余普通无敌不自动豁免；OP 节点准入保持默认 4 级。
- 用户要求部署后，2026-11-15 13:13（UTC+8）已安装 `mods/youkaishomecoming-2.7.0+HCDRS_0.38.0.jar`，SHA-256：`13802c1d187e79b5f28219c48888d957f6aad5ad3c2d27729e55f4a9b30586af`。该完整构建包含源码工作区已有改动，未制作增量混合包。
- 原 `0.37.3` 仅移入 `mods/backup/youkaishomecoming-2.7.0+HCDRS_0.37.3-before-0.38.0-20261115-131304.jar`，SHA-256：`b26b2379923bfb600aefa8e5e78b4172e3dfc71b96dbc3d892084f856461318e`。新旧哈希回读一致，mods 根目录仅一份 YH；未重启游戏、未提交代码。首次生效需完整重启；协议 3 要求联机两端同更，DABR 手势闪避不在本次部署内容中。

## 2026-11-15 DABR 手势闪避首版

- 新增 `client_scripts/yh_dabr_dodge.js`：复用 DABR 最终局部旋转事件并换算真实角度，500 ms 内单向 270°；反向取消、起始机体侧向、明确停手再武装，重载撤销原生 Java listener 后重绑。中键调镜头时不识别，不绑定经典模式。
- 新增 `server_scripts/battle/yh_dabr_dodge.js` 与 `config/yh_dabr_dodge.json`：服务端配置同步、四向共享 20 tick 冷却、4 tick YH 弹幕保护、左右单次普通 0.75 / 激活 Booster 7.5 侧向速度冲量、上下无额外位移。每次成功原生 exhaustion 4，生存食物值须大于 6；创造免消耗。原生转向和 Booster 后续物理保持职责。
- `/yhdodge status`、`debug on|off`；权限等级 2 的 `/yhdodge reload` 重新读取并同步配置。新保护通过 YH 公开 API 接入认证，保护内不失败也不擦弹；不修改认证状态或 STG 资源，不宣称服务端证明客户端完整手势。
- `debug on` 新增成功闪避后起点及后续 10 tick 服务端坐标追踪，写入聊天记录和日志：逐次 / 累计 XYZ 位移、冻结起手侧轴的有符号侧移、冲量前后及后续速度、结束净距 / 采样路程，起点记录实际 Booster 状态和冲量。只读有界调度，无常驻实体扫描；debug 关闭不读坐标、不调度。支持关 debug、死亡 / 移除 / 维度 / 下线 / 卸载 / 重载撤销，新成功记录替换旧记录；诊断异常不影响闪避。仅服务端改动，已有两侧脚本时 `/reload` 即可加载。对照及 Booster 三倍试调见下。
- `tests/dabr-dodge/run.ps1`：Node、安装版 Rhino + DABR 实际事件 / SAM 各 53 场景通过。包含先复现后修复的低 FPS 停手误判、AUI 控制台错误和 Rhino try 块内函数声明绑定问题，以及原生 listener 重载去重；新增轨迹范围、投影、生命周期、延时与异常隔离，及 Booster 三种物品、独立参数、缺失回退、上下不位移、防客户端伪报和 debug 实际值。另补大速度客户端完整同步和回执生命周期校验。安装 KJS 的生命周期、NetworkEventJS、命令反馈桥与 scheduleInTicks 签名已核对，调度 / 运动本身仍为测试夹具。
- 13:40:57 起实机请求日志暴露 `FieldAndMethods.getDefaultValue` → `NativeNumber` Java NPE，导致客户端两秒确认超时；修复诊断 `Number(v.x)` 字段转换为 `v.x()/y()/z()`，仅保存冲量前 Vec3 引用，分量转换全部后置到成功回执之后。补真实 Java 同名字段 / 方法向量互操作、方法式 JS 向量、确认与诊断分量失败断言。客户端和超时门槛未改；用户重载后，13:45 / 13:47 六次日志已确认成功回执及完整轨迹。
- 13:45 / 13:47 开关 Booster 对照：10 tick 左右侧移由 1.388 / -0.003 格变为 5.193 / 4.443 格。三倍 2.25 试调后，13:56 六次成功日志中左右侧移峰值约 1.932～6.153 格（另一次上下不追加位移）。只在验证请求时读 Curios 实际 Booster 物品和 `Active`，不依赖 inboost 标记、不改变推进公式。旧 `1.20.1归家之梦/kubejs` 查到防漂移、桶滚试炼和推进器开关，未找到可直接复用的旧侧移闪避；未启用旧控制器。
- 本次按用户要求将 Booster 档改为十倍 `7.5`，范围 0～10；两侧闪避脚本在原版速度包之后，用成功回执补超出逐轴 ±3.9 的服务端全精度速度，只匹配当前请求 / 实体 / 会话，不重复保护或消耗。原版包截断与追踪器本人发送分支已用映射版 1.20.1 `javap` 标准输出核对，无反编译文件残留。
- 同改 `client_scripts/keybind.js` / `server_scripts/battle/keybinds.js`：开 / 关立即清除垂直当前三维视线轴的残余速度（含倾斜闪避竖直分量），保留轴向速度；已有推进 tick 覆盖卸下 / 换型 / NBT / 自动停用，无新增轮询。UUID / 字符串状态重载保留，下线 / 卸载释放；稳定状态不反复清理，三种原推进公式不变。持续推进与切换时大速度也补全精度快照，避免后续再次截断。两处自行同步不主动设置 hurtMarked，保留已有受击标记。`tests/booster/run.ps1` 两种引擎各 65 场景通过，含真实 Java 向量、切换、保留前进分量、稳定阻尼和同步。
- 无模组源码 / JAR 更换；脚本已落盘，未代重载或重启。本次两侧都需依次 `/reload`、`/kubejs reload client_scripts`；后续仅改 JSON 使用 `/yhdodge reload`。十倍强度、切换清理、联机 / 认证仍待实机回执。详见 [使用、参数、边界与回退](../yh-dabr-dodge.md)。


## 2026-11-15 YH 追逐自动开战与远处接入

- 源码提交 `cdbc779b`；Web 回归 `b7979ef`。更新两份 `cchat/integrations/cchat_yh_ring_chase*.js` 与单 HTML；不替换 JAR、不改作者草稿、不安装第二套控制器。
- 点击运行时复用精确原生会话，未开战则调用公开 `setTargetAndInitSession` 一次并核对对手 UUID；仍服从原生参战限制，不使用永久强制弹幕开关，不抢其他玩家目标。停止释放飞行，原生战斗继续按原生生命周期结束。
- 远处先飞入最近入口，再依序循环；接入段不计圈。保留符卡让步、原生碰撞与区块等待；显式航线不会自动绕障或传送。
- 验证：48/48 Node（含 22 项组件）通过、安装版 Rhino 类型互操作和双脚本语法通过、Vue 表单和单 HTML/内联 Worker 浏览器验证通过。首次冷启动表单加载超时，重试通过。
- `kubejs/server_scripts/cchat/integrations/cchat_yh_ring_chase.js` SHA-256：`348ec93965898f5ea74b0fc80e7e1dd506df114f27bd5e8fec7cbcc7f13dac3c`。
- `kubejs/server_scripts/cchat/integrations/cchat_yh_ring_chase_definition.js` SHA-256：`71825967771357c5869bacfdfbf840f0bf45fa712527ab747523b508946bb970`。
- `kubejs/cchat_web_studio/dist/index.html` SHA-256：`c08a9da59b304af86495a6253aff47f7d818e8f917824afb58c2554e72f346ea`。
- 部署文件已回读一致，实际 HTTP HTML 哈希一致；正常 `/reload` 和真实飞行验收仍待回执。本次未代启动战斗、未发布或覆盖用户 v4 Scene/Story。


## 2026-11-15 自定义动作运行器 Rhino 闭包修复

- 实机追逐已加载新版组件，但在写入运行回执时触发 `requireExecution is not a function, it is undefined.`；已在安装版 Rhino 经生产 runner 精确复现。
- 仅替换 `server_scripts/cchat/actions/cchat_action_runtime.js`：两个块内保护函数改为显式函数表达式，保留执行结束和 body 所有权检查。不改 JAR、HTML、动作定义或用户 v4 草稿。
- 源码 `bc47fa3d`；SHA-256：`9dee8c42340e620dfdd77e2939067ec58280b9ed2b02b7cd4aea991aa88d5afe`，已与源码回读一致。
- 80/80 Node 及五项安装版 Rhino 检查通过，包含真实 runner 的追逐启动/回执/清理、双 actor 交错、跨 tick 和取消后旧 context 拒绝；其中 Story task bridge 51 项断言。BDFL 审查通过。
- 正常 `/reload` 与再次运行回执待确认；未代启动战斗。旧测试直接调用 executor 漏掉 runner 边界，本次已更正。

- 后续加载确认：13:43:36 与 13:45:37 均已载入修复后的运行器，后者 102/102 脚本且零加载错误/警告。尚无新追逐 FSM run；最后快照的绑定魔理沙 body_loaded:false，现有 Story 加载缓存又被重载清空。恢复加载请求因快照过期被正常拒绝，未绕过、未启动实际战斗。需游戏继续运行并让绑定实体加载后再验收；本补丁不需要继续重载。


## 2026-11-15 Story 重载授权清理修复

- 13:54:43 Story 第 5 版成功启动；13:55:56 重载时出现 `STORY_AUTHORIZATION_REQUIRED`，已通过安装版 Rhino 复现。
- 源码 `e96c55b6`：内部 dispose 直接取消本运行器拥有的执行，公开 cancel 保留授权及 owner 检查，子 Scene 仍按原有清理身份处理。
- 仅替换 `server_scripts/cchat/story/cchat_story_runtime.js`，SHA-256 `aa805167e4b50c675583ddc817d52939880e75567c82440142bed59a69c62804`；与源码逐字节一致。两项根 Node、30/30 Web 及安装版 Rhino Story 53 项和追逐检查通过。
- 此条仅证明磁盘部署，尚未正常重载；YH 航线方向修复属于另一份 Java 制品，不能以脚本重载冒充生效。未改作者草稿或 HTML，未代启动战斗。

- 后续：YH 航线方向源码 `4afd199d3` 的 0.38.0 局部测试候选已于 14:13:52 安装，哈希 `f98d78743827b12ccc572a91185c36ffbc75832d9f5612d18a609dbcd6c0c7a9`。用户在真实选择窗选择立即重启，正常保存完成和旧进程退出后才替换；14:13:54 启动新目标进程。Story 脚本与 JAR 均已落盘，进入原存档后的服务端加载及实际航点推进仍待回执；无需为 Java 补丁再次重载。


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


### 2026-11-15 大肥鱼 V1.1 可见说话嘴型修订

- 新版模型 ZIP 内 6 个对话片段，以原 Mouth1/Mouth4 做“闭合—小张口—较大张口”离散切换；移除旧 DialogMouth 微缩放。有效非默认嘴型/死机表情优先，不写作者变量，片段首尾恢复底层表情。
- 仅更新 `config/cchat_speech_gestures.json` 内该模型 5 个骨遮罩。生产 JS、普通对白配置、预设、飞行、主模型几何/动画和其他角色资源不变。
- 安装版 OpenYSM 加载/二进制往返/Molang/pre-post/scale 合成，以及安装版 Rhino 讲话桥与新遮罩检查通过；正面/斜侧面实际嘴部几何 UV 诊断已检查。世界、controller 及语音为 fixture，未实机验收；不是音素或振幅同步。
- 已运行客户端需 `/kubejs reload client_scripts` 与 `/ysm model reload`，或正常重启；本轮未代执行。范围、恢复/过渡限制与回退记录见 [适配说明](../hcdrs-dfy-v11-adaptation.md)。


## 2026-11-18 灵梦女武神 / 魔理沙速度型飞行装备

- 新增 `startup_scripts/valkyrie.js` 注册 `reimu_valkyrie` / `marisa_speed_gear`；新增 `client_scripts/valkyrie_model_state.js` 仅提供两角色对应物品的滑翔/推进视觉信号，新增 `client_scripts/valkyrie_items.js` 提供槽位和模型适配说明。
- `client_scripts/windcut_photon_trails.js` 复用现有原生 Photon 事件桥与材质路径，添加两套独立 profile：灵梦双盾红色尾迹，魔理沙主喷口/侧翼紫色尾迹。profiles 来自 `config/valkyrie_trails.json`，原风切保留。
- 修改 `client_scripts/keybind.js`、`server_scripts/battle/keybinds.js`、`server_scripts/battle/yh_dabr_dodge.js` 的装备资格表；自带滑翔 tag 和 Curios tag 增加两物品。数值复用现有独立灵力系统，不访问饥饿/饱和度。
- 原生角色资源使用独立装备骨骼和并行 pose/visibility controllers。v02 两人装甲改为侧置、外饰面朝外，并以 4 秒原生轨道错相浮动；v03 移除灵梦盾与角色之间 8 个内侧扶手方块。魔理沙扫帚继承原 `Broom`，浮游装甲独立继承 `DownBody`，保留骑坐飞行/滑翔动作。旧几何 gate 仅包住 `AllBroom`；地面扫帚 scale 增加装备显隐分支，未穿戴时保留原选项语义。无新鞋、无 JAR 修改。
- `config/valkyrie_trails.json` 重新从两套 v02 原生导出 locator 生成：魔理沙的扫帚喷口与浮游装甲使用各自运动链；JS 渲染和光影材质路径沿用已有实现。
- 已写入两个实际角色包；物品首次注册需完整重启。原生模型二进制往返、Rhino22项、Photon59项、SRG坐标和两物品玩法集成通过；游戏/GL 未实测。详见 [装备说明](../valkyrie-flight-gear.md)。
## 2026-11-28 阶段一座位租约与 Run 内坐姿连续性

- 窄同步六份脚本到整合包 `kubejs/server_scripts/cchat/`。Tea 现在记录 actor UUID、座位 UUID、seat token 和 run owner，只有精确租约且载具带匹配 `cchat_seat` / `cchat_seat_owner` 才允许销毁。未知外部载具只返回 `external_vehicle`，不执行 `discard()`。
- Action Runtime 在同一 Run 的相邻姿态、`speak`、`wait` 和 `wait_condition` 阶段移交座位租约。标签和 YSM preset request 仍按 Stage 边界释放。移动、导航、显式站立、Run 结束、取消、抢占和脚本重载继续走严格的座位释放确认，失败保留旧 owner 并报告 `CLEANUP_FAILED` / `PREEMPT_CLEANUP_UNCONFIRMED`。
- Tea 入座导航现在保存并按 navigation ID 处理到达、失败和取消，避免只按 NPC UUID 清理迟到回调。Daily / Feed / YSM 的旧直接拆乘与按类型销毁回退已收口到座位桥，并保留各自等待标签的来源归属。
- 自动化验证：阶段一新增 `tests/seat_presentation_handoff.test.cjs`，共 8 项阶段一断言。定向 Node/Rhino 与既有运行时集合通过。整合包安装版 Feed Rhino 互操作检查通过，Daily Stroll Rhino 检查通过。测试使用 host doubles，尚无游戏内 `/reload` 与真实世界座位回执。

| 整合包文件 | SHA256 |
| --- | --- |
| `kubejs/server_scripts/cchat/actions/cchat_action_host.js` | `4c07fe0c332797e8be7b4033de549f59278ac861f75f9ec4abba074525e91c86` |
| `kubejs/server_scripts/cchat/actions/cchat_action_runtime.js` | `f3ef2d94e7460d139bb02fae55f3dbaea208f75aeb9eb757965268e4ee5317e6` |
| `kubejs/server_scripts/cchat/actions/creaturechat_tea_action.js` | `c7cfc9ba7cfd9bc36065a8cd26c4f94fb5ab45f1df48626d7472ea8a9db78e02` |
| `kubejs/server_scripts/cchat/roles/reimu/cchat_reimu_daily_engine.js` | `058dfb0cf0f97deb7bd91d9eeb209f42c4bb3ba98e2b976ec405e50353d53955` |
| `kubejs/server_scripts/cchat/roles/reimu/cchat_reimu_feed_engine.js` | `5136394ed91ec52af73f94c2d5751c15775f51ca259257107ebad5725cbd9ac7` |
| `kubejs/server_scripts/cchat/integrations/creaturechat_ysm_presentation.js` | `eacc26021a19e91bb087e005a24f6dbe55e6b2262f639a29f9e49dfeef4f9d77` |

## 2026-11-28 阶段二主手物品租约与事务化

- `creaturechat_backpack_action.js` 现在统一提供 `global.cchatBackpack.beginHandTransaction`、`commitHandTransaction`、`rollbackHandTransaction` 和 `getHandTransaction`。事务记录包含 `tx_id`、owner、actor UUID、精确主手指纹、借出记录、原主手暂存记录与一次性归池标记，并持久化到实体 `persistentData.cchat_hand_transaction`。主手指纹包含物品 ID、数量和 SNBT 摘要。
- JEV `HOLD_ITEM` / `STOW_ITEM` 与面板收纳入口都先处理异主手事务。回滚只在当前主手仍匹配租约或主手为空时恢复旧主手；检测到后续外部物品时保留新物品并只归还旧租约账面，避免陈旧快照覆盖或重复入池。
- `cchat_reimu_feed_engine.js` 移除 `originalHeldItem`、`restoreMealItem` 和直接礼物池扣减路径。取餐、等待、消费、受击中断、停止、Director 抢占和脚本重载统一通过主手事务 API，保留 200 tick 品尝等待、灵力/饱食度结算与离线投喂增量记录。
- `tests/run_cchat_checks.ps1` 的 Singleton Transit 解析优先使用 `server_scripts/cchat/behavior/cchat_singleton_transit.js`，并回退旧扁平路径；`cchat_presence_cycles.js` 同样按实际分层路径解析。FSM 检查器保留源仓库扁平文件的回退兼容。
- 自动化验证：`backpack_handheld_management.test.cjs` 12/12、`hand_item_transaction.test.cjs` 5/5、JEV/脚本控制/座位/Feed 相关 Node 回归通过；安装版 Feed Rhino 互操作通过；总 CChat 检查器 Rhino 编译 67 文件、失败组 0，Singleton Transit 检查通过。新增事务测试覆盖正常恢复、取消归池、外部替换、`/reload` 持久化恢复和主手被抽空后的 `HAND_ITEM_CHANGED`。
- 已同步并回读源/整合包 SHA-256 一致：

| 整合包文件 | SHA256 |
| --- | --- |
| `kubejs/server_scripts/cchat/actions/creaturechat_backpack_action.js` | `6971B6FC11A687E5655E7E4AB6063A6CAF9B806C622087986F26A9AA7FBA496F` |
| `kubejs/server_scripts/cchat/roles/reimu/cchat_reimu_feed_engine.js` | `8E9BAD0CDD24FCFAEE94D87C5093C394765EB409240FF2F019F42458790F09FA` |
| `kubejs/server_scripts/cchat/dialogue/creaturechat_jev_intent_engine.js` | `F0738EFD5BE653C0DD6BC47CA1D9DA6B5329E171C5D420E6EB24B0928452D446` |

- 本阶段只做磁盘部署和离线验证，未代执行 `/reload`、未启动游戏世界，也未取得实时主手事务回执。未更换 JAR，未改动存档、Web 成品或用户物品数据。

## 2026-11-28 阶段三只读状态观察器、前置条件协调与 Tea 寻路收口

- 新增 `cchat_action_00_precondition_reconciler.js`，由 `CchatCapabilityContract.preconditions` 声明动作要求，并只在事实与目标动作冲突时执行最小过渡。座位、waiting 锁和主手事务均通过已有 owner/句柄 API 回执确认，外部载具返回 `EXTERNAL_VEHICLE_OCCUPIED`，失败保留错误状态并阻断后续动作。
- `cchat_action_host.js` 扩展 `observeActorFacts(uuid)` 和 `reconcilePreconditions(...)`。快照汇总精确座位租约、外部载具、主手事务、导航句柄、ExternalGoals、waiting owner、Director owner、Feed 事务与 NativeCapability 事实，并通过 `runtime.actorState.actor_facts` 暴露只读结果。
- `cchat_action_runtime.js` 在所有 Stage 动作共同启动点执行前置条件门禁，回执写入 Stage snapshot；`creaturechat_jev_intent_engine.js` 的全局动作转移复用同一协调器，SIT/Stand 走 `cchatSeatBridge`，不再依赖旧 `reimuTea` 或任意直接拆乘兜底。
- `creaturechat_tea_action.js` 保留 navigation ID 精确匹配，持久化 `cchat_seating_navigation_id`，导出 `cancelNavigation`、`releaseWaiting`、`requestSit` 桥接 API，并为入座寻路记录 deadline。未知/外部载具不由协调器拆卸。
- 自动化验证：阶段三定向协调器 4/4、阶段一座位/Tea/JEV 回归、主手事务与 Feed 回归通过；Node 定向集合 81/81；安装版总检查器 81 个脚本编译通过、failure groups 0；Feed Rhino 互操作通过；FSM 定向生命周期、导航、伴飞、Tea 检查通过。测试仍为 host doubles / installed Rhino，未执行实机 `/reload` 或真实世界动作回执。
- 已同步并回读源/整合包 SHA-256 一致：

| 整合包文件 | SHA256 |
| --- | --- |
| `kubejs/server_scripts/cchat/actions/cchat_action_00_precondition_reconciler.js` | `730589E4EA6FC7657CFF2F8BBDE7AA3AE8EC4679F9A0B874FF8F79E140AC4323` |
| `kubejs/server_scripts/cchat/actions/cchat_action_host.js` | `97232FDA1D0A6475C73F6B3F18D550EA463EBE819249D99E400C2BE91E6AE889` |
| `kubejs/server_scripts/cchat/actions/cchat_action_runtime.js` | `7CF2E34C9CC159B546C3C331E638085624342CD82A8F85DD715B0DDAE9C22407` |
| `kubejs/server_scripts/cchat/actions/cchat_action_registry.js` | `D2F0E9C9EF2F67E73104E0813470031003671BA0091EBA2828B30AB52E78DA28` |
| `kubejs/server_scripts/cchat/actions/creaturechat_tea_action.js` | `6DACAC3F5F371D68426AF45763487D1A2D0DBB3E69AD742A1F9DD1D4F1A1CAF3` |
| `kubejs/server_scripts/cchat/dialogue/creaturechat_jev_intent_engine.js` | `6478408F857DE0D76C0130A1736712AB68F299F60E1C87646DD62531775F305F` |
| `kubejs/server_scripts/cchat/roles/reimu/cchat_reimu_feed_engine.js` | `420F40DC407231B0310C4E0899F7A3F4F45388F5215C82B13ADDC7237D2ED57A` |

## GOAP 审计修复

- 协调器脚本优先级为 105。Host 在首次需要协调时绑定工厂，缺少工厂时返回明确失败，工厂就绪后可直接重试。
- 背包恢复附魔区分。通用对话动作仅在独立配方显式设置 `global.cchatBackpackChatActionsEnabled = true` 时注册，JEV 与面板沿用背包事务接口。
- YSM 恢复配置白名单、`dialogueAvailable` 与 2000 字符分片上限。JEV 有目标动作的转移只执行一次前置条件协调，通过后才退出旧状态并进入动作。
- 定向 Node 66 项、Rhino 加载顺序与晚绑定、导航和 YSM 互操作均通过。安装版总检查器编译 81 份脚本，失败组为 0。以下五份脚本与源码 SHA-256 一致。实机加载和 `/reload` 待验证。

| 整合包文件 | SHA-256 |
| --- | --- |
| `kubejs/server_scripts/cchat/actions/cchat_action_00_precondition_reconciler.js` | `89E087820A03AF92AD5E1933CFA3F5FD60AF80C97395C922F64D121BFF55E45E` |
| `kubejs/server_scripts/cchat/actions/cchat_action_host.js` | `AE77B97AA4F002C73FB3EDFF5FF235A2F207504648106D29253300E0E82E0AD6` |
| `kubejs/server_scripts/cchat/actions/creaturechat_backpack_action.js` | `94DAF4758C35BA40B76C28E89E6404D367756D27A2756DB860F98484D00359D2` |
| `kubejs/server_scripts/cchat/dialogue/creaturechat_jev_intent_engine.js` | `3E8825D4485864FC40320E7CFD8E6206C0F9D0E244F500CE4F5F852B7812284C` |
| `kubejs/server_scripts/cchat/integrations/creaturechat_ysm_presentation.js` | `B5D9DDC4E0D93C2A7254F45F36A305B29084993292F8DF5D90D9D2938E748E8B` |

## 2026-11-30 最小 GOAP 过渡闭环

- 将前置条件协调器升级为有限状态空间 A* 搜索，仅规划姿态、waiting 锁与主手事务过渡。动作代价固定为 1，Priority 只参与同代价候选路径的确定性排序。
- 规划器只投影观察事实，不另存 Actor 当前状态。先确认完整目标可达，再执行计划；每个原子动作仍调用既有 owner/租约接口，并在下一步前重新观察、核对效果，向 Runtime snapshot 暴露计划与逐步回执。
- 原手持物随事务回滚恢复时，空手目标保持不可达，不自动收纳或覆盖物品。外部载具与清理未确认继续阻断后续动作。
- Node 定向测试覆盖多步计划、不可达目标、逐步确认回执、起身未确认和外部载具拒绝。未执行实机 `/reload`。
- 整合包 Runtime 与 Reconciler 已从源脚本同步，SHA-256 一致。

| 整合包文件 | SHA-256 |
| --- | --- |
| `kubejs/server_scripts/cchat/actions/cchat_action_00_precondition_reconciler.js` | `6237FC7F0560230DC27B8BE86A5797B4A8E10FE14AFDA8FFAE545FC73541A96F` |
| `kubejs/server_scripts/cchat/actions/cchat_action_runtime.js` | `076A92AAEC0770EEDA6399977F533F8DBAB8019981F5783C2FCF3D2AC92B0F5E` |

## 2026-12-04 灵梦神社日常的启用条件

- `location/creaturechat_structure_location.js` 读取每位灵梦的 `cchat_structure_home`。实际发现博丽神社、在神社内手动设家、从已有神社入口恢复归属，都可以启用日常。旧版写入的固定坐标兜底记录按名称、维度、坐标、边界和自动绑定标记精确识别。解除归属后暂停日常家具扫描和夜间归家。
- `roles/reimu/cchat_reimu_daily_contract.js` 统一检查神社归属与驻社模式。`cchat_reimu_engine.js` 和 `cchat_reimu_control.js` 在调度和 Director 准入时检查，解绑后正在执行的神社日常进入原有取消与清理流程。
- `cchat_reimu_daily_engine.js` 对打扫、就寝和手动触发执行同一检查。`cchat_reimu_feed_engine.js` 对自动用餐、低灵力觅食、自炊及被动灵力消耗执行检查。未绑定时面板显示原因，仍可主动右键投喂。
- 回归用例见 `kubejs/tests/reimu_shrine_routine.test.cjs`。

## 2026-12-07 动态衣物战损（阶段 2）

- `cchat/actions/battle_damage.js` 使用 Forge 的 `LivingDamageEvent` 结算实际伤害。`battle_damage_events.js` 转发伤害和实体追踪事件，最近的追踪客户端在 `AFTER_ENTITIES` 回报 PMX 射线命中。6 tick 未收到有效回报时按命中高度、朝向和分段衣料边界结算。玩家 F8 选模与 NPC 绑定均可进入系统。
- 灵梦 `博麗霊夢 ver3.00 · 触摸与战损` 的新版 PMX 共 41 个材质。`battle_damage.json` 按 PMX 顺序登记材质索引，10 组战损衣料共 13 个材质，保留 8 个隐藏形态键和 3 个战损档位。衣料边界、分段与骨骼原点均经复测。`skin_care.json` 同步外褂、袖子、裙摆与鞋的 7 个清洁材质。破洞上限为 20。`kubejs/client_scripts/battle_damage.js` 同步衣料遮罩，并在切换模型或修复时清理遮罩。
- 实体 NBT `rest:battle_damage`（v1）保存各模型的耐久、破洞与战损拥有的形态键。服务端 `global.restBattleDamage` 提供 `getState(entity)`、`findHoles(entity, rest, radius, part?)`、`applyDamage(entity, {part, damage, style?, rest?})`、`mendHole(entity, holeId, amount)`、`mendPart(entity, part, amount)`、`repairAll(entity)`。`mendHole` 的 `amount` 是破洞强度，`mendPart` 的 `amount` 是耐久点。首次恢复隐藏衣物会留下大破洞。客户端 `global.restBattleDamageClient.getState(entity)` 返回上次同步的快照。
- 权限等级 2 可用 `/battle_damage status [<target>]`、`/battle_damage repair [<target>]`、`/battle_damage verify [<target>]`、`/battle_damage hit <part> <amount>`。显式目标也可用 `/battle_damage target <target> status|repair|verify` 或 `/battle_damage target <target> hit <part> <amount>`。
- 省略目标时，优先使用 12 格内准星瞄到的已绑定战损模型的 NPC，其次选范围内最近的其他已绑定 NPC，最后使用执行实体。显式目标接受单实体选择器、玩家名或 UUID。瞄准实体后可在 `/battle_damage target ` 按 Tab 补全 UUID，`<part>` 也支持 Tab 补全。命令反馈以目标显示名开头。
- `verify` 检查已绑定模型、服务端 `BodyMorphTransitionApi` 和战损衣料配置。它用临时完好快照在首个配置部件上模拟轻伤，验证破口写入 NBT、缝合及耐久回升，然后恢复原始状态和 NBT，再向追踪客户端同步。服务端日志使用 `[battle_damage][verify] PASS` 或 `FAIL` 前缀并附结构化详情。`SurfaceCutoutApi` 与 `SurfaceCutoutGuideApi` 的渲染由客户端验证。
- 阶段 2 校验入口为 `kubejs/tests/run_cchat_checks.ps1 -BattleDamageOnly`，覆盖真实 PMX、ES5、安装版 Rhino、客户端／服务端行为模拟与自检命令的恢复路径。
- 2026-12-08，`cchat/actions/battle_damage.js` 将 MmdSkin 的材质隐藏查询和写入接口作为可选能力处理。接口缺少时，`status <UUID>`、材质型衣料耐久结算和破口存档仍可用，材质部件用破口遮罩呈现损伤。

## 2026-12-07 F8 裁缝针线（阶段 3）

- `kubejs/startup_scripts/sewing_kit.js` 注册单件物品 `kubejs:sewing_needle`。铁粒、线和任意羊毛无序合成，Item Drag 从物品资源读取针尖和基点。首次注册需要重启客户端与服务端。
- 服务端 `cchat/actions/touch_tools.js` 校验拖动会话、手持物品、目标和可达性。`cchat/actions/clothes_mending.js` 允许直接修补自己、睡眠中或被催眠的 NPC。清醒的 NPC 按裁缝针的好感和气氛门槛判定。处于中间区间时交给 JEV。命中洞下皮肤或内衬时按 PMX 静止坐标搜索活跃破口。脱落部件累计走针距离后复原，并留下新的大破口。扎针速度阈值为每 tick 1.15 PMX 单位，单步位移上限为 1.85 PMX 单位。扎针提醒间隔为每玩家 16 tick。
- `kubejs/client_scripts/clothes_mending.js` 读取战损快照，经 MmdSkin 0.9.10 的 `SurfaceCutoutGuideApi` 为破口、脱落衣料和无破口的受损衣料绘制蓝色描边与淡色半透明填充，当前目标高亮。蓝色浮动标签随骨骼移动。拾取命中已裁切的衣料时，战损客户端会补做一次穿洞取样以识别下方皮肤或内衬。缺失网格可用骨骼锚点引导走针，服务端校验位置、范围与对应战损。F8 底部通过 `rest:feeding_mend` 显示修补进度和回执。
- PMX 引导按破口位置选取最近的部位骨骼锚点。灵梦两套模型都登记领巾实际加权骨骼，针尖引导随对应领巾段移动；骨骼矩阵不可用时，贴近破口的 PMX 表面命中也会提供缝补坐标、文字与轮廓高亮。
- `bridge_feeding_fact.js`、`bridge_feeding_relationship.js` 处理 `CLOTHES_MENDED` 和 `SEWING_PRICK`。缝合破口、接回脱落部件和补满耐久分别记一次里程碑，关系增益沿用好感与信赖每日上限。扎针只减 4 气氛。心愿运行时以 `battle_damage` 状态提供者动态登记 `rest:npc_mend_clothes`，激活期间第一次缝补里程碑结算 22 积分和对应角色的关系奖励。
- `kubejs/tests/clothes_mending.test.cjs` 覆盖物品资源、实际 PMX 骨骼、F8 请求、睡眠与催眠通行、清醒拒绝回执、战损恢复、CChat 感知与心愿，以及客户端描边和高亮清理。`run_cchat_checks.ps1 -BattleDamageOnly` 用安装版 Rhino 实测 0.9.10 的 `setGuide` 原生数组转 `String[]`。`-SurfaceCareOnly` 也编译缝补脚本。
- 2026-12-09，客户端缝补引导单独隔离 `SurfaceCutoutGuideApi` 的选择、绘制和清理异常；骨骼矩阵不可用时，文字标记投影到实际 PMX 表面命中点，底部保留可操作提示。相关 Node 测试覆盖 API 异常和骨骼矩阵异常时 F8 拖动仍可继续。

## 2026-12-07 灵梦衣物物品与 F8 穿回

- `kubejs/startup_scripts/reimu_clothes_items.js` 注册一个通用衣物物品。`kubejs/config/reimu_clothing_items.json` 将 `rest_garment` NBT 和 `CustomModelData` 映射到十种衣物名称与贴图，头饰仍使用 `youkaishomecoming:reimu_hairband`。MmdSkin 0.9.20 按衣物 NBT 选择 `3d-skin/Equipment/defaults.json` 中对应的 PMX 绑定，供第一人称、第三人称和 F8 拖动物品使用。
- `kubejs/data/rest/mmd_body_profiles/reimu_clothes.json` 按 3.0.0 灵梦配置九件衣物的拆卸和穿回，通用物品穿戴规则校验对应 `rest_garment` NBT。领巾、腰带和两只袖子需要先松开，红外裙需要先解下腰带，白内裙需要先脱下红外裙。只有旧迁移模型具备的胸前裹布和灯笼裤规则保留在 `reimu_underlayers.json`。`body_morph_rewards.json` 发放对应 NBT 变体，`body_morph_item_drag.json` 启用 F8 拖回穿戴区域。各穿戴区域使用 PMX 静止坐标，Z 轴按 MmdSkin 的取样坐标翻转。
- `cchat/actions/battle_damage.js` 在穿回时收紧领巾、腰带或袖子。穿回因战损脱落的衣物会补满其耐久并更新战损档位和客户端状态。手动拆卸的衣物穿回后仍可缝补原有破口。木屐通过 PMX 形态键穿回。

- r18 追踪客户端收到命中通知后，用当前 PMX 姿态计算临时破口。`client_scripts/battle_damage.js` 在同一世界帧应用破口并调用 MmdSkin `ClothFragmentApi` 发射原尺寸、原 UV 飞片。服务端结算耐久和存档，正式同步校正切口并扣除已飞出的布面。袖子双面共用一批，断布按连通区域脱落，归零按剩余布面出片。配置见 `docs/battle-damage-v2-design.md`。
- r18 的岩浆块和岩浆烧蚀由 `cchat/actions/battle_damage.js` 确认接触、耐久和存档。`client_scripts/battle_damage.js` 收到点火通知后直接驱动 MmdSkin `SurfaceErosionApi`。配置位于 `battle_damage.json` 的 `erosion` 块，鞋底与裙摆的连续遮罩由 `tools/build_damage_erosion.cjs` 从布面连通图生成。

- 2026-12-08，拆下衣物时将部件耐久和破口快照写入物品的 `rest_garment_damage` NBT。穿回时校验变体与耐久上限，恢复对应部件的耐久和破口并重算战损档位。蝴蝶结继续发放独立发带物品，只额外携带同一格式的战损快照。
- `kubejs/tests/reimu_clothes_items.test.cjs` 直接验证运行目录中的装备绑定、独立 PMX、真实穿戴区域及九组物品映射。`run_cchat_checks.ps1 -BattleDamageOnly` 另用安装版 Rhino 编译登记脚本，并检查安装版 MmdSkin 的装备 API。

## 2026-12-08 战损与脏污开发命令

- `cchat/actions/battle_damage.js` 将伤口、绷带标记与血污分别保存在 `rest:battle_damage` NBT v2。已有 v1 耐久与破口数据会在实体绑定时迁移。战斗命中根据斩击、钝击、火焰和穿刺类型生成皮肤伤口与独立血污，衣物破口仍由既有战损接口处理。绷带伤口每 1200 游戏刻减少 0.025 严重度并缩小覆盖范围，完全愈合时同步移除绷带。
- `startup_scripts/injury_care_items.js` 注册可合成绷带和唯一的 96 耐久清洁刷，刷毛位于模型底面。海绵不处理血污。清洁刷每次有效擦拭损失 1 点耐久，拖动物品在水源方块上右键会恢复耐久。瞬间治疗药水每次有 35% 概率随机移除一处伤口，独立血污会保留。
- `cchat/actions/battle_damage.js` 优先使用受击射线实际命中的皮肤。由衣物命中推算伤口时，沿命中点到皮肤的短线段查询既有布面网格，遇到完整衣料就停止。无可用素体的部件可在战损配置或审过的衣物标注中设 `damageable: false`，仍遮挡命中，旧存档里该件的耐久和破口在读取时复位。
- `battle_damage.json` 的 `woundSurfaces` 可把不可破坏的单材质底层衣物设为伤口表面。ver3.00 的灯笼裤和裹胸布露出时，伤口与血污写在各自材质上。服务端的 `cchat/actions/injury_care.js` 和客户端的 `bandage_tool.js` 使用该部件的布面样点来缠绷带，包扎路径和覆盖率按材质计算。
- `cchat/actions/injury_care.js` 通过连续表面笔画包扎伤口或调用 `SurfaceCanvasApi.eraseMask` 擦除泥污、血污与颜料。擦拭命中内容后才消耗清洁刷耐久，右键水源会重置耐久。`cchat/actions/battle_damage.js` 将活动伤口和绷带提交到统一贴花 API，并将战斗血污写入 Canvas 血污通道。
- 绷带用两次左键分别选择起点和终点。活跃的 Item Drag 拖拽在悬停且无操作时，每 20 tick 发送一次空闲消息，服务端保留已选起点。没有后续拖拽消息时，服务端会在 40 tick 后回收会话，并记录表面工具的超时汇总。
- `startup_scripts/graffiti_brush.js`、`cchat/actions/graffiti_brush.js` 和 `client_scripts/graffiti_brush.js` 注册可自由拖画的涂鸦画笔，副手染料提供绘制颜色。客户端笔刷使用五参数 ItemDrag 回调，F8 底部显示实时颜色。清洁刷和涂鸦画笔通过 `work_ends/` 与 F8 `setWorldReceiver` 沿角色表面引导，物品提示说明操作方式。
- `cchat/actions/battle_damage.js` 的 OP 2 `/cchat_script battle_damage blood|wound` 子命令可按目标模型的可伤部位创建或清除血污和伤口，开发用伤口默认不伴随血污。`cchat/actions/skin_care.js` 的 OP 2 `/cchat_script skin_care` 子命令可查看、设置或清除皮肤与衣物分区脏污；两组命令均支持目标参数和按目标模型动态补全。
- MmdSkin `SurfaceCanvasApi` 接收血污和颜料笔迹、环境脏污、热痕及伤口与绷带贴花。`kubejs/tests/injury_care.test.cjs` 与 `battle_damage.test.cjs` 覆盖持久化、伤口类型、绷带愈合、清洁刷耐久和水源恢复。`run_cchat_checks.ps1 -BattleDamageOnly` 编译相关脚本并核对安装版统一表面 API。
