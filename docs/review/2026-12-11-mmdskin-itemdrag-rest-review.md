# 归家之梦 ReSt · MmdSkin、ItemDrag 与 CreatureChat 全景审查

复核日期 2026-12-11。审查按照整合包启用的代码、安装包锁和测试夹具进行。ReSt 基线为 feat/material-hide-and-underlay-check 的 8f0960f，读取时工作区另有未提交的模型变体读取、对话接入和其他改动。MmdSkin 安装版为 0.9.60（cdac34d5），ItemDrag 为 0.6.4（504173c，源码工作区 4958dfd 另有许可证改动），CreatureChat 对照锁定源码 0b3801da。两个目标 JAR 的 SHA-256 和字节数与锁文件一致。[版本锁](../../mods_lock.json)

当前最影响玩法的是拖拽结束语义和可见表面判定。前者已有离线复现，后者同时影响绷带、伤口遮挡和战损。战损已把部分效果放到客户端预播，普通命中的起点仍由服务端探针通知。LLM 语义层已能给模型派生战损和伤口，审核标注、几何重建、穿脱及对话数据尚未形成同一个交付入口。

## 先修的问题

### 1. P1 · 取消拖拽可以提交绷带

**离线复现。** ItemDrag 按下左键时取消拖拽，会先调用 press.cancel() 并发出 PRESS_END，再发 CANCEL。ReSt 把 PRESS_END 解释成松开确认，已有自动节点时会发送 wrap:end。关闭触摸界面和失去窗口焦点都能进入这条取消路径。用真实 ReSt 客户端和服务端脚本的夹具，把同一笔画以三种方式结束，各自产生的服务端包扎段数为 CANCEL → 0、PRESS_END 后 CANCEL → 1、PRESS_END 后 RELEASE → 1。夹具模拟 Java 事件顺序，服务端实际调用了包扎，未在游戏中操作窗口。

在 ItemDrag 的输入契约中明确正常松手和取消。取消清理预览和服务端待确认链。正常松手还要交付最后一个 TICK 之后积累的有效采样，目前只有 TICK 携带 stroke。验收覆盖 ESC、切槽、失焦、拖动中右键取消，以及低帧率下正常松手。核对包扎、扣道具和下游感知各执行一次。

定位 · ItemDrag DragClient.java:163、:855、:872，ReSt [触摸客户端](../../kubejs/client_scripts/touch_tools.js)、[绷带工具](../../kubejs/client_scripts/bandage_tool.js)、[服务端包扎](../../kubejs/server_scripts/cchat/actions/injury_care.js)、[端到端夹具](../../kubejs/tests/touch_tools_e2e.test.cjs)

### 2. P1 · 绷带有三类断点，客户端缺少逐步回执

**日志与静态证据。** 本机 latest.log 的 7771–7772、7808–7809 两轮有表面命中而 pressed=0，客户端和服务端都记了 0 条采样。7811、7813 有 no_path、no_chain，记录了服务端拒绝。7841–7842 同一轮明确记录客户端发送 143 条、服务端收到 143 条、接受 130 条。no_path 日志不足以判断是哪一处皮肤断点、跨材质还是长度预算导致。

另有可独立审查的启动窗口。ReSt 未收到 epoch 时忽略 START，收到新 epoch 会拆掉当前脚本会话。ItemDrag 的普通 TICK 只推进既有工作，通常没有第二次 START。离线夹具复现：先握手再选物品能包扎，先选物品再握手无法包扎，重新选物品后恢复。夹具没有模拟重载后的窗口焦点和真实包时序，游戏中的首轮失败还要按拖拽 id 对齐日志。异常处理也可以把整套客户端触摸处理器标成 failed。

保留客户端对链的即时预览，为 begin、节点接续和最终结算提供可关联回执。服务端拒绝时保留最近确认的链和拒绝原因。握手完成后重新建立仍有效的拖拽，按会话与工具隔离可恢复错误。实机应区分按压状态、命中、链路和服务器拒绝，补测刚进世界、连续点击、长时间悬停、/reload 中拖拽、床上与站姿。

定位 · ItemDrag DragClient.java:197–214、:601，ReSt [触摸客户端](../../kubejs/client_scripts/touch_tools.js)、[触摸调度](../../kubejs/startup_scripts/touch_tools_events.js)、[触摸服务端](../../kubejs/server_scripts/cchat/actions/touch_tools.js)、[包扎服务端](../../kubejs/server_scripts/cchat/actions/injury_care.js)

