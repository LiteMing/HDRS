# 独立灵力与风切测试版

2026-11-17。本版使用 KubeJS 管理独立的玩家灵力账户，并复用已安装的
Forgified Fabric API 自定义滑翔事件。独立 HUD、推进器物品条、食物补灵、推进扣费、
闪避扣费和风切注册已接入。风切本轮改为原生人物模型组件，
仅适配 `HCDRS/「博丽灵梦」/main`。收拢/滑翔/推进三态由模型原生动画控制器负责。
本次风切新增的 OpenYSM Java 附件 API、两处渲染挂钩和旧独立附件资源均已撤回。
无效的16片伪尾迹已移出运行资源；现在由 Photon 保存左右两条主翼尖的历史世界轨迹。
滑翔寿命8tick、推进14tick，停用后冻结并淡出；配置和实现边界见 [风切 Photon 尾迹](windcut-photon-trails.md)。
2026-11-18：使用原Photon CPU曲线平滑及每条带自适应间距；Helian改走原生光影粒子通道并写入深度。
用户已确认光影下可见、关闭无光影全屏Bloom后黑屏消失且尾迹可见。仍为20Hz历史加每帧头部；
无光影保留满亮加法软边，暂时取消后期泛光。Photon/OYSM JAR保持原版。

2026-11-18：灵力条占用经验条槽位，不调整原版状态行；填充低于30%转琥珀色、低于等于15%转红色。
按住 Booster 满 0.2 秒开始推进，松开停推。滑翔中按住移动方向并短按 Booster 发起方向闪避。自动闪避仍需 YH Auto Dodge
在最终规划无存活路线时提供一次性客户端信号，并在服务端接受闪避后交出短暂的速度控制权；接口方案
和灵力储备门槛见 [闪避说明](yh-dabr-dodge.md)。YH 0.38.0 当前没有这项公开接口。

## 当前参数

| 参数 | 初始值 | 说明 |
| --- | --- | --- |
| 灵力上限 | 100 | 初次建立账户时为满值 |
| 自然恢复 | 10 / 秒 | 以 20 TPS 换算，每 tick 0.5 |
| 消耗后的恢复延迟 | 20 tick | 每次实际扣费刷新，失败请求不刷新 |
| 推进 | 20 / 秒 | 每个实际推进 tick 扣 1；普通滑翔免费 |
| 保护闪避 | 20 / 次 | 服务端校验通过才扣，四向相同 |
| 强力攻击 | 30 / 次 | 仅提供统一扣费 API，尚未接入攻击玩法 |
| 食物补灵系数 | 5 | 理论饱和度增量乘此系数，面包约补 30 |
| 状态同步间隔 | 5 tick | 变化时同步，离散扣费立即同步；满值空闲不发状态包 |
| 创造模式消耗 | 关闭 | 测资源时用生存模式，或启用 `creative_consumption` |

资源独立存放于玩家 persistentData，不读写原版 FoodData。推进与闪避不再扣饥饿或
饱和度；其他模组直接修改食物值、饱和度或疲劳不会改动灵力。登出保存，离线不恢复；
死亡/重生不重填账户；脚本重载保留余额、恢复等待与成长上限。

## 装备与滑翔

以下物品装在 Curios `booster` 槽后，会给生存玩家授予原版飞行权限，并自带进入和持续滑翔的资格，不再占用胸甲栏：

| 物品 ID | 行为 |
| --- | --- |
| `kubejs:booster_standard` | 每 tick 追加 0.85 格速度，保留原动量 50%，消耗 20 灵力 / 秒 |
| `kubejs:booster_fast` | 每 tick 追加 1.70 格速度，保留原动量 40%，消耗 20 灵力 / 秒 |
| `kubejs:booster_slow` | 每 tick 追加 0.46 格速度，保留原动量 60%，消耗 20 灵力 / 秒 |
| `kubejs:windcut` | 使用标准推进参数；灵梦专用外观及尾迹 |
| `kubejs:reimu_valkyrie` | 使用标准推进参数；灵梦专用外观 |
| `kubejs:marisa_speed_gear` | 使用标准推进参数；魔理沙专用外观 |

空推进器 `kubejs:booster_empty` 无推进性能，不提供滑翔。以上推进器 tooltip 标示推进速度、
动量保留比例、灵力消耗以及固定 0.5 秒的翻滚闪避冷却。滑翔资格由可重载的
`kubejs:gliding_boosters` 物品 tag 声明，仅装备在推进器槽时生效。

