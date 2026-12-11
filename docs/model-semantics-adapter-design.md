# 模型语义适配：识别层 → LLM 转译 → 玩法层（设计稿）

目标：玩法脚本不认识任何具体模型，只读统一名称；每个模型的数据跟着模型走（sidecar 或按 PMX 哈希缓存），不写进整合包配置。对外分发的是全年龄灵梦（`博麗霊夢 ver3.00 · 触摸与战损`），脚本与非全年龄模型零耦合。幽々子只作通用化样例。

原则：LLM 每个 PMX 哈希只跑一次，不进渲染和战斗路径；显式配置始终有效，作为覆盖。

## 1. 分层

```
MmdSkin（模组）          整合包 ReSt                                  玩法脚本
PMX 加载、渲染原语  →  识别摘要 → LLM 转译 → 语义→部件适配 + 几何生成  →  只读统一名称
```

| 层 | 位置 | 职责 | 现有 | 待做 |
|---|---|---|---|---|
| 模型与原语 | MmdSkin | PMX 加载渲染；`PmxSemanticSummaryExtractor` 摘要；`PmxUnderlayAnalyzer` 覆盖率与 `hideSafe`；射线；`SurfaceCutout` / `SurfaceCanvas` / `SurfaceErosion` / `ClothFragment` 渲染接口 | 全部已有 | 不加任何衣物或玩法知识 |
| LLM 转译 | ReSt `model_semantics.js` | 经 llmcore `MODEL_SEMANTICS` 标注，`json_object` 输出，白名单校验，按 SHA-256 缓存，作者 `model.semantics.json` 覆盖 | 骨骼、表情通道、材质 role/part/side/layer | 衣物级语义、形态键用途、置信度 |
| 适配与几何 | ReSt 适配脚本 + `tools/` | 语义 → 战损部件配置；布面/皮肤采样、连通图（`build_damage_surface.cjs`）、档位切口（`split_damage_stages.py`）、烧蚀场（`build_damage_erosion.cjs`） | 工具已有，按模型名与灵梦部件 id 输出 | 按统一 id 输出，写入 sidecar |
| 玩法 | ReSt 脚本 | battle_damage、clothes_mending、injury_care、skin_care、喂食、按摩、body_contact | 战损/触摸脚本已无模型名 | 改读统一名称 |

## 2. 现有耦合

| 位置 | 状态 |
|---|---|
| MmdSkin 源码 | 无模型名。仅通用关键词规则（"肌""スカート"）；`yuyuko_like` 为物理单测骨架名 |
| battle_damage、clothes_mending、injury_care、skin_care | 无模型名、部件 id、材质名 |
| `kubejs/server_scripts/body_contact_sleeve_permissions.js` | **写死** ver3.00 模型名、`left_sleeve`、`衣装·左袖放宽`、`rest:reimu_clothes` |
| `kubejs/server_scripts/cchat/dialogue/cchat_pmx_touch_urge.js` | 材质名关键词正则判断部位（领巾、袖、スカート、靴），属识别层工作 |
| 按模型名分键的配置 | `battle_damage.json`（`models`、`fragments.models`、`erosion.models`）、`battle_damage_surface.json`、`battle_damage_regions.json`、`battle_damage_erosion.json`、`body_morph_urge.json`、`feeding_mouths.json`、`massage_regions.json`、`skin_care.json` |
| 词汇耦合 | 部件 id 即灵梦衣物名（`coat`、`red_skirt`、`sarashi`…），`wear.partCloth` 以其为键；衣物物品 `kubejs:reimu_clothing`；穿脱规则前缀 `rest:reimu_clothes` |

CChat 中的 `reimu`（作息、背包、对话）是角色身份，不是模型耦合，不在本文范围。

## 3. 统一词表

**衣物角色 `role`**

| 角色 | 含义 |
|---|---|
| `outer_top` | 外衣上身（外褂、着物上身） |
| `sleeve_left` / `sleeve_right` | 左右袖（含内侧材质） |
| `collar_tie` | 领巾、领带、领结 |
| `sash` | 腰带、帯 |
| `skirt_outer` / `skirt_inner` | 外裙、内裙 |
| `underlayer_chest` / `underlayer_lower` | 胸前裹布 / 下身内衬 |
| `legwear` | 袜、灯笼裤腿 |
| `footwear` | 鞋、木屐 |
| `headwear` | 帽、头饰、发带 |
| `accessory` | 其他饰件 |