### 3. P1 · 衣物审批回调和物品结算跨生命周期

**夹具复现。** MmdSkin BodyMorphTransitionApi 先改形态或材质、扣输入物品、发布状态，再通知监听器。ReSt 对需要审批的清醒 NPC 脱衣在监听器里回滚外观，等 JEV 或 CHAT 任一通过后再次应用并发物品。审批脚本卸载时清空 pendingApprovals，其中的请求对象仍可能被旧回调持有。用现有 body_morph_urge 夹具发起请求、调用卸载、再交付通过回调，形态权重仍从 0 变为 1，发出一条已完成感知，奖励为 0。实际 CreatureChat 的 JEV 桥在卸载时会取消其挂起请求，在线能否按同样顺序收到结果仍需验证。夹具证明旧结算自身缺少卸载守卫。

本轮还确认，静态结算以 NPC 仍存活且模型相同为主要条件，再单独查询玩家发奖励。这些步骤没有共享一个可核对的完成结果。下一步让脚本代次、交互会话、当前装备状态和过期条件在落地前同时成立。让形态、奖励、战损转移和成功事实共用 transitionId，拒绝、超时或退出时只撤预览。验收用快速重复操作、两人碰同一目标、切模型、离线、重载、两种审批结果先后抵达以及恢复原状覆盖。

定位 · MmdSkin BodyMorphTransitionApi.java:342、:423，ReSt [衣物审批与观察](../../kubejs/server_scripts/cchat/dialogue/body_morph_urge.js)、[衣物奖励](../../kubejs/server_scripts/body_contact_morph_rewards.js)、[审批测试](../../kubejs/tests/body_morph_urge.test.cjs)

### 4. P1 · 战损第一帧依然依赖服务端发起

**代码确认，耗时待测。** 当前普通战损从服务端 LivingDamageEvent 开始。服务端挑选观察者发 probe，符合立即飞片条件的命中还给其他观众发本地预播用 probe。客户端在 AFTER_ENTITIES 射线求交，将预测切口排到下一次场景渲染阶段。服务端收到命中报告后结算耐久、存档和同步，探针超时使用几何回退，配置为单机主玩家 2 tick、一般 6 tick。独立烧蚀另走侵蚀通知，普通命中也有不满足立即飞片条件的配置。因而预测跳过了等待服务端结算往返，视觉链仍需要服务端的第一条消息，还可能受观察者是否完成渲染影响结算位置。

常见本地攻击先消费客户端已有的可靠命中证据，客户端负责第一帧破口和飞片，服务端确认伤害、耐久、物品和存档。旁观者、环境伤害以及客户端没有可靠命中证据时再走通知路径。将本地输入或伤害提示、probe 到达、射线结束、首个切口帧、飞片首帧、权威校正连续记录，轻微校正只更新外观，避免重复爆散。整合服务器与专服的计时各自使用本地单调时钟，网络耗时用 RTT 或同步后的时钟估计。

定位 · [战损服务端探针](../../kubejs/server_scripts/cchat/actions/battle_damage.js) 的 damage、settle、receive，[客户端渲染与预测](../../kubejs/client_scripts/battle_damage.js) 的 render、paintImpact，[配置](../../kubejs/config/battle_damage.json)

### 5. P1 · 交互、受击和实际渲染使用不同的可见面

**代码确认，实机影响待测。** MmdSkin 的 ModelPartPicker 用单独的 ID、深度绘制，处理材质可见标记、纹理 alpha 和屏幕深度。当前拾取 fragment shader 只有 alpha 过滤。原生 ModelRaycastApi 走三角形射线，处理隐藏材质、材质 alpha 和第一人称隐藏头部，求交阶段没有纹理 alpha、切口或烧蚀条件。ReSt 客户端另用静止坐标下的洞、脱落和烧蚀信息尝试找后面的面，最多有限次回退。服务端还对推断伤口使用部件包围盒与局部布面格子筛遮挡，直接收到可见底层命中时则信赖客户端的表面结果。高密度切口、透明边、双面袖子和相同材质不同衣料区域都是对照点。

ver3.00 的灯笼裤和裹胸布是两块有明确用途的受保护布面。配置通过 woundSurfaces 让裸露的对应材质承接伤口、血污和绷带，耐久保持。它们与 r18 的裸肤在材质、采样和投影上确实不同。验收要对同一区域分别测完整外层、外层有洞、外层移除，记录实际命中的材质、归属部件和伤口贴花材料，再比较两套灵梦的视觉差异。对近似遮挡，优先用可复用的几何面索引、面状态和邻域缓存，保留当前包围盒早退，避免逐部件扫描整件衣物。高性能路径应给出可见面命中或明确的回退标记。