装上有效推进器后可使用原版双击跳跃进入自由飞行；也可用原版空中跳跃进入滑翔，或在空中按住原推进器键
0.2 秒请求启动。松开即停推，短按则读取 WASD 请求一次快速闪避。推进滑翔时按住跳跃键再松开推进键，
会退出滑翔并切回自由飞行。按键绑定保持玩家现有配置。卸下推进器时只撤销推进器授予的飞行权限；
玩家原有权限及关卡维度飞行不受影响。
进入和持续检查都使用原生滑翔路径，仍受原版环境条件及其他模组的许可检查约束。
没有每 tick 强制调用 `startFallFlying()`，没有塞入或伪造胸甲鞘翅。

滑翔资格与 `Active`、灵力余额分离：停推或耗尽只关闭推进，仍可普通滑翔；耗尽后不会
自动重新开推。卸下后失去推进器提供的资格；若仍有真实鞘翅等其他来源，按其原生规则处理。
推进开关原有的侧向速度清理保留，停止时保留沿当前视线轴的速度。

闪避继续使用 270° / 500 ms、10 tick（0.5 秒）共用冷却、4 tick YH 弹幕保护，普通左右冲量
0.75、激活推进器时 7.5，上下无额外位移。这里只改消耗来源，不重调手感或镜头。

## 灵力显示

客户端配置：`kubejs/config/yh_spirit_hud.json`。

- `enabled` 控制独立 HUD，默认开启；仅装备 `gliding_boosters` 标签内的可用推进器时显示。
  空推进器不算可用推进器；没有装备或 Curios 查询失败时隐藏 HUD 且不占原版布局。
- 装备变化最多 5 tick 内反映到 HUD。
- `item_bar_enabled` 独立控制推进器与飞行装备图标下方的原生物品条，默认开启。
- 想只显示物品条，可设 `enabled: false`、`item_bar_enabled: true`。

HUD 默认采用原版经验条的 **182×5 像素**轮廓和明暗，填充改为青色；30% 及以下转琥珀色，
15% 及以下转红色。灵力大于零时保留一小段填充，归零后保留空槽；不常驻标题或数字。`show_numbers: true` 可开启上方居中的数值。
按用户最新要求，灵力条直接占用原版经验条槽位（默认 `y=H-29`），不调整原版状态行，
因此生命、护甲等额外状态图标不会推动它移动。配置宽高和偏移仍有效；纹理
`textures/gui/spirit_bar.png` 为182×30，空槽从第 0 行开始，青、琥珀和红色填充分别从第 5、10、20 行开始。

旧版 HUD 将真实 MutableComponent 传入 `drawString`，在安装版 Rhino 下发生 Java 重载歧义，
并按帧刷错误。现在图形使用唯一的11参数 `blit`；可选数值使用 String，新增真实 Java 多重载测试。

物品条投影的是本地玩家同一份灵力比例；不是各推进器分别储能，也不会写入物品
Damage / NBT 或消耗耐久，零灵力不会破坏物品。满值显示青色满条，低于 20% 改为琥珀色，
未收到本会话服务端快照时隐藏。只有物品图标实际被绘制时才有物品条，独立 HUD 可在关闭
Curios 界面后继续显示。HUD 尊重 F1、菜单、死亡与旁观状态。

## 风切三维穿戴：灵梦原生组件

本轮只修改 `config/yes_steve_model/custom/HCDRS/「博丽灵梦」/` 的原生模型资源。
323个装备立方体（1938个面、28根装备骨）直接并入main，另加8根显隐父骨，
人物共6917个立方体、1081根骨。左右主推进器、腰部、左右脚踝、右手武器、
武器匣和左手控制器沿原人物真实骨链继承DABR根变换，没有额外8次附件mesh提交。
人物原1045根骨及6594个立方体的数据保持一致，没有改动原人物动画或飞行根规则。

可重建入口：`python tools/windcut/export_native.py`，默认只写隔离候选；
`tools/windcut/baseline/reimu/` 保存原main/arm/ysm和Blockbench原生Bedrock装备导出。
导出来源及SHA在 `equipment.provenance.json`，不是手写第二套几何转换器。
Blockbench编辑坐标与Bedrock的X、旋转符号、面UV不同，装备已用原生codec核对；
候选预览再次Bedrock导出后，36根装备/显隐骨逐项相同（浮点容差1e-5）。
新增五条装备动画合并到标准main动画入口，保留全部原主动画条目及原文件。
不增加自定义animation文件键：二进制同步将未知键映射到类型0，会与既有dialog_gestures冲突。
真实序列化/反序列化后确认全部角色/装备动画名称均保留。

四套原512×512人物贴图的像素和选择名称保留，新增 `textures/windcut/texture*.png`，
扩为640×512，装备128×128色板放在右上；原纹理文件仍保留。main与arm声明同一新宽度，
避免第一人称UV错位。取舍为四套基础RGBA数据增加约1MiB（不等于显存实测），
换取装备与人物共用原生材质/GPU/光影入口；没有通过关闭GPU或兼容配置规避问题。

