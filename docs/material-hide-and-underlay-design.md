# 非侵入材质级隐藏与 PMX 素体完整性体检 — 开发创意与技术设计

- **日期**：2026-12-08
- **适用分支**：`feat/material-hide-and-underlay-check`（`MC-MMD-rust` `0.9.24` + `归家之梦ReSt`）
- **核心目标**：在不修改社区 PMX 模型本体的前提下，通过“服务端同步的材质级隐藏通道”平替专用隐藏形态键，并配合“PMX 素体底层覆盖率几何体检”自动拦阻删面中空穿帮，将脱衣、完全战损破坏与多角色泛化能力推广到海量既有东方/社区 PMX 模型。

---

## 一、背景与实测数据洞察

### 1.1 问题根源
现有深度衣物玩法（完全战损消失、Ctrl 拖拽脱衣、物品穿回）强依赖模型作者在 PMXEditor / Blender 中手工制作专用材质隐藏形态键（如 `隐藏·外褂`、`隐藏·左袖`）。对 `归家之梦ReSt/3d-skin/EntityPlayer` 现有 49 套 PMX 模型的实测统计显示：

1. **绝大多数社区 PMX 没有专用隐藏 Morph**，但衣服与皮肤普遍已分属独立材质（例如 `宝改-幽々子` 的 `着物`/`帯`/`スカート`/`帽子`、`宝改-早苗` 的 `cloth`/`Sode`/`skirt`）。
2. **`MC-MMD-rust` 原生渲染与射线管线已经全链路支持 `SetMaterialVisible`**：
   - `SubMeshDrawHelper`、`ToonRenderHelper`（主渲染与描边）、`Iris` 材质与阴影、`ModelGrab`（`runtime.rs:3139`）与 `ModelRaycastApi`（`runtime.rs:3223`）全部自动跳过 `is_material_visible == false` 的材质；
   - 相比 Shader 片元 `discard` 透明遮罩，整材质隐藏**零 GPU 片元开销、零 `SurfaceCutoutApi` 24 槽占用、零 Rust 重编**，且射线天然穿透到内层皮肤/内衣。
3. **真正的物理瓶颈不是“怎么藏”，而是“衣服底下有没有做素体（删面问题）”**：
   - 社区 PMX 为省面和防穿模，经常删掉衣服覆盖区的躯干/大腿皮肤网格；
   - 实测 49 个安装模型中：
     - 部分模型具备完整素体或局部完整兜底（如两版精制灵梦全身、`宝改-幽々子` 的 `obi`/`skirt`/`Dreamcast`、`宝改-早苗` 的 `skirt`/`Sode`）；
     - 许多模型存在局部或大面积删面空腔——**即便 `宝改-幽々子` 总体有 6,279 个皮肤顶点，逐层细查核心躯干（`|X| <= 2.2`）时仍发现 `肌1` 在 `Y = [13.88, 16.00]` 存在 2.1 PMX 单位的空胸/腹断层**，`宝改-靈夢` 胸口（`Y = [13.70, 15.21]`）与 `宝改-妹紅` 躯干更是完全删面。
   - 若不加几何体检直接隐藏删面区的衣服，NPC 会瞬间变成“空心断层人”。

---

## 二、总体创意方案：三级无侵入隐藏 + 几何安全门禁

### 2.1 三级隐藏优先级（均不修改 PMX 本体）
1. **Priority 1：原装形态键（`set_morph` / `hideMorph`）**
   - 当模型自带专用隐藏 Morph（如两版灵梦）时优先使用，保留作者内置联动显隐（例如隐藏外褂时同步显露裹布）。
2. **Priority 2：服务端同步材质级隐藏（`set_materials` / `hideMaterials`）** — **本次核心落地**
   - 直接按材质名在服务端持久化、经网络同步到全部追踪客户端，并在客户端与玩家本地 F8 材质显隐做**逻辑并集**。
   - 同一材质名出现多个 PMX 槽位时（如 `宝改-幽々子` 索引 `[5]` 与 `[6]` 均叫 `帯フリル2`），按名称对全部匹配槽位同步隐藏。