定位 · MmdSkin ModelPartPicker.java:181、:194、:302，ModelRaycastApi.java:31、:69，rust_engine/src/model/runtime.rs:3233，ReSt [遮挡与伤口](../../kubejs/server_scripts/cchat/actions/battle_damage.js) 的 woundCovered、openAt、fromSurface，与 [底层布配置](../../kubejs/config/battle_damage.json)

### 6. P2 · 护理工具与 CChat 对申请种类的理解有差异

**代码确认。** bridge_care_tools.js 有 cold、graffiti 的关系门槛和申请文案，并把工具 id 发给 bodyContactDecision。后者对 tool_request 只接受 sponge、massage、mending、bandage、cleaning。介于允许和拒绝之间的冷敷、涂鸦会走本地兜底，跳过模型判断。护理门槛的现有测试主要用替身决策器，能覆盖发出的工具 id，却不会校验真实分派是否接住。另有冷敷成功更新伤口、消耗物品和显示提示，当前路径缺少对应的成功感知投影。

工具字典须让入口、门槛、决策和事实知道同一组 id。申请处理中报告尝试或待答复，包扎、冷敷等结果在实际成功后记录，其中包扎明确区分落带、覆盖比例和达到完全包扎阈值。失败和取消只提供结果反馈，需要 NPC 对失败作反应时用对应尝试事实。验收包含中段好感、同意、拒绝、服务不可用、睡眠、不可见来源、玩家自己使用，以及同时到达的两种工具。

定位 · [工具许可](../../kubejs/server_scripts/cchat/actions/bridge_care_tools.js)、[CChat 决策](../../kubejs/server_scripts/body_contact_decision.js)、[护理结果](../../kubejs/server_scripts/cchat/actions/injury_care.js)、[门槛测试](../../kubejs/tests/care_tool_admission.test.cjs)

### 7. P2 · 模型语义已经连通，生成数据的失效和使用范围还需收口

**离线与既有日志。** 上次盘点 65 个 PMX，52 个有匹配语义，37 个已生成可推导的战损数据，3 个跑手写配置。早苗已有审核标注，日志曾记录客户端和服务端派生 7 件。LLM 仍是草稿来源，手工审核负责衣物层数、安全隐藏、共材质拆分、接缝锚点、可伤底层和穿脱许可。同 PMX 字节下调整衣物区域、皮肤材质或分层，生成器仍可能按 PMX 哈希复用旧几何。现有运行时几何读取也依赖 sidecar 索引与当前模型/变体信息，读取改动当时仍在工作区。模型目录改名会影响按名字保存的状态，旧部件 id 迁移属于另一层。

用 PMX 指纹、相关语义指纹和生成器版本共同校验生成数据。构建报告逐件输出缺什么、采用哪一层配置、是否在运行时发现。发布模型白名单与每个模型的审核、几何、布面、索引一起生成，用空缓存副本重建验收。现有 PMX 保持原样，无法安全拆卸和缺全身素体的区域通过适配保留。跨模型换装先完成单件的拆、物品化、穿回和读档，再给两套体型相近的模型配一件人工确认的装备网格和骨骼映射。

定位 · [几何构建](../../tools/build_model_garment_data.cjs)、[语义与模型数据](../../kubejs/startup_scripts/model_garments.js)、[索引](../../kubejs/startup_scripts/model_sidecars.js)、[模型语义交接](../model-semantics-handoff.md)

### 8. P2 · 表面状态容量和全量提交会在密集战损时放大成本

**静态证据。** MmdSkin 0.9.60 的切口和贴花空间网格每格各保留 8 项，超额按覆盖或距离取舍。切口还有 24 项的 uniform 回退。ReSt 的本地覆盖率、脱落、服务端状态和 GPU 的取舍须在重叠密集时验证。服务端已有 60,000 字节预算与高伤口数回归，超预算时只裁 holes。fills、部件烧蚀和伤口需要组合上限测试，尤其是裁去全部 holes 后仍超过预算的情况。绷带由画布贴花同步，需另测它的包和贴花预算。主 commit 还包含形态更新、NBT 保存、切口同步和全贴花提交。MmdSkin 画布 SavedData 上限是 512 个实体×模型画布，按访问顺序淘汰，淘汰会作用于持久化。ReSt 伤口和包扎由自身状态重建的路径独立，持久颜料、旧血污等需要按各自权威来源验证恢复。