`controller/windcut.json` 用两个独立的 `player.parallel_*` 控制器负责姿态和显隐。
`ysm.has_any_curios('booster', 'kubejs:windcut')` 复用原生饰品显示规则，包含renders与cosmetic槽。
卸下或关闭显示开关即隐藏八个部件。姿态使用原生 `ctrl.elytra_fly` 与数值
`v.hcdrs_windcut_boost`，五条动画位于 `animations/windcut.animation.json`：

| 状态 | 装配变化 | 进入过渡 |
| --- | --- | --- |
| idle | 主翼收拢 | 0.4秒 |
| glide | 主翼各外移1.6、后移1.8、抬高1模型单位，导流板展开 | 0.35秒 |
| boost | 主翼进一步后掠，脚踝喷口与手部盖板偏转增大 | 0.2秒 |
| hidden / shown | 八根显隐父骨缩放0 / 1，不修改人物骨 | 即时 |

`client_scripts/windcut_model_state.js` 只通过已存在的 `EntityPresentationClientAPI`
和 `PresentationSignalAPI` 传入boost数值。仅匹配本人物玩家模型，读取实际booster槽的
风切Active及滑翔状态；无新Java、tick扫描或网络包，不选择/锁定人物动作，不负责绘制。
cosmetic槽可用原生规则选择风切外观，但boost参数仍只采样实际佩戴风切的玩法槽。
其他人物及原版玩家尚无经过拟合的外观适配。今后扩展模型按各自原生骨架适配。

**本轮没有尾迹。** 旧薄片、ysmGlow伪尾迹、独立附件描述/几何/纹理与旧脚本桥均已移出
运行路径；旧编辑器参考工程保留，避免破坏美术源。真实Trail需Photon历史世界坐标ribbon
及最终挂点接入，不能用固定在骨上的长薄片代替。源码调查见
[真正尾迹研究](review/2026-11-17-windcut-real-trail-study.md)。

可编辑预览：`D:/素材/图片/幻想女武神/_work/windcut_native_v03/windcut_reimu_native_v03.bbmodel`。
`tests/spirit/_work/native_renders/` 保存收拢前面、滑翔背面、推进侧面、倒置和隐藏检查图。
预览装备与运行几何对照一致；倒置图为编辑器临时根旋转检查，不是游戏DABR截图。
原Blockbench项目与编辑模式已恢复，本次离屏WebGL上下文已释放。

GPU结论边界：旧附件传入空纹理的短渲染入口，绕过了已有带纹理的Iris分支。
恢复原JAR并合并进人物main后已消除这条独立路径；真实OYSM解码确认 `extendedMesh=false`。
这只能证明渲染路径恢复，不能证明所有光影画面问题已实测解决。尚需重启后以原光影验收。

## 食物补灵

服务端配置：`kubejs/config/yh_spirit.json`。

```text
补灵量 = FoodProperties.nutrition × FoodProperties.saturationModifier × 2
       × food_saturation_multiplier
```

读取实际食物堆栈和食用者对应的 FoodProperties，而不是食用前后玩家饱和度之差。
因此玩家原有饱和度、其他系统的饱和度削减不参与结算。补灵不能超过玩家灵力上限，
不会刷新消耗后的恢复延迟；原版吃饱后不能吃普通食物的限制保留。
不属于原生食物消费事件的饮料/自定义消耗品，需要其自己的消费事件调用补灵 API。

可逐物品覆盖，数值是最终补灵量，0 可禁用该食物补灵，例如：

```json
"food_overrides": {
  "minecraft:bread": 30,
  "minecraft:rotten_flesh": 0
}
```

## 指令与脚本 API

```mcfunction
/yhspirit
/yhspirit status
/yhspirit set 20
/yhspirit max 150
/yhspirit refill
/yhspirit reload
```

`status` 任何玩家可查看自己的状态；set/max/refill/reload 需要权限等级 2。
当前指令修改执行者本人。`max` 提升上限不免费补满，降低上限会截断余额。
`reload` 只重读服务端灵力配置；配置无效时关闭资源技能和恢复并写日志，修正后可再次 reload。

其他服务端 KJS 脚本在调用时读取 `global.yhSpirit`：

```js
var spirit = global.yhSpirit;
if (spirit && spirit.spendAction(player, 'dodge')) {
  // 支付成功后执行技能；boost 默认按每秒价格，单 tick 用 scale=1/20。
}
spirit.get(player);
spirit.getMax(player);
spirit.setMax(player, 150);             // 装备/养成可控制玩家成长上限。
spirit.restore(player, 10);             // 返回实际补入量。
spirit.spendAction(player, 'strong_attack'); // 30，仅接口预留。
```