3. **Priority 3：局部区域透明遮罩（后续按需扩展）**
   - 仅针对“底层有素体，但作者把左右袖/上下衣合并在单个材质里”（例如 `宝改-早苗` 单个 `Sode` 同时含左右袖）的特例，未来可增加独立区域裁剪盒补充，不占用 `SurfaceCutoutApi` 24 槽战损破洞预算。

### 2.2 PMX 素体底层覆盖率安全体检（`PmxUnderlayAnalyzer`）
直接接入阶段 1/2 已落地的 `PmxSemanticSummaryExtractor` 与 `ModelSemantics`：
- **输入**：PMX 顶点、三角面、材质列表及皮肤材质集合（兼容 `肌/身体/素体/体/首/脚/Body/skin` 等常见命名，排除眼/口/齿/舌/红晕/汗/贴片，也支持显式传入语义 `skin_base`）。
- **核心算法（纯 Java，`O(V + T)`，6 万面模型 < 10 ms）**：
  1. **三角形重心与长边细分采样（步长 `<= 0.40` PMX 单位）**：解决 `宝改-早苗` 这类低模皮肤顶点稀疏导致的假阴性。
  2. **紧密 Y 切片分桶（`ΔY = 0.40`）+ 严格向内方向校验**：
     - 区分 **皮肤覆盖率（`skinCov`）** 与 **严格向内底层覆盖率（`inwardCov`，要求底层采样点距躯干/肢体中轴比当前衣物更靠内 `>= 0.05`）**；
     - 严格向内约束可防止多件同层外衣互相兜底（例如 `宝改-靈夢` 胸口多层空心外衣互相掩护）产生的假阳性。
  3. **核心躯干中空断层检测（`hollowGap`）**：
     - 在衣物覆盖中心躯干列（`|x - centerX| <= torsoHalfWidth`）的 Y 切片中，统计无皮肤且无严格向内底层支撑的最大连续中空高度 `hollowGap`；
     - **硬门禁**：一旦 `hollowGap >= 0.80` PMX 单位或空心核心切片占比 `> 0.15`，**强制判定 `hideSafe = false`**（绝不被袖子/衣领的高覆盖率平均值稀释——从而精准识别 `宝改-幽々子` 的 `着物` 胸腹断层为 `false`，而 `obi`、`skirt`、`hat` 为 `true`）。
  4. **头饰/发饰豁免**：`minY >= headBaseY` 的头顶饰品（如 `帽子1..3`、`Dreamcast`、`头饰`）允许由头部/头发向内兜底，判定 `hideSafe = true`。
- **与 LLM 语义标注结合（确定性硬上限）**：
  - `PmxSemanticSummary` 为每个材质附加紧凑的 `skinCov`、`inwardCov`、`hideSafe` 字段（仍严格受 `<= 12,000` UTF-8 字节上限约束）；
  - 服务端 `model_semantics.js` 对同名材质槽位按保守逻辑 `AND` 聚合，并在 `validateAnnotation` 中强制执行：**几何判定 `hideSafe === false` 或 `role` 不属于 `garment`/`accessory` 的材质，LLM 绝不可将其翻转为 `hideSafe: true`**。

---

## 三、跨仓库协议与模块设计

### 3.1 `MC-MMD-rust`（`0.9.23` -> `0.9.24`，纯 Java、零 Rust 重编）

1. **网络协议升级（`body_morphs_v5` -> `body_morphs_v6`）**
   - Forge 与 Fabric 的 `ModelStateNetwork` 同步升级通道名至 `body_morphs_v6`，避免与旧版客户端/服务端静默解码错位。
   - `BodyMorphTransitionApi.Snapshot` 新增 `Set<String> hiddenMaterials`（保留 7 参兼容构造器默认 `Set.of()`）；编解码强制上限 `MAX_HIDDEN_MATERIALS = 64`、单名 `<= 128` 字符且禁 ISO 控制字符。
   - `BodyMorphTransitionClient.receive(Snapshot)` 在 `!snapshot.hiddenMaterials().isEmpty()` 时保留快照，防止纯材质隐藏模型被误删。