先加溢出计数和包字节数记录，再决定怎样做有界的差量发送和必要的关键帧。以同一区域集中烧蚀、满缠脚部、多人观察和远离后重进验证画面与状态。版本测试应给出首次、热缓存和图形回退三种结果。

定位 · MmdSkin SurfaceCutoutGrid.java:28、:263，SurfaceDecalGrid.java:24、:128，SurfaceCutoutUniforms.java:18，SurfaceCanvasSavedData.java:21、:63，ReSt [战损提交与同步](../../kubejs/server_scripts/cchat/actions/battle_damage.js)

## 模组和脚本的职责

模型适配与 CChat 决策涉及两条 LLM 路径。适配结果经审核和离线构建后随游戏数据读取，运行时可直接使用。CChat 的对话和特定审批按需请求模型，渲染、操控和普通服务端结算依赖已加载数据。各模块的当前分工如下。

| 路径 | 当前承担者 | 接口与审查关注 |
|---|---|---|
| 模型加载与绑定 | MmdSkin 目录、模型目录 ID、实体绑定、Java/Rust PMX 运行时 | PMX 摘要与 morph 列表供 ReSt 使用。模型改名、同目录 PMX 变体、标签和发布白名单要独立验收 |
| 身体交互与镜头 | MmdSkin BodyInteractionScreen、SkinEditorCamera 和 BodyInteractionApi，ReSt dialogue focus | 光标、姿态手势、可达性、NPC 目标与对话门槛。ItemDrag 持物时使用 externalHold，需测试右键使用与环绕、持续按压、睡姿、进出方块、离开界面恢复原相机 |
| 物品拖动 | ItemDrag DragClient、输入动作和接触事件 | 轮选数量、放回、框架渲染、笔画、工具工作端、原版使用与 block/use 仲裁。当前 ItemDrag 本身走客户端事件，ReSt 的消息协议承担服务器交互 |
| 工具服务端结算 | ReSt touch_tools、surface tool bus、各工具 | epoch、槽位和手持栈、目标合法性、世界位置和可达性、工具许可。客户端样点是观察，服务端是扣损耗、修改伤口或画布的权威。合法的 Damage 与可变刷子 NBT 更新要经过整套客户端与服务端连续拖拽回归 |
| 战损、伤口与护理 | ReSt 主持玩法，MmdSkin 提供部件变形、切口、贴花和画布 API | 分层、档位、耐久、碎布、烧蚀、绷带、冷敷、缝补。战损与画布是不同数据源，语义和几何是可重建的数据 |
| 衣物取下和穿回 | MmdSkin BodyMorphProfiles/Transition API，ReSt item wear、reward 和 damage NBT | 穿回的右键走独立 rest:body_part_item_use。Java 复核手槽、模型、可达性和形态规则，成功才结束拖拽。当前依靠已配置的部件规则与灵梦物品变体，自动派生物品文件仍只是元数据 |
| 角色事实、感知与对话 | ReSt CChat 桥及锁定 CreatureChat API | 按工具与接触结果写事实，按玩家身份、场景和请求作用域投影，并驱动 urge、关系、愿望或授权动作。LLM 不在常规渲染或消耗流程上 |

## CreatureChat 下游

