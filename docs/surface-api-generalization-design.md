# Surface API 通用化：上游原语 → 整合包玩法（设计稿）

战损切口、血迹、污渍、伤口、涂鸦、湿润、雨水、热痕、烟熏、烧蚀、飞片，在 MmdSkin 里其实都是同一件事：**在模型表面某处，按某种形状写入某个量，再在着色器里按某种规则显示**。现在上游把每种玩法单独做成了一套 API、通道和着色器分支。本稿给出通用化方案：MmdSkin 只提供原语，玩法的含义全部由整合包 JSON 声明。

关联文档：`model-semantics-adapter-design.md`（三层架构：识别层 → LLM 转译 → 玩法层）。本稿是其中"MmdSkin 只提供通用原语"这一条在表面效果上的具体落地。

## 1. 现状

源码核对基于 MmdSkin 0.9.49（`93a32927`）。

### 1.1 玩法与 API 对照

| 玩法 | 整合包调用 | 坐标空间 | 存储 | 上游写死的内容 |
|---|---|---|---|---|
| 衣服破口 | `SurfaceCutoutApi.putMaterials`（19 参数版带法线与半厚度） | 静止坐标 | 每材质补丁表 + 静止坐标索引网格（`SurfaceCutoutGrid`，RGBA16，每格 ≤4 个） | 椭球 + 噪声边、边缘带颜色与宽度、薄片切法 |
| 档位切口 | 形态键（UV 移到 `damage-atlas` 透明区） | 模型 UV 形态 | 模型本身 | 无（纯模型数据） |
| 血迹 | `stampMask(CHANNEL_BLOOD, BRUSH_*)` | UV 画布 | 遮罩层 0/1 的 G 通道 | 血色渐变、湿亮边、AA 阈值 |
| 污渍 | `stampMask(CHANNEL_DIRT)`、`setAmbientDirt` / `depositAmbientDirt`（`*` 全身高度带） | UV 画布 | 遮罩层 R；全身污渍是高度带参数 | 泥土色、颗粒噪声、面部跳过 |
| 热痕 | `stampHeat` | UV 画布 | 遮罩层 B，逐帧衰减 | 粉红色调、衰减速度 |
| 烟熏 | `stampMask(CHANNEL_SOOT)` | UV 画布 | 遮罩层 A | 炭灰色、混合比例 |
| 伤口、绷带 | `setDecals` / `setDecalsJson`（每模型 ≤24） | 静止坐标参数 → 烘焙进 UV | 贴花层 4/5 | 5 个样式分支（切口、淤青、烧伤、穿刺、绷带），各带写死的形状与配色 |
| 涂鸦颜料 | `stampPaint`（`BRUSH_PEN` 等） | UV 画布 | 颜料层 2/3（预乘 RGBA） | 硬边阈值 |
| 湿润水膜 | `stampFluid`（op 5） | UV 画布 | 水膜层 6/7，80 tick 衰减 | 光泽噪声、衰减曲线 |
| 雨水遮罩、泼水 | `SurfaceWeatherMaskApi.stroke` / `douse`（每模型 ≤32 笔，水 ≤16 处） | 静止坐标 | uniform 数组 | 雨滴着色、20 秒保持 + 60 秒风干 |
| 烧蚀动画 | `SurfaceErosionApi.defineField` + `set` | 静止坐标 | 到达场 3D 纹理（每体素 4 通道，≤32 个场） | 焦黑 → 红橙 → 亮点的三段渐变、流动噪声、发光 |
| 衣服飞片 | `ClothFragmentApi.emit` | 静止坐标 + 原 UV | CPU 粒子 + 临时网格 | 重力、翻滚、8 tick 淡出 |

### 1.2 UV 画布的层

每个材质一张 512² RGBA8 纹理数组。为了兼容左右半身镜像共用 UV 的模型，每组都按 rest x 正负分左右两层：