2. **服务端状态、持久化与公开 API（`BodyMorphTransitionApi`）**
   - 新增独立并发弱引用表 `HIDDEN_MATERIALS`（`Collections.synchronizedMap(new MapMaker().weakKeys().makeMap())`，与 `MORPHS` 同级线程安全）。
   - 使用独立实体根 NBT 键 **`MmdSkinHiddenMaterials`**（`<model> -> ListTag<StringTag>`），与 `MmdSkinBodyMorphs` 解耦无键名冲突、向下安全，并纳入 `copyPersistentState`、`clear()` 与 **`snapshots(entity)` 模型键并集**（确保追踪器加入与重登时能收到无 Morph 模型的隐藏状态）。
   - 公开服务端方法：
     - `setMaterialHidden(LivingEntity, String model, String material, boolean hidden)`
     - `setMaterialsHidden(LivingEntity, String model, Map<String, Boolean> updates)`（原子校验批量提交，上限 64，无变化不广播）
     - `getHiddenMaterials(LivingEntity, String model)`
     - `clearHiddenMaterials(LivingEntity, String model)`
3. **客户端显隐并集与 F8 面板和平共处（`BaseModelInstance` + `ModelConfigManager` + `MaterialVisibility*`）**
   - 有效可见性 = `!liveUserHiddenMaterials.contains(i) && !appliedServerHiddenMaterials.contains(mats[i].name)`。
   - 按索引 `0 .. mats.length - 1` 逐个比对名称集合，天然兼容重复材质名（如 `帯フリル2` `[5]`/`[6]` 同时隐藏/恢复）。
   - 在 `ModelConfigManager` 增加单调 `visibilityRevision()`，避免每帧深拷贝配置；`BaseModelInstance` 维护 `liveUserHiddenMaterials` 并提供 `applyUserMaterialVisibility(int, boolean)` 与 `applyAllUserMaterialsVisible(boolean)`。
   - `MaterialVisibilityGateway` / `DefaultMaterialVisibilityGateway` / `MaterialVisibilityApplicationService` 将 F8 界面中的单击切换、全部显示、反选路由至 `BaseModelInstance`：既保证 F8 实时预览流畅且不把服务端战损隐藏误写入 `model_configs/*.json`，又防止玩家在 F8 点“全部显示”强行揭开服务端隐藏的战损/脱下衣物。
4. **Datapack 规则引擎扩展（`BodyMorphProfiles` + `BodyManipulationApi` + `BodyInteractionApi` + `BodyPullGuides`）**
   - 规则结果从二选一（`set_morph` / `hold_pose`）扩展为三选一，新增 `set_materials`: `{"hide": [...], "show": [...]}`，并支持前提字段 `requires_hidden_materials` 与 `requires_visible_materials`。
   - 统一封装 `rule.isStateChange()`（`change != null || materialChange != null`），更新 `BodyManipulationApi`、`BodyInteractionApi`、`BodyPullGuides` 全部校验点，杜绝权限绕过与空指针，并支持拖拽高亮进度反馈。
   - 回调事件 fact map 保持既有 `morph`/`fromWeight`/`weight` 键兼容，同时补充 `hideMaterials`、`showMaterials`、`materialAction`。
5. **素体体检模块（`PmxUnderlayAnalyzer` + `PmxSemanticSummaryExtractor` + `ModelSemantics`）**
   - 独立可测类 `PmxUnderlayAnalyzer` + 集成到 `PmxSemanticSummaryExtractor`；`ModelSemantics.MaterialSemantic` 新增可选 `Boolean hideSafe`（保留旧 5 参构造器）。

### 3.2 `归家之梦ReSt`（纯 KubeJS，严格 ES5）