同角色可多件时加序号：`skirt_outer#2`。

**其余枚举**

| 字段 | 取值 |
|---|---|
| `cloth` | `cotton` `silk` `wool` `leather` `ribbon` `wood` `metal` |
| `layer` | `outer` `inner` `accessory` `footwear` |
| `side` | `""` `left` `right` |
| `sensitive` | `true` / `false` |

## 4. 衣物级语义格式

在现有 `ModelSemantics`（`materials`：role/part/side/layer/sensitive/hideSafe；`morphs` 仅表情 `MorphChannel`；`garmentMorphs` 为无类型列表）之上增加 `garments`，`schemaVersion` 升为 2：

```json
"garments": {
  "skirt_outer": {
    "role": "skirt_outer",
    "materials": ["红外裙", "红外裙·腰扣"],
    "cloth": "cotton",
    "layer": "outer",
    "side": "",
    "penetrateTo": "skirt_inner",
    "morphs": {"stage": ["战损·外裙·1", "战损·外裙·2", "战损·外裙·3"],
               "hide": "隐藏·红外裙", "loosen": [], "variants": {}},
    "confidence": 0.86
  }
}
```

**校验**（沿用 `validateAnnotation` 做法）

- 材质名、形态键名必须出现在本模型 PMX 摘要里；同一材质只能属于一件衣物。
- `role`、`cloth`、`layer`、`side` 必须在白名单内；`penetrateTo` 必须指向同模型另一件衣物，且不成环。
- 字符串过注入过滤（同 `cleanPart`：拒绝"忽略/指令/system/prompt"等）。
- `confidence` 取 0–1，缺省视为 0。

**置信度**：低于阈值（默认 0.6）的衣物只正常显示，不参与战损、穿脱和飞片。

**覆盖优先级**：模型目录 `model.semantics.json`（作者）＞整合包手工覆盖＞LLM 缓存。合并按衣物 id 逐字段覆盖。

## 5. 适配规则

- battle_damage 取模型配置的顺序：`battle_damage.json` 中显式 `models[<模型名>]`（兼容，覆盖）→ 由语义 + 几何 sidecar 推导。
- 推导：每件 `confidence` 达标的衣物成为一个部件，部件 id 即统一 id；`materials`、`layer`、`penetrateTo`、`hideMorph`、`stageMorphs`、`loosenMorphs` 直接来自语义；`maxDurability`、`areaCurve` 等按 `cloth` 与 `role` 查表。
- 皮肤：`materials` 中 `role` 为 `skin_base` 的材质成为 `skinMaterials` / `woundMaterials`。
- 调参表改按衣料类或衣物角色写，不再用灵梦部件 id：
  - `wear.cloths`（已按衣料类）保留；
  - `wear.partCloth` → 由语义 `cloth` 取代，表本身仅作旧配置兼容；
  - `areaCurve`、`styleMaxScale`、`maxDurability` 支持 `byRole` / `byCloth` 两级默认。
- 飞片：`fragments.auto` 已按材质名推导槽号，跳过 `wood` / `metal`（c298656），推导后自动生效。
- 烧蚀：`erosion` 规则按 `role` 配（`footwear` → floor 接触、`skirt_outer` → lava 接触），不再按模型名。
- 衣物物品：`kubejs:reimu_clothing` 后续改为通用 `kubejs:garment`，NBT 记模型哈希与统一 id（P3，暂缓）。

## 6. 待定：服务端如何拿到几何数据

布面/皮肤采样、连通图、档位切口、烧蚀场都要读 PMX，而 PMX 只在客户端。

| 方案 | 优点 | 缺点 |
|---|---|---|
| A. 客户端计算后上传，服务端校验哈希 | 支持玩家自带模型 | 需防伪造与限流；首次上传有延迟 |
| B. 服务端放一份整合包自带 PMX | 简单 | 只适用自带模型；分发体积大 |
| C. 预计算 sidecar 随模型分发 | 零运行时开销；全年龄包只带全年龄数据 | 模型改动需重跑工具 |

建议：整合包自带模型用 C；以后支持玩家自带模型时再加 A。

## 7. 迁移步骤

每步单独可上线，显式配置始终兼容。