| 层 | 组 | 内容 | 本轮状态 |
|---|---|---|---|
| 0 / 1 | 遮罩 | R 污渍、G 血、B 热、A 烟熏 | 只有全身污渍的材质：只分配这 2 层，256²（0.5 MiB） |
| 2 / 3 | 颜料 | 预乘 RGBA | 有内容时才扩到 8 层 |
| 4 / 5 | 贴花 | 伤口、绷带烘焙结果 | 同上 |
| 6 / 7 | 水膜 | 预乘 RGBA，逐帧衰减 | 同上 |

着色器用 `mmdSurfaceCanvasFlags` 的 1 / 2 / 4 / 8 四个位决定采样哪几组。

### 1.3 问题

- **每种玩法一套 API**：切口、烧蚀、雨水、画布各自管理存储、同步、uniform 和着色器宏。新增一种效果（比如结冰、魔法纹）要在上游加一套新代码。
- **含义写死在上游**：通道 R/G/B/A 被固定成污渍、血、热、烟熏；贴花样式和配色写死在 `surface_canvas_stamp.frag.glsl`；血和污渍的配色写死在 `surface_canvas.glsl`。整合包想改血色都得改 MmdSkin。
- **显存**：本轮之前 HUD 是 Canvas 85 张、188 MB，主要来自"全身污渍给所有材质分配 8 层"。0.9.47–0.9.49 已改为按内容分配，并把只有污渍的画布降到 256²，预估降到 50 MB 以内。剩余的浪费主要有两块：非镜像材质也分左右两层；贴花占用 2 整层。

## 2. 原则

1. **MmdSkin 只提供原语**：静止坐标场、UV 画布、形状、混合方式、渐变色带、噪声、衰减、粒子网格。源码里不出现"血""污渍""切口""伤口"等任何玩法概念。
2. **玩法含义全部由整合包 JSON 声明**：通道名、类型、配色、混合方式、衰减方式、形状参数。
3. **两种坐标空间各司其职**，不强行合并（见 3.1）。
4. **旧 API 保留**：作为注册表里的预置通道继续可用，整合包按自己的节奏迁移。

## 3. 目标架构

### 3.1 两种坐标空间

| | 静止坐标场 | UV 画布 |
|---|---|---|
| 适合 | 平滑、贴合布面、跨材质的大范围量：切口、烧蚀到达时间、湿润、热、雨水 | 高频细节：颜料、贴花细节、污渍颗粒、血迹边缘 |
| 分辨率 | 按体素或解析形状，与 UV 无关 | 512² 起，受 UV 密度限制（皮肤约 32–39 像素 / PMX 单位） |
| 优点 | 不受档位 UV 形态和镜像 UV 影响；可以跨材质连续（一个洞同时切开衣服和里衬） | 细节精度高，缝合线、涂鸦这类可以画得很细 |
| 存储 | 每模型一份 | 每材质一份（目标：每模型一张图集，见 4.3） |

**为什么不把静止坐标场全部并进 UV 画布**：
- **档位形态会移动 UV**：战损档位把顶点 UV 移进 `damage-atlas` 的透明区，画在 UV 上的切口会跟着漂移、拉伸。
- **左右镜像共用 UV**：很多模型左右袖、左右腿共用同一块 UV。只打左袖，右袖同位置也会出现破洞。现在画布靠"按 rest x 分左右两层"规避，这正是层数翻倍的原因。
- **跨材质连续**：一个洞要同时切开外层和里衬、外侧和内侧材质，静止坐标天然连续，UV 却是各材质各自独立的。
- **薄片切法依赖法线**：切口只切法线方向 ±half 的那一层布，这个计算只能在静止坐标里做。

### 3.2 静止坐标场 API（统一切口、烧蚀、雨水、湿润、热）