- **裸手和形态手势。** MmdSkin 已接受的接触送入 touch_dialogue_focus 和 cchat_pmx_touch_urge。后者根据材质、骨骼、形态和衣物语义得到身体部位，聚合手势、方向和强度，保留约 200 tick 的近期事实。对话感知 observer 读取当前身体会话，urge 按识别状态录入 tactileContact。实际成功的脱衣手势会消耗原接触手势的待结算记录。这里应回归同一手势只有一次 urge，取消、撤销、跨部位、匿名与已识别的切换符合实际。[触摸观察](../../kubejs/server_scripts/cchat/dialogue/cchat_pmx_touch_urge.js) · [触摸许可与动作窗口](../../kubejs/server_scripts/touch_dialogue_focus.js)
- **物品反馈。** bridge_feeding_fact 也承接海绵、按摩、投喂、缝补和部分护理。它用 receipt 去重，写按玩家和 NPC 区分的近期事实，部分结果同时走关系结算或 urge。进食完成应跟随服务端真实消耗，擦拭或按压等接触行为与治疗成功属于不同事实。绷带写事实的条件是实际落带且覆盖了可包扎伤口。衣物缝补另有愿望状态提供者与完成事件。后续可从这些已结算结果投影出统一字段，保留 receipt、动作、规范部件 id、效果幅度、来源可识别性和当前交互范围。[工具事实桥](../../kubejs/server_scripts/cchat/actions/bridge_feeding_fact.js) · [关系结算](../../kubejs/server_scripts/cchat/actions/bridge_feeding_relationship.js) · [缝补与愿望](../../kubejs/server_scripts/cchat/actions/clothes_mending.js)
- **衣物当前状态。** body_morph_urge 当前按模型名和显式 morph 阈值生成衣着摘要。已发的穿脱事件、持久战损状态和请求时看到的当前衣着分别来自不同入口。自动派生衣物的可见、破损、残片、烧蚀以及保护底层缺少同一套可供对话读取的状态投影。可以按审核过的部件读取权威状态，摘要只保留感知得到的变化，例如外裙烧缺、鞋已脱落、前臂完成包扎。视觉预播和内层不可见状态应避免进入 NPC 已观察到的事实。[衣物观察](../../kubejs/server_scripts/cchat/dialogue/body_morph_urge.js)
- **作用域与身份。** 在 CreatureChat 安装版对应源码，PerceptionBuffer 和 RequestPerceptionSnapshot 会按 fixture 的 playerId 过滤。物品时间线始终填玩家作用域，匿名衣物事实采用 npc-local 区域且不填 playerId。触摸 observer 按 NPC 的近期身体感知生成摘要，可能包含其已识别的触摸者。匿名角色的事件是否可让另一玩家知道，以及近期身体描述是否适用于公开和私聊，需要针对这三种入口分别验证。验收用玩家 A 可见、玩家 B 不可见、NPC 睡眠、目标切换、断线和 /reload，分别比对公开 CHAT、私聊、自主发言与 JEV 实际选中的事实以及关系增量。只检查游戏聊天文字无法证明提示词作用域。
- **现有审批依赖。** 清醒角色的脱衣审批允许 CHAT 与 JEV 任一路通过，护理中间档走 JEV 并可按关系阈值兜底。请求过期、对话外的取消、来源变化和权限撤销需要统一的结束条件。最小验收记录同一个操作的授权、服务端效果、已提交事实、关系和模型收到的上下文，避免异步完成时点被不同脚本各自解释。[决策桥](../../kubejs/server_scripts/body_contact_decision.js) · [衣物审批](../../kubejs/server_scripts/cchat/dialogue/body_morph_urge.js)

## 玩法验收矩阵

| 场景 | 已有证据 | 要在游戏中核对 |
|---|---|---|
| 模型适配与穿脱 | 现有显式配置、语义派生、形态复位及物品比对测试通过 | ver3.00、r18 分别复穿满耐久衣物、替换木屐、读档和重新加入；早苗共材质上衣/袜子及左右袖各自归属；幽々子保持躯干下层与袖缝锚点 |
| 命中、破口、碎布 | 普通攻击最多改一个常规破口；离线验证新增面积与悬空区域。Java 根据新增前面面积分组，背面同组；常规上限 8，归零上限 32，每片首帧用变形顶点和原 UV，后续弯折、自转、最后淡出 | r18 领巾、单袖、红外裙对比同一攻击强度。确认第一帧裂口和飞片位置、尺寸、UV 对齐，单袖双面只计一次，悬空整片掉、归零按剩余布面。方向跟随命中后的实际位移，并对比贴身遮挡和阴影中的亮度 |
| 燃烧与水 | 单脚、湿灭、烧蚀、火边和状态存档的离线回归。岩浆块只烧鞋或脚，岩浆/着火可烧衣物 | 单脚踩岩浆块、脚下无鞋、r18 外裙触岩浆、幽々子处于 on_fire、入水保存已烧残缺。实际显示焦点汇合、焦黑和动态边沿切口移动；普通与光影路径对照 |
| 伤口、缝补、绷带 | ver3.00 的显式底层受伤与保护规则、覆盖投影、包扎落地和缝合回归 | 与第 1、2、5 项使用同一个无旧伤存档，检查完整外层挡伤、穿孔暴露、布面伤口材质、覆盖率与显示、止血、读档与重载 |
| 按摩、擦洗、投喂、冷敷 | 服务端工具、部分关系和许可回归。未实测当前对话分支 | 请求与实际结果相符。未开始按摩、碰嘴未吞、刷子吸水/清除/上色、冷敷无有效伤处和有效伤处，各看是否消费、改变数值及写入感知 |
| 客户端画面与联机生命周期 | 普通与 Iris 分支存在，部署版 Rhino API 校验通过 | 无光影与常用光影包、明暗交界、低帧率、多个 NPC 一起受击。单机、专服双人、远离后返回、换维度、服务端重载时验证可见状态、工具会话与角色记忆 |