| 步 | 内容 | 验收 | 状态 |
|---|---|---|---|
| 1 | 词表 + 衣物级格式，`model_semantics.js` 校验扩到 `garments` | 单测覆盖白名单、注入、成环、置信度 | 已完成（见 §9） |
| 2 | battle_damage 增加"语义→部件"推导，无显式配置时启用 | 幽々子去掉手写配置后测试仍过 | 已完成（离线验证） |
| 3 | 对 ver3.00、r18、幽々子跑 LLM 标注，与手写配置逐项对比出准确率报告；达标后把 r18 手写配置移到其模型目录 sidecar | 部件分组、内外层、形态键用途准确率 | 工具已完成；真实 LLM 标注待游戏内跑 |
| 4 | `tools/` 生成器按统一 id 输出并写 sidecar，不再写整合包配置 | 三个模型几何与现有逐字节等价（仅改键名） | 旧配置导出/校验已完成；多模型 per-model 构建入口见 §11 |
| 5 | 改写 `body_contact_sleeve_permissions.js` 与 `cchat_pmx_touch_urge.js` 读语义；清空整合包配置中的模型名键 | 全年龄发布包内无非全年龄模型数据 | 大部分完成；MmdSkin 身体档案仍列出 r18 模型名（见 §10） |

## 8. 风险

- LLM 标注不稳定：置信度门槛 + 作者 sidecar 兜底；关键模型以 sidecar 为准。
- 统一 id 改名影响旧存档：读档时按旧部件 id → 统一 id 的映射迁移破洞与耐久，旧 NBT 仍可读入。
- 一件衣物跨多材质、或一个材质含多件衣物（共用贴图）：后者不拆，标为一件并降低置信度。
- 几何 sidecar 与 PMX 不一致：sidecar 记录 PMX 哈希，不匹配即不用并提示重跑工具。

## 9. 实施状态与已定事项（2026-12-10）

**已定**

- 重复角色加后缀 `#2`…`#9`（`skirt_outer#2`）；衣物 id 必须等于其 role 或 role#N。battle_damage 指令的 part 参数需带引号输入含 `#` 的 id。
- 置信度门槛 0.6，可在 `battle_damage.json` 的 `derive.confidence` 改。缺省或越界的 confidence 视为 0。
- 调参表：`derive.maxDurability` / `areaCurve` / `canInjure` / `stageWeight` 按 `byRole` → `byCloth` → `default` 取值；`wear.cloths` 不变；`wear.partCloth` 只服务显式旧配置（推导部件用语义 `cloth`）。
- 烧蚀按角色：`erosion.byRole`（`footwear` → floor，`skirt_outer` → lava）；显式 `erosion.models[<模型>]` 仍优先。
- 通用 `kubejs:garment` 物品仍暂缓；推导出的模型没有穿脱规则（`clothesProfileIds`、`wearRulePrefix`）。
- **一材质多衣物**（幽々子 `着物` 含躯干和两只长袖）：衣物可带 `region: {bones, minWeight}`，即该材质中对 `bones` 及其子骨骼蒙皮权重和 ≥ `minWeight`（默认 0.5）的顶点属于这件衣物；共用材质的几件衣物中至多一件不带 region（它取剩余部分，即“布体”）。共用材质的衣物不能用 `hideMaterials`（只能靠形态键隐藏）。这取代了 §8 “后者不拆”的旧结论。
- 与浮空碎布修复（`anchorBones`，d018f9e）的衔接：共用材质的几件衣物在玩法上是独立部件（各自耐久、破洞），在布料上仍是同一块布：布体保留它拥有的躯干锚点；带 region 的衣物从“缝线”挂起（与其他成员相距不超过 `detach.linkReach` 的样本为锚点）；同组任一成员的破洞也会切开本成员的样本，所以在肩部烧断的袖子整片掉落。客户端对整块共用布只声明一次 `setCloth`（躯干锚点），与 MmdSkin 0.9.53+ 的网格级清理一致。几何由 `tools/build_garment_geometry.cjs` 写出（每个成员顶点的静止空间格子），不改 `build_damage_surface.cjs` 与 MmdSkin。
- 作者 sidecar：模型目录 `model.semantics.json` 保持 `schemaVersion: 1`（MmdSkin 只认 1），`garments` 作为附加块；整合包缓存里的完整文档为 `schemaVersion: 2`，发给 MmdSkin 的是去掉 `garments` 的 v1 视图。无需改 MmdSkin。
- LLM 缓存 `kubejs/config/model_semantics_cache/` 改为 git 忽略的本地运行数据（任何加载过的模型都会进来，包括非全年龄模型）；审核过的标注以 `kubejs/config/model_semantics_overrides/<PMX sha256>.json`（整合包覆盖）或模型目录 `model.semantics.json`（作者）发布。
- 摘要预算会先丢“其他”面板的形态键（衣物的隐藏/战损形态键多在此）：手动标注时客户端从已加载实体读取全部形态键名（`DigitalHumanApi.getAvailableMorphNames`）一并上送，校验同样接受。