```
SurfaceFieldApi.register(channelId, FieldSpec)        // 启动时，由整合包注册表驱动
SurfaceFieldApi.putShape(entity, model, channelId, key, Shape)   // 解析形状：椭球/胶囊/球，可带法线薄片
SurfaceFieldApi.putVolume(entity, model, channelId, fieldId, Volume) // 体素场：到达时间、湿度等
SurfaceFieldApi.setState(entity, model, channelId, key, float[] params, long startTick, float[] rates)
SurfaceFieldApi.clear(entity, model, channelId, key|null)
```

- 存储统一用现在的**静止坐标索引网格**：每格 ≤4 个形状编号，形状参数存在 RGBA32F 表里。切口、雨水、泼水、热都换成这一套，省掉各自独立的 uniform 数组。
- 体素场沿用 `SurfaceErosionApi` 的 3D 纹理和 4 通道到达时间。
- `FieldSpec.effect` 决定着色器怎么用这个场：`discard`（切口）、`tint`（湿润变暗、热变红）、`edgeBand`（烧蚀边缘）、`gloss`（雨水光泽）。

### 3.3 UV 画布 API（颜料、贴花细节、颗粒）

```
SurfaceCanvasApi.stamp(entity, model, material, channelId, Shape, strength, rgb, seed)
SurfaceCanvasApi.erase(entity, model, material, channelMask, Shape, strength)
SurfaceCanvasApi.band(entity, model, channelId, yMin, yMax, amount, seed)   // 现在的全身污渍
```

- 存储层按注册表**动态打包**：标量通道 4 个一组装进一层 RGBA，彩色通道单独占一层（预乘 RGBA）。
- 层数只按实际出现的通道分配（本轮的"按内容分配"推广到所有通道）。

### 3.4 通道注册表（整合包 JSON）

示例：`kubejs/config/surface_channels.json`，启动时下发到 MmdSkin。

```json
{
  "blood":  {"space": "uv", "type": "scalar", "blend": "max",
             "palette": [[0.0, "#8a0a12"], [0.95, "#3d0408"]], "noise": {"freq": 28, "amp": 0.2},
             "rim": {"width": 0.14, "darken": 0.28}, "decay": null, "skip": ["facial"]},
  "dirt":   {"space": "uv", "type": "scalar", "blend": "add", "palette": [[0, "#56452e"]],
             "noise": {"freq": 38, "amp": 0.14}, "skip": ["facial", "hair"]},
  "heat":   {"space": "field", "type": "scalar", "effect": "tint", "palette": [[0, "#ff7a75"]], "decay": {"perTick": 0.008}},
  "paint":  {"space": "uv", "type": "color", "blend": "over", "edge": "hard"},
  "wet":    {"space": "field", "type": "scalar", "effect": "gloss", "decay": {"holdTicks": 400, "fadeTicks": 1200}},
  "cutout": {"space": "field", "type": "shape", "effect": "discard", "edgeBand": true},
  "burn":   {"space": "field", "type": "volume", "effect": "edgeBand",
             "palette": [[0, "#180806"], [0.6, "#ef2a10"], [1, "#ffe9a6"]], "flow": 3.8, "glow": 0.94}
}
```

| 字段 | 取值 | 说明 |
|---|---|---|
| `space` | `uv` / `field` | 存储空间 |
| `type` | `scalar` / `color` / `shape` / `volume` | 标量 4 个打包一层；彩色单独一层；形状进索引网格；体素进 3D 纹理 |
| `blend` | `add` / `max` / `over` / `multiply` / `subtract` | 盖印时的混合方式，对应 GL 混合函数 |
| `palette` | 渐变色带 `[位置, 颜色]` | 着色器按通道值查色带，≤4 个色标 |
| `noise` | `freq`、`amp` | 静止坐标噪声扰动边缘 |
| `decay` | `perTick` / `holdTicks + fadeTicks` / `null` | 在 GPU 上衰减，或定时清除 |
| `skip` | `facial` / `hair` / 材质名 | 不给这些材质分配画布 |
| `effect` | `discard` / `tint` / `edgeBand` / `gloss` | 只用于 field |

上游不认识这些名字。`blood`、`dirt` 只是整合包自己起的字符串。