1. **`battle_damage.js` 支持 `hideMaterials: true`**
   - 部件可声明 `"hideMorph": "..."` 或 `"hideMaterials": true`（二选一校验，不可同时声明；`hideMaterials: true` 要求 `part.materials` 非空）。
   - `load()`、`hidden()`、`damagePart()`、`commit()`、`restoreMorphs()`、`repairDamaged()`、`repairAll()`、`verify()` 全链路同步 `hiddenMaterials`；`ownedMorphs` 判空保护防止 `StringTag.valueOf(null)`，并新增并行 `ownedHiddenMaterials` 写入 NBT 与 snapshot。
   - Rhino `Map<String, Boolean>` 互操作使用 `java.lang.Boolean.TRUE / FALSE`，并在 `BattleDamageRhinoCheck.java` 补齐实机 Rhino 互操作验证。
2. **`battle_damage.json` 实机示范（`宝改-幽々子`）**
   - 基于真实 PMX 体检结果，为 `宝改-幽々子` 的 **`obi`、`skirt`、`hat`** 开启 `"hideMaterials": true`（零 Morph 实现完全战损消失，支持 `repair` 跳过已损毁项、`reset` 恢复）；**`kimono` 保持 `hideMaterials` 关闭**（仅切破洞，避免暴露 `Y = [13.88, 16.00]` 空心躯干）。
3. **`body_morph_urge.js` 与 `model_semantics.js`**
   - `body_morph_urge.js` 支持 `set_materials` 审批回滚/放行并在 `restoreClothes` 中检查 `ownedHiddenMaterials`；
   - `model_semantics.js` 聚合同名材质 `hideSafe` 并在确定性硬校验中封顶，禁止 LLM 越过几何体检门禁。

---

## 四、验收标准与测试矩阵

| 层级 | 验收项 |
|---|---|
| **`MC-MMD-rust` JUnit (`:common:test`)** | `BodyMorphTransitionApiTest`（材质隐藏增删/64上限/NBT读写/跨维复制/`snapshots`并集/网络编解码）；`BodyMorphProfilesTest`（`set_materials` 规则解析、前提校验、`BodyManipulationApi` 权限拦截、`BodyPullGuides`）；`MaterialVisibilityApplicationServiceTest`（F8 全显/反选/单切不揭开服务端隐藏、不污染磁盘配置）；`PmxUnderlayAnalyzerTest`（合成模型 + 真实东方 PMX 验证：`宝改-幽々子` `obi`/`skirt`/`hat`=`true` 且 `kimono`=`false`，`宝改-早苗` `skirt`/`Sode`=`true` 且 `cloth`=`false`（实测 `Body`/`shitagi` 在 `Y=[14.0,14.8]` 无三角面），`宝改-靈夢` `着物`=`false`，`宝改-妹紅` 躯干=`false`，两版灵梦=`true`）；`PmxSemanticSummaryExtractorTest`（5 套真实 PMX 含 underlay 字段仍 `<= 12,000` UTF-8 字节）。 |
| **`MC-MMD-rust` 构建** | `:forge:remapJar --offline -x :common:buildRustNative` 成功产出 `0.9.24` JAR（零 Rust 重编）。 |
| **`归家之梦ReSt` 自动化验收** | `battle_damage.test.cjs`、`clothes_mending.test.cjs`、`model_semantics.test.cjs`、`body_morph_urge.test.cjs`、`creaturechat_rhino_syntax.test.cjs` 全通过；`BattleDamageRhinoCheck.java` 与安装版 Rhino 编译全通过；严格 Acorn ES5 零报错。 |

---

## 五、已知 Trade-Off 与后续演进

1. **宁可保守也不脱穿帮**：当某件衣服大部分有素体但中心躯干存在 `>= 0.80` PMX 单位的连续空腔（如 `宝改-幽々子` 的 `着物`），体检强制判 `hideSafe = false`，保留战损破洞而不整件隐藏。
2. **协议通道升级 `v5 -> v6`**：确保版本不匹配时不静默错位；要求客户端与服务端同步升级到 `0.9.24`。
3. **合并材质半侧隐藏留待后续**：如 `宝改-早苗` 单材质 `Sode` 同时包含左右袖，本轮按整材质隐藏；若后续需要单脱左/右袖，再引入独立 `hiddenRegions` 裁剪盒，不挤占 `SurfaceCutoutApi` 24 槽破洞预算。