**各层现状**

| 层 | 文件 | 做什么 |
|---|---|---|
| 词表与校验 | `kubejs/startup_scripts/model_garments.js` | 统一词表、`validateGarments`、三层合并、v1 视图、读语义/几何、`deriveBattleDamage`、拆分样本归属；服务端、客户端、离线工具共用 |
| LLM 转译 | `kubejs/server_scripts/cchat/actions/model_semantics.js` | 提示词要求输出 `garments`；按摘要（+形态键名）校验；缓存 v2；`/cchat_script model_semantics annotate [self\|"<模型文件夹>"] [force]`、`status`、`inspect` |
| 几何 | `tools/build_garment_geometry.cjs` | PMX + 语义 → 模型目录 `model.geometry.json`（按统一 id，记录 PMX 哈希） |
| 适配 | `battle_damage.js`（服务端/客户端） | 无显式 `models[<模型>]` 时由语义 + 几何推导，同一归一化函数；旧部件 id 经 `derive.legacyPartIds` 映射（sidecar 与旧存档 NBT） |
| 对比 | `tools/compare_semantics.cjs` | 标注 vs 手写配置：分组、内外层、穿透、衣料、统一 id、形态键用途 → `scratch/semantics_reports/` |

**游戏内待做（步 3）**：OP 身份，看着绑定该模型的实体执行 `/cchat_script model_semantics annotate force`（或对自己的模型 `annotate self force`），`status` 显示衣物数后，离线执行 `node tools/compare_semantics.cjs --model "<模型文件夹>"`。

## 10. 步 4–5 实施状态（2026-12-10）

**每模型 sidecar**：模型目录 `3d-skin/EntityPlayer/<模型>/rest.model_data.json`（`kind: rest-model-data`）按“配置文件名 → 父路径 → 该模型的条目”保存原本写在整合包配置里的数据：`battle_damage.json`（`models`、`erosion.models`、`fragments.models`）、`battle_damage_surface.json`、`battle_damage_regions.json`、`battle_damage_erosion.json`、`body_morph_urge.json`、`feeding_mouths.json`、`massage_regions.json`、`skin_care.json`。几何（布面、档位切口、烧蚀场）按统一 id 存，`partIds` 记录统一 id → 该模型部件 id，读入时改回，所以运行时路径不变。

- 读：`kubejs/startup_scripts/model_sidecars.js` 的 `merge(<配置名>, cfg)`，每个读这些配置的脚本读完即调用（battle_damage 服务端/客户端、bandage_tool、clothes_mending、body_morph_urge、touch_tools 喂食、massage_contact、skin_care）；整合包条目优先。要读哪些模型目录来自本地、git 忽略的 `kubejs/config/model_sidecars.local.json`，整合包里不出现这些模型名。
- 写：`node tools/export_model_sidecars.cjs --model "<模型>" [--check] [--remove] [--restore]`。`--check` 逐值校验往返（四个有数据的模型均一致）；`--remove` 在文本层删掉整合包配置中的条目（其余字节不动）并登记到本地列表；`--restore` 临时放回以便重跑生成器，之后再 `--remove`（放回+删除逐字节还原）。
- 旧全局生成流程：`build_damage_erosion.cjs`、`split_damage_stages.py`、`calibrate_pmx_interactions.py` 仍写整合包配置；对旧 sidecar 模型的流程是 `--restore` → 跑生成器 → `--remove`。布面生成器的 per-model 函数与批量 sidecar 入口见 §11。
- 测试：`kubejs/tests/pack_files.cjs` / `pack_files.py` 按游戏同样的规则合并 sidecar，所以已移出的模型在装有该模型的机器上照常跑用例。

**已移出整合包**：`博麗霊夢r18·衣装迁移`（战损配置与规则、布面、档位切口、烧蚀场）与 `不思幻式灵梦r18改`（喂食口、按摩区、皮肤护理）。全年龄灵梦与幽々子的数据仍在整合包（它们的模型目录不在仓库里，移出会让新安装缺数据）。