### 3.5 形状原语（替代写死的贴花分支）

| 形状 | 参数 | 现在对应的写死分支 |
|---|---|---|
| `segment` | 两端点、半宽、两端渐细 | 切口 DECAL_CUT、血痕流淌（本轮 BRUSH_SOFT 线段） |
| `disc` | 中心、半径、软边 | 穿刺 DECAL_PUNCTURE、淤青 DECAL_BRUISE |
| `ring` | 内外半径 | 烧伤 DECAL_BURN 的焦边 |
| `roundRect` | 半尺寸、圆角、旋转 | 绷带 DECAL_BANDAGE |
| `ellipsoid` | 三轴半径、可选法线薄片 | 衣服切口 |

所有形状都有公共修饰参数：`jagged`（噪声边幅度）、`seed`、`core/rim` 两段的颜色或通道值、`opacity`。

整合包的"伤口样式"变成**形状 + 修饰参数的组合**。比如切口 = `segment` + 深红核心 + 浅红外沿 + 轻噪声边；绷带 = `roundRect` + 米白 + 织纹噪声。这些组合写在 `battle_damage.json` 里，上游只执行。

### 3.6 着色器

两种做法：

| 做法 | 优点 | 缺点 |
|---|---|---|
| A. 统一参数化分支（推荐先做） | 一份着色器；通道按 `channelCount × {palette, blend, noise}` 的 uniform 数组循环 | 循环次数受上限约束（标量 ≤8、彩色 ≤4、形状/体素各 1 组） |
| B. 由注册表生成 GLSL | 每个通道一个专用分支，无多余开销 | 注册表一变就要重新编译着色器；Iris 光影包补丁要跟着变 |

先做 A，开销上限固定；等通道数确实超出上限再考虑 B。形状原语用 `switch(shapeKind)` 统一分支，最多 5 个 case，代替现在的 5 个贴花专用分支。

## 4. 显存扁平化

| # | 措施 | 状态 | 预估效果 |
|---|---|---|---|
| 1 | 按内容分配层数；只有污渍时只要 2 层 256²；面部和头发跳过全身污渍 | 已做（0.9.47–0.9.49） | 188 MB → 约 50 MB 以内（HUD 实测待确认） |
| 2 | 左右两层只给镜像 UV 材质：加载时检测 UV 是否被 rest x>0 和 x<0 的三角形共用，非镜像材质每组只要 1 层 | 已做（0.9.50，`4520ae99`） | 非镜像材质画布再减半 |
| 3 | 伤口、绷带改为着色器实时计算：用静止坐标索引网格（或 24 个以内的 uniform），在片元里按形状原语画出来，不再烘焙进第 4/5 层 | 已做（0.9.50，`4520ae99`，用每材质 24 个 uniform） | 每张满层画布省 2/8；改伤口不用再重画画布 |
| 4 | 按模型合并图集：一个模型一张 2048² 图集，只给盖印过的 UV 区域分配 64² 图块，用间接表映射 | 待做 | 一般战斗只碰到几个部位，预计每模型 ≤4 MiB；纹理数从几十张降到 1 张，绑定次数同步下降 |
| 5 | 通道打包：标量通道 4 个一层，按注册表实际用到的通道动态排布 | 待做（随注册表） | 没用到烟熏、热的整合包就不分配这两个通道 |

措施 4 的代价：盖印时要先查、再分配图块；跨图块的笔画要拆开盖。片元着色器多一次间接表查找，代价是 1 次 `texelFetch`。

### 4.1 第 1 步实现记录（MmdSkin 0.9.50）

