# 战损（衣物破损）完成度审查：ReSt `79761c3c` / MmdSkin 0.9.46

审查对象：`归家之梦ReSt` 的 `kubejs/{server_scripts/cchat/actions,client_scripts,startup_scripts}/battle_damage*.js`、`kubejs/config/battle_damage*.json`、`kubejs/tests/battle_damage.test.cjs`、`tools/build_damage_{surface,erosion}.cjs`，以及 `MC-MMD-rust` 中的 `SurfaceCutout*`、`ClothFragment*`、`SurfaceErosion*`。对照文档为 `docs/battle-damage-stages-and-cutouts.md` 与 `docs/battle-damage-v2-design.md`。

本次为静态审查：只读代码、提交记录、配置与日志，未运行 node 测试或 Gradle 构建，也未进游戏实测。

## 版本与部署

| 项 | 状态 |
| --- | --- |
| MmdSkin | 分支 `feat/material-hide-and-underlay-check`，HEAD `072dcd53`（12-10 08:03），`forkVersion = 0.9.46` |
| ReSt | 同名分支，HEAD `79761c3c`（12-10 08:07，Add client-first contact fire erosion for Reimu） |
| 部署件 | `mods/mmdskin-forge-1.0.5-1.20.1-HCDRS_0.9.46-windows-x64.jar` 与 `forge/build/libs` 同名件 SHA-256 一致（`1ae3d60c47b5ba61…`），`mods_lock.json` 的 `source_commit` 为 `072dcd53` |
| 未提交改动 | 两仓库战损相关文件均无修改 |
| 运行日志 | `logs/latest.log` 停在 12-10 01:40，早于 0.9.45/0.9.46 与烧蚀提交；当前组合尚未在本实例启动过 |

## 完成度

| 设计项 | 状态 | 说明 |
| --- | --- | --- |
| 部件档位、回差 0.06、`forceStage`/`clearForcedStage`、升档回收破洞 | 完成 | r18 拆分 21 个形态；ver3.00、幽々子仍走整身档位 |
| 静止坐标索引网格切口、去上限、破口贴布面（holeFormat 3） | 完成 | MmdSkin 0.9.29 / 0.9.30 / 0.9.40 |
| P1 耐久：衣料 × 类型系数、`slashItemTags`、`snag` | 完成 | 配置在 `wear` 块 |
| P1 面积：`areaCurve`、`growNearest`、`extraTear`、耐久记在破口上 | 完成 | |
| P1 整体磨损色 | 未做 | 需 MmdSkin 按材质磨损参数 |
| P2 断布补片（`detach`） | 完成 | 缝补后补片清除 |
| P2 原 UV 飞片（`fragments.immediate`） | 完成（仅 r18） | 领巾、左右袖、红外裙 |
| P2 持续烧蚀（`erosion`） | 原型 | 仅 r18 鞋与红外裙；只认 `hot_floor` 与 `lava` |
| P2 斩击方向、贯穿出口、爆炸烟熏、接缝开线、流苏碎边、勾丝只落下半身 | 未做 | 现有为斩击第二刀、`penetrateTo` 扣内层耐久 |
| P2 多色魔法边、灰烬、软体掉落 | 未做 | `erosion.edges` 只有 `fire` |
| P3 通用衣物、附魔、护甲遮挡 | 暂缓（按计划） | 仍用 `LivingDamageEvent` |
| P4 多模型工具链 | 未做 | 无 `tools/build_damage_profile.cjs`；约 60 个模型配置 3 个 |

`battle_damage.test.cjs` 共 95 个测试，覆盖上表“完成”各项；烧蚀 2 例（单鞋点火与入水、岩浆点燃裙摆至隐藏）。

## 问题

1. **余火在身体上开普通火洞。** `damage()`（约第 2321 行）只在 `entry.burning` 非空时吞掉 `on_fire`。离开岩浆后接触消失、`burning` 被删除，NPC 剩余的着火时间里每次 `on_fire` 都按 `fire` 样式走射线开洞。设计稿要求“后续着火扣血增加已有燃烧强度”。建议：部件已有 `row.erosion` 且 NPC 着火时，把 `on_fire` 并入烧蚀进度或只扣耐久，不开新洞。
2. **`in_fire` / `on_fire` 不点火。** `ignite()` 只接受 `hot_floor` 与 `lava`，设计表中“火焰”一行未实现。
3. **烧蚀不能被玩家修复。** `mendPart` 上限为 `maxDurability - erosion.wear`，针线缝补恢复不了烧蚀；只有开发命令 `repair`/`reset` 会删除 `row.erosion`。烧蚀随衣物物品携带，生存中烧焦的裙摆会一直保留。需要决定：缝补可补、换新衣物才能恢复，还是保持现状。
4. **湿润只认 `isInWater()`。** 未接入 `restSurfaceWater`（雨、泼水），“湿衣服耐火”未实现。
5. **MmdSkin 烧蚀无单元测试。** `SurfaceErosionApi`、`SurfaceErosionUniforms` 在 `common/src/test` 下无测试，只靠 ReSt 的 2 个 node 用例。`EntityOutlineMask` 与 `toon_outline_body.frag.glsl` 中无直接烧蚀引用，描边是否跟随裁切需进游戏确认。
6. **数值与文档不一致。**
   - 设计目标外层衣服 10–20 次普通命中才坏；记录的实测为斩击 6 伤 7 下。
   - 设计表棉布斩击系数 1.0，`battle_damage.json` 中为 0.8。
   - `battle-damage-stages-and-cutouts.md` 实现记录第 4 条“实测：待做”未更新；“风险”中“光影包每个材质只显示前 24 个洞”已在 0.9.30 解决。
7. **零碎。** MmdSkin 有未纳入版本库的 `ClothContactRegionTest`、`ClothFrameBudgetTest`、`ToonShaderSourceTest` 与 `docs/pmx-pbr.md`，与战损无关，应提交或删除。

## 待办

本轮只修问题 1，补对应用例：离开岩浆后继续着火，不新增破洞。修完用当前整合包启动一次，冒烟普通命中、裙摆入岩浆后出岸、入水熄火。

问题 2–7 本轮不做，留作记录。下一步审查伤口与血污的表现。