当前碎布走 ClothFragmentApi 的分组网格，里面仍由三角面组成。普通路径取局部差分网格，按连通分组呈现碎边。渲染有基于角色局部采光的 toon 路径和光影包的实体光照路径，原 UV 在光影中的观感、材质高光与阴影边界要用实拍确认。当前常规一洞配置已启用，wear.extraTear 也为 true。旧多洞分支仍供其他配置，正常命中优先按单洞约束；悬空脱落或持续烧蚀用不同的状态事件计数。

## 性能与优先顺序

1. **先稳定服装与工具结算。** 修取消确认，补握手与最终包扎回执，修审批回调代次，统一冷敷和涂鸦的决策种类。以 ver3.00 一次完整的受伤、缠带、清理、穿回流程及两名玩家的感知对照作为首轮交付。
2. **同时量测首帧和热路径。** 事件到首个可见破口、破口到飞片、拖拽按压到可见预览、预览到服务端结果分开测。固定相同模型与攻击或笔画，记录 p50、p95、最慢帧、主线程和渲染耗时、每次消息量。现有 ClothTelemetry 日志约 0.13–0.14 ms 是布料计算样本，量不到整个效果。同步 glReadPixels、全变形顶点 glGetBufferSubData、逐三角求交及碎布生成的独立读回、贴花提交与覆盖率计算都应分段。先用压测找瓶颈，再按证据复用同帧同模型变形数据或批量求交，避免把异步读回的帧等待移到用户眼前。
3. **接完模型审核与对话投影。** 以两套灵梦、早苗、幽々子做发布样本，验证可见衣物规范部件 id 同时供战损、穿脱和 CChat 使用。LLM 批量结果作为草稿保存。完成几何失效校验和干净实例重建后，再选一件衣物做跨模型试装。
4. **把验收收进交付。** MmdSkin 的本机实模测试仍写死两套灵梦旧目录，先把模型白名单与测试数据来源集中到显式输入。路径缺失应在启动时报告缺哪份数据。 先按 feature 的实际入口过完整触摸回归与 Rhino，再做明确模型、输入、光影和网络条件的实机记录。将数据版本、部署 JAR、测试结果与脚本改动按功能提交。

## 本轮验证记录

- ReSt 触摸回归成功，脚本测试汇总 176 项通过。安装版 Rhino 编译 36 个文件，另有 NBT、切口同步、装备、画布和 Java 参数转换检查通过。
- ReSt 模型 sidecar、生成、语义、衣物许可和物品五组共 49 项通过。触摸 urge 与衣物审批两组另有 30 项通过。这些集合可能与大回归重叠。
- MmdSkin 加入已有模型夹具重新执行 :common:test，482 项中 480 通过、1 失败、1 跳过。失败是 PmxUnderlayAnalyzerTest:57、:92 在两套灵梦旧目录里找数据，抛出 NoSuchFileException。PmxSemanticSummaryExtractorTest 的安装模型清点依赖本机固定文件，其中一项缺失而跳过。此前 Gradle 返回 UP-TO-DATE，复用的绿灯没有发现这次目录改名。ItemDrag 的 gradlew.bat test 执行通过 27 项。
- 额外模型回放使用本机已有几何夹具。幽々子和服斩击 38 帧的报告中，CPU 剪除而渲染网格仍保留的面积均为 0.00%。灵梦三块衣物首次悬空拓扑构建为 23.9–55.4 ms，悬空求解为 2.2–5.2 ms。69 条带的脚部网格在 fillGaps 0.10 时，测量区未覆盖面积从 2.85% 降到 0.03%，带有故意留口的用例仍保留 4.94% 未覆盖，此次求解分别为 23.0 和 19.2 ms。它们是一次离线 CPU 样本，用来区分冷启动、拓扑缓存和复杂包扎成本。伤口覆盖率和实际帧时间需单独核验。三个诊断用例输出测量值，验收阈值尚未做成断言。
- 三个临时内存诊断复现了取消序列包扎、握手前选物品丢失和旧审批回调改变衣物并写事实。游戏内延时分位、光影差异、真实 CChat 卸载回调和提示词作用域尚待实测。
- 本轮产出为代码审查记录，未部署构件。工作区中并行存在的改动以审查时读取到的版本为准，相关结论在合并时复核。