- 画布层改为 3 组：遮罩、颜料、水膜（贴花不再占层）。满层画布从 8 层降到 6 层，非镜像材质降到 3 层；只有贴花的材质不再分配画布。
- 镜像检测：每个模型第一次绘制时读一次静止坐标、UV 和索引，把 UV 划成 128² 格子，记录每格被左（x<-0.08）右（x>0.08）哪一侧的三角形碰到；两侧都碰到的格子足够多（≥4 且 ≥2%）的材质才保留左右两层。检测失败时一律保留两层（旧行为）。
- 着色器标志：16 = 单层布局（没有这一位就是旧的左右两层）；缝补引导的 canvasMask 用 32 表示单层。
- 贴花：卡通和 Iris 两条材质着色器从每材质最多 24 组 uniform（每组 3 个 vec4）按静止坐标实时画出 5 种样式，公式与原来烘焙用的相同，按原顺序叠加。贴花改在静止坐标里算，镜像那半边天然不会出现。没有贴花 uniform 的程序会去掉贴花标志，避免画出上一个材质的贴花。
- 测试：MmdSkin 429 个通过；新增镜像检测、单层与双层取层、着色器贴花（穿刺、绷带、无标志、无贴花、镜像侧不显示）的 GL 测试。
- 风险：Iris 材质程序多了 72 个 vec4 的片元 uniform（加上切口回退数组约 170 个）。主流独显上限是 1024 个 vec4 以上，低端核显若编译失败，需要再把贴花改走索引网格纹理。
- 发现的问题：燃烧蔓延期间整合包每 tick 重新提交破口，MmdSkin 会重建该模型所有相关材质的切口网格（约 20 次/秒）。第 2 步的“形状带起始时间与速率、着色器按时间插值”可以消除这部分开销，余焰发光也应放在那里做。

### 4.2 第 2 步实现记录（MmdSkin 0.9.51，`7b3caf7b`）

- `com.shiroha.mmdskin.surface.SurfaceChannels`：每个通道 = 存储（线上位、层组 MASK/PAINT/WET、RGBA 分量、是否持久）+ 外观（通用混合原语：1 颗粒着色、2 混合、3 轮廓，带颜色、噪声频率、阈值、边缘、覆盖参数）。另有 5 个贴花样式的配色表。
- 预置通道 `legacy.dirt/heat/soot/blood/paint/wet` 和 `legacy.cut/bruise/burn/puncture/bandage`，数值与 0.9.50 着色器里写死的完全相同；应用顺序也相同（污渍、热、烟熏、血）。
- 着色器：遮罩通道改为按注册表循环（最多 4 个，每个 4 个 vec4），贴花颜色来自 15 个 vec4 的配色表。卡通和 Iris 两条路径共用；按注册表版本每个程序只上传一次。
- Java：盖印、清除、客户端内容标志、缝补引导都按注册表查位和分量，不再写死 15/16。线上笔画格式、存档、公开 API 不变；服务端的体素网格还写死着位（第 4 步一起改）。
- 验收：GL 测试把同一张画布和 5 个贴花分别用 0.9.50 着色器（测试资源 `golden/`）和新着色器画出，6 种标志组合 × 面部/非面部，最大通道差 ≤2；把血色改 0.06 会被测出（差 14）。MmdSkin 433 个测试通过。
- 还没做：`register` 仍是内部方法，整合包 JSON（第 3 步）；贴花样式的形状阈值仍在着色器里，第 3 步换成形状原语。

## 4.3 表面效果分工：MmdSkin 着色器与 Photon

整合包已有 Photon（1.1.17，按摩、风切、弹幕已在 KubeJS 里用 `ParticleEmitter`）。表面效果按“是否贴在网格上”分两类：

| 类 | 例子 | 归属 | 原因 |
|---|---|---|---|
| 贴着布面、跟着蒙皮变形 | 破口边缘的余焰发光和流动火纹、焦黑推进、湿润反光、血迹渗开 | MmdSkin 着色器（静止坐标场 + 时间插值） | 必须逐片元贴合网格，跟随骨骼和物理；粒子做不到不穿模 |
| 离开布面的体积/粒子 | 火苗、火星、黑烟、灰烬、湿衣服冒的水汽、血滴飞溅、布屑之外的碎片 | Photon | 已有成熟的发射器、材质、曲线、混合，不必在 MmdSkin 重写 |