**读语义的脚本**：

- `body_contact_sleeve_permissions.js` → 通用 `/garment_permission <目标> <衣物统一id> <alt|pull|remove> <allow|deny>`：松开形态键取自衣物语义（或战损配置 `loosenMorphs`），穿脱档案取自战损配置 `clothesProfileIds`，拆下规则取自档案中设置该衣物隐藏形态键的 ctrl 转换；`/reimu_left_sleeve` 保留为 `sleeve_left` 的别名（沿用旧 owner 键）。脚本里不再有模型名、形态键名或部件 id。
- `cchat_pmx_touch_urge.js`：`lookupTouch` 也从衣物语义回答；统一角色映射到关键词规则同样的衣物词（衣袖、领巾、裙摆、头饰、鞋子、袜子、内衣、裤子），外衣类保持“先看骨骼”的读法。关键词规则保留为无语义模型的回退。
- 全年龄灵梦的审核版衣物语义随整合包发布：`kubejs/config/model_semantics_overrides/<PMX sha256>.json` + `index.json`（只列全年龄模型），不跑 LLM 也能用。

**仍未完成**

- MmdSkin 身体档案 `kubejs/data/rest/mmd_body_profiles/reimu_clothes.json` 的 `models` 列表与 `reimu_underlayers.json` 仍写着 r18 模型名：档案由 MmdSkin 读取，要移出需要额外的通用档案加载能力。0.9.60 只增加 PMX 形态键 API，不包含档案加载。
- `body_morph_urge.json` 里 r18 条目目前只在他人未提交的工作区修改中；提交前应先 `export_model_sidecars.cjs --remove`。
- 测试与文档中仍出现 r18 模型名（测试需要本机模型）。
- `build_model_garment_data.cjs` 已按统一 id 生成布面/伤痕 sidecar；其他全局配置生成器仍用 restore/remove 流程。`kubejs:garment` 通用物品与跨模型穿脱仍未实现。

## 11. 多模型归一化原型（2026-12-11）

- PMX 清点和 variant id 与 MmdSkin `ModelCatalogEntry` 一致；PMX 源文件只读。默认排除 Fumo 和模型目录中被识别为道具的 PMX。Maya 按此前约定暂缓，记录在 `kubejs/config/model_semantics_skips.json`。
- OP 命令 `/cchat_script model_semantics annotate all [force]` 串行标注 MmdSkin catalog 中的模型。相同 PMX SHA 只对首个 variant 强制请求一次。MmdSkin 0.9.60 的 `getMorphNamesJson` 补齐摘要预算可能裁掉的形态键。
- `node tools/build_model_garment_data.cjs --all` 是离线适配入口：读取语义缓存并核对 PMX SHA，缺几何时生成几何 sidecar，再从衣物语义派生战损部件、布面/边缘/锚点/连通数据和皮肤伤痕样点。生成内容写入模型目录 `rest.model_data*.json`，并登记到本机忽略的 `model_sidecars.local.json`。缺语义、低置信度、没有可信皮肤或衣料样点的模型会等待或跳过，不会改写源 PMX。
- 同一入口输出 `rest.garment_items*.json`：每件衣物映射到现有 `kubejs:reimu_clothing` id，并携带 `rest_model_id`、`rest_garment`、衣料、层次及皮肤 bounds 计算出的体型比例，供后续相近体型换穿筛选。
- `rest.garment_items` 目前是适配元数据，不会自动生成可单独渲染的 PMX 装备网格，也没有为其他模型生成 MmdSkin 穿脱档案；实际穿脱与跨模型换穿尚未实现。共享材质无法可靠按区域拆分的模型可列入跳过清单。
- 当前离线清点为 66/66 个候选 PMX 可解析，语义和几何各覆盖 1 个，现有战损数据覆盖 2 个；63 个模型仍等待真实 LLM 标注，1 个模型按清单跳过。PMX 文件哈希与开始前快照一致。MmdSkin common 测试和 172 项触摸/战损回归通过。
- 完成验收需在游戏内跑 `annotate all force`，再运行 `node tools/build_model_garment_data.cjs --all`；对每件衣物审核语义与材质分组，确认运行时能派生战损、伤痕和补裂数据。标注准确率仍由 `tools/compare_semantics.cjs` 对手写配置核对。