其他接口：`cost(action, scale?)`、`canSpendAction(player, action, scale?)`、
`canSpend(player, amount)`、`spend(player, amount, source?)`、`set(player, amount)`、
`isFree(player)`、`getSettings()`。`canSpend` 不预留资源，执行技能前仍需以 `spend` 返回值为准。
客户端只接收快照并发送限频握手，没有补灵、设上限或定价的客户端网络入口。

## 加载与实机测试

**当前只需 `/kubejs reload client_scripts`**：最新修复为尾迹Transform显式方法调用、推进/闪避回执显式Vec3，以及尾迹原生Bloom/颜色加法混合。此前startup滑翔标签查询的 `hasTag(ResourceLocation)` 修复已随用户重启加载。详见 `docs/windcut-photon-trails.md`。
更改后的原生人物资源也需要在YSM中重新载入；后续纯模型资源使用YSM模型重载流程。
没有代启动、重载当前游戏或改变光影开关。startup/注册代码仍不能仅靠 `/reload` 生效。

之后仅修改服务端数值可 `/yhspirit reload`；修改服务端脚本用 `/reload`，修改 HUD
配置/客户端脚本用 `/kubejs reload client_scripts`。startup 逻辑或物品注册变更仍需完整重启。

建议按顺序测试：

1. 选择 `HCDRS/「博丽灵梦」`，`/give @s kubejs:windcut`，装入推进器槽且打开饰品显示。
   用第三人称确认8部件随人物显示；滑翔展开、推进进一步后掠，左右主翼尖留下淡蓝色历史尾迹。
   检查桶滚时躯干/手/脚组件跟随，停推回滑翔态、落地收拢、卸下/隐藏饰品后消失。
   开启原光影与GPU检查人物、装备、四套皮肤和第一人称手部是否正确。
   胸甲栏不穿鞘翅，确认普通跳跃滑翔及DABR操纵。
2. 生存模式查看 `/yhspirit status`，满值 100 时开推约 5 秒耗尽；确认停推仍在滑翔。
3. 用 `/yhspirit set 20`，成功闪避一次应到 0；不足 20 时拒绝，冷却/重复请求不重复扣费。
4. 停止消耗后等 20 tick，再以每秒 10 恢复；从空到满共约 11 秒（20 TPS）。
5. 用 `/yhspirit set 10` 后吃面包，灵力应约 40；原版饥饿按原规则另行处理。
6. 装备可用推进器后检查灵力 HUD；卸下或换成空推进器后，HUD 隐藏且不移动原版 HUD 行。
   对照物品条比例；检查经验等级数字、额外血量/护甲/水下氧气时灵力条位置固定。
   测试空中卸下推进器及重登/重载保留账户。

本轮自动验证：`tests/spirit/run.ps1` 的54项资源/HUD/滑翔场景分别在Node及安装Rhino通过，
共享玩家集成涵盖两种tick顺序的滑翔、推进、闪避、食物、恢复、卸下。
`tests/spirit/run-native.ps1` 完成部署资产保真对照、真实OYSM二进制同步/原生解码及安装Rhino的
10种boost/穿戴/模型/重载场景。Snapshot和Float使用真实原生类，玩家/Curios使用测试夹具。
该入口需本机权威OYSM仓库的named开发依赖，可用参数指定classpath文件，不构建/部署新JAR。
这些检查不代替Forge启动、联机、动画过渡、光影画面与性能实测。

当前部署回执：`tests/spirit/windcut_native_deployment.json`；当前审计：
`windcut_native_asset_report.json`、`windcut_native_export_audit.json`、`windcut_native_visual_qa.json`。
旧 `windcut_deployment.json`、`windcut_asset_report.json`、`windcut_export_audit.json`、
`windcut_visual_qa.json` 只记录已撤回附件方案，不能作为当前运行功能证明。

OpenYSM恢复原0.6.1，SHA-256：
`67d83937f9caefd767b90b11eb09a58aa0b755984777bc869813ba7b3c42bcb0`。
被撤回JAR在 `mods/backup/openysm-forge-2.6.6.2-HCD-0.6.1.before-native-windcut-20261117-215844.jar`。
原JAR逐字节恢复，保留此前其他功能与修复；本轮没有整仓构建或修改无关模组。

最终BDFL独立审查通过：安装JAR/9份部署哈希、原1045根骨、61条主动画、四套原皮肤像素及原生控制器路径均已复核，无阻断项。完整重启后的实机显示、过渡与光影验收仍未完成。