衔接需要 MmdSkin 提供一个上游原语（不含玩法含义）：

```
SurfacePointApi.worldPoint(entity, model, restX, restY, restZ) -> Optional<(position, normal)>   // 客户端，当前帧
SurfacePointApi.samples(entity, model, material, count, seed) -> 表面随机点（静止坐标），供发射器均匀取点
```

实现：取离静止坐标点最近的顶点（或三角形重心插值），用它的骨骼权重和当前骨骼矩阵在 CPU 上蒙皮一个点；物理布料顶点用 GPU 回读的上一帧位置。每帧每个发射点一次，代价可忽略。

整合包用法（以燃烧为例）：服务端给出起火点和蔓延参数 → MmdSkin 着色器画焦黑推进和余焰边 → 客户端每隔几 tick 在蔓延前沿附近取几个静止坐标点，经 `worldPoint` 换成世界坐标和法线，交给 Photon 发射火苗/火星/烟（沿法线喷出）。熄火后着色器保留焦痕，Photon 发射器停止。

**已实现（MmdSkin 0.9.52 `d8b51b31` + ReSt）**：
- `SurfaceCutoutApi.animate(entity, model, key, growFrom, growTicks, coolTicks, glowLow, glowHigh, glow)`：破口在着色器里按时间从 growFrom 倍长到原大小（缓出），边缘噪声固定在布上，所以是沿同一条参差轮廓推进；生长期间边缘带变宽并有流动的余焰（写入与烧蚀相同的发光输出，卡通和光影都有），之后 coolTicks 内冷却成焦黑。补丁列表和索引网格在播放期间不变。只有网格路径播放，24 洞回退直接显示最终大小。
- `SurfacePointApi.worldPoints(entity, model, rest[], restNormals[])`：静止坐标点 → 当前帧世界坐标和法线（最近三角形重心插值，法线提示优先选朝向一致的那层布），在 AFTER_ENTITIES 之后调用。
- 整合包：`battle_damage.js` 每次火伤只 put 一次最终大小并 animate；每 tick 在当前大小的边缘（破口所在布面平面内）取 4 个点，经 `worldPoints` 交给 `battle_damage_fire_photon.js`（火苗、火星、烟三个 Photon 发射器，沿前沿轮换位置，热度降低时变稀）。旧版 MmdSkin 自动退回每 tick 重画。参数在 `erosion.spread.flames`。

好处：MmdSkin 只多一个通用的“表面点 → 世界”接口；火焰外观的大部分调参（颜色曲线、粒子寿命、烟的浓度）在 Photon 的 fx 资源里改，不用重编 MmdSkin。待定：Photon 发射器是每次新建还是按实体常驻、跟随骨骼（Photon 支持挂到实体上，需要确认能否每帧改发射位置）。

## 5. 兼容与迁移

### 5.1 旧 API 保留为预置通道

| 旧 API | 映射到 |
|---|---|
| `stampMask(CHANNEL_DIRT/BLOOD/SOOT)` | 预置 uv 通道 `legacy.dirt` / `legacy.blood` / `legacy.soot` |
| `stampHeat` | 预置 field 通道 `legacy.heat` |
| `stampPaint` / `stampFluid` | 预置 `legacy.paint` / `legacy.wet` |
| `setDecals` / `setDecalsJson` | 预置的 5 个形状组合，参数与现在的着色器公式一致 |
| `SurfaceCutoutApi.put*` | 预置 field 通道 `legacy.cutout` |
| `SurfaceErosionApi.*` | 预置 volume 通道 `legacy.erosion` |
| `SurfaceWeatherMaskApi.*` | 预置 field 通道 `legacy.rain` / `legacy.water` |

整合包注册了同名通道时，以整合包为准；没注册时，预置通道的视觉与现在完全一致。

### 5.2 迁移步骤（每步单独可上线）

| 步 | 内容 | 验收 |
|---|---|---|
| 1（已做，0.9.50） | 措施 2、3：镜像检测、贴花实时计算 | HUD 显存下降；伤口视觉与 0.9.49 一致（待进游戏确认） |
| 2（已做，0.9.51） | 上游内部引入通道注册表，旧 API 全部改走预置通道；整合包无需改动 | 全部现有测试通过；画面逐像素与上一版一致（GL 测试） |
| 3 | 开放 `surface_channels.json`；整合包先把血、污渍配色和伤口样式移到 JSON | 改 JSON 就能改血色和伤口形状，不必重新编译 MmdSkin |
| 4 | 静止坐标场统一：切口、雨水、泼水、热改走索引网格 | 光影包下雨水和切口仍正常；uniform 数组删除 |
| 5 | 按模型合并图集（措施 4） | 纹理数和显存达到预估；旧画布快照可读 |
| 6 | 删除旧常量的写死含义，只保留兼容映射 | 上游源码里不再有玩法名词 |

### 5.3 与三层架构的衔接

- **识别层（MmdSkin）**：本稿的场、画布、形状、注册表执行器都属于这一层，不涉及玩法。
- **转译与适配层（整合包）**：`surface_channels.json` 和 `battle_damage.json` 的伤口样式组合，与衣物语义一样放在整合包。模型语义里的材质角色（`skin_base`、`garment`、`hair`）可以直接作为通道 `skip` / `only` 的筛选条件，取代现在按 `faceShading`、`isAlphaHair` 写死的判断。
- **玩法层（脚本）**：只调用 `stamp(channelId, shape)` 和 `putShape(channelId, shape)`，不再碰 `CHANNEL_*`、`DECAL_*` 常量。
- 两份设计稿的迁移可以交错进行。本稿第 2 步（上游内部注册表）不依赖语义层，可以先做。

## 6. 性能预算与风险

### 6.1 预算

| 项目 | 上限 | 依据 |
|---|---|---|
| 每个片元的通道循环 | 标量 ≤8、彩色 ≤4 | 现在固定 4 个标量 + 颜料 + 贴花 + 水膜，基本持平 |
| 形状网格每格 | ≤4 个形状 | 与现有切口网格相同，开销与形状总数无关 |
| 采样器单元 | 画布图集 1 + 间接表 1 + 场网格 2 + 体素 1 = 5 个 | 现在：画布 1、切口网格 2、烧蚀 1、雨水 0（uniform）= 4 个 |
| 盖印 | 每笔 1 次绘制 | 与现在相同；跨图块时 ≤4 次 |

### 6.2 风险

| 风险 | 说明 | 对策 |
|---|---|---|
| Iris 光影包采样器单元 | 光影包本身占用大量单元。现在切口和烧蚀已经在找空闲单元，找不到就退回 24 洞 uniform 循环 | 新增的间接表和体素场沿用"找空闲单元，找不到就降级"的做法；降级时贴花回退为烘焙 |
| 着色器分支数 | 参数化循环和 `switch` 在低端显卡上可能拖慢片元 | 上限固定；`mmdSurfaceCanvasFlags == 0` 时整段跳过（现在已经这么做） |
| 旧存档画布快照 | `SurfaceCanvasSavedData` 存的是笔画回放（`m`、`c`、`b`、`op`…），`c` 是旧通道位 | 读档时把旧 `c` 位映射到 `legacy.*` 通道；新格式加版本号，旧客户端遇到新版本就全量重建 |
| 注册表不一致 | 服务端和客户端的 `surface_channels.json` 不同 | 登录时由服务端下发注册表及其哈希；不一致时以服务端为准 |
| 图集碎片 | 长时间战斗后图块越来越碎 | 缝补或清洗后回收图块；碎片超过阈值时在空闲帧整理 |
| 视觉回归 | 统一公式后与旧着色器有细微差别 | 第 2 步用 GL 测试逐像素对比 24 洞、贴花、血迹的现有场景 |
