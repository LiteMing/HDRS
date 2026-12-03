# 风切 Photon 尾迹：KJS 接入与 Photon 帧级采样

风切 profile 适配玩家模型 `HCDRS/「博丽灵梦」/main`。2026-11-18 新增灵梦女武神与魔理沙速度型两套 profile，共用下面的原生 Photon 路径；配置见 `kubejs/config/valkyrie_trails.json`，当前角色绑定、原生组件和验证范围见 [装备说明](valkyrie-flight-gear.md)。原风切参数保留。2026-11-23 为解决尾迹起始点按20Hz跳动的问题，Photon基准仓库新增公开帧采样 API，活动 Forge JAR SHA256为
`20a6c31590dda1153f26614b954daa2cd4bb4bf68103ef646290b60bbe09ad6e`。
OYSM保持原0.6.1；Photon只在原生 `TrailEmitter` / `TrailParticle` 上新增公开帧采样方法，没有新增发射器类型或额外挂钩，人物原生模型资产保持不变。

2026-11-22：装备与模型匹配时，继续从翼尖、浮游装甲或喷口取样。其他 YSM 模型和跨角色装备使用一个虚拟挂点：以模型 `Root` 枢轴为原点，沿局部后方（+Z）偏移 20 个模型单位，即缩放前 1.25 格。每个渲染帧取 Root 及其父骨的最终变换，因此挂点跟随滑翔、侧倾和模型缩放。没有命名 Root 时依次选 AllBody、唯一顶层骨、模型渲染原点；只有原版皮肤或模型尚不可用时才用玩家位置和朝向。距离可在 `windcut_trails.json` 的 `fallbackRearDistance` 调整。风切、灵梦女武神和魔理沙速度型沿用各自的滑翔／推进配色、宽度和寿命；换模型时旧条带原地淡出。只改脚本或配置时执行客户端 `/kubejs reload client_scripts` 即可。

2026-12-03，`windcut_trails.json` 通过 `pmxDefaults.bones` 按顺序匹配常见 PMX 骨骼，优先取 `腰`，其次尝试 `下半身`、`上半身` 等。脚本优先复用上次匹配成功的通用骨名，每帧读取当前姿态。特殊模型可以在 `pmxAnchors` 添加 `model`、`bone` 和 `offset`，按完整模型 ID 优先使用指定骨骼和偏移。PMX 主模型可用目录 ID，变体用各自的独立 ID。默认和按模型配置的偏移都使用 MMDskin 运行时的骨骼局部模型单位。

脚本在 Forge `AFTER_ENTITIES` 为本地滑翔玩家查询 MMDskin 0.6.0 的 `PlayerBoneAttachmentApi.findWorldTransform`。该帧矩阵已经包含整模的滑翔俯身、朝向、侧倾、平移和缩放。局部偏移随同矩阵映射到世界坐标，作为 Photon 新采样点。当前帧没有有效的 PMX 骨骼矩阵时，已有玩家渲染回调负责通用尾迹，否则从玩家包围盒中部按视线向后取点。后一种起点仅使用玩家位置和视线。客户端日志 `[Windcut PMX]` 记录实际选中的骨骼和回退。

`windcut_trails.json` 的 `fallbackInset` 让 PMX 默认骨骼、YSM 通用骨骼和原版回退沿各自的后方轴向身体收近。当前值为半个世界方块，按当前渲染缩放换算。后移距离不足半格时收至挂点平面。

## 2026-11-23 Photon 渲染帧采样

- Photon 基准仓库 `D:\IdeaProjects\Photon` 在已注册的 `TrailEmitter` 和 `TrailParticle` 上新增 `sampleHead(float partialTicks)`。它在渲染线程按 `minVertexDistance` 追加原生历史节点并重建原生 Catmull–Rom 曲线，不推进寿命、不调用 tick、不引入新的 emitter 类型。
- `client_scripts/windcut_photon_trails.js` 在每次人物渲染后更新翼尖 Transform，再调用 `emitter.sampleHead(partial)`。同一客户端 tick 内的多次渲染可以写入多个历史节点，解决尾迹起始点只按20Hz更新的问题。寿命衰减仍由 Photon tick 管理。
- 活动文件 `mods/[光子] photon-forge-1.20.1-1.1.17.jar` 的 SHA256 为 `20A6C31590DDA1153F26614B954DAA2CD4BB4BF68103EF646290B60BBE09AD6E`。替换前文件已移入 `mods/backup/[光子] photon-forge-1.20.1-1.1.17.jar.20261123-185337.bak`，SHA256 为 `3BD09A759744E9E3B3E7315EAAFA9DCD27945EF13331148E8B8169950560E5FB`。
- `python tests/spirit/run-trails.py` 使用安装依赖通过 72 项 Photon/Rhino/历史回归，并复现 SRG 坐标回归。测试不启动 Minecraft 或执行 GPU，因此不能替代实际高刷新率、光影和性能验收。

## 崩溃与撤回

`crash-2026-11-17_23.16.16-client.txt` 的根因是 `not registered class ...BoneTrailEmitter`。
LDLib的 `FXObject` 构造时按实际class查 `LDLRegisterClient` 类型信息；新增派生类不具备此注册。
上一轮矩阵/链接检查没有实际构造发射器，遗漏了这条约束，不能作为构造安全证明。

本轮没有给派生类补注册，而是撤回全部8个Java源文件、2个Java测试、增量构建工具及新增compileOnly依赖。
保留Photon仓库原有的6份dirty构建配置，不整仓reset。崩溃版JAR移入 `mods/backup`，原始JAR逐字节恢复。
历史回执 `windcut_photon_deployment.json` 标记withdrawn，当前见 `windcut_photon_script_deployment.json`。

随后启动报错 `windcut_photon_events.js#26: java.lang.Class is not allowed by class filter`，
原因是资源监听注册错误地使用了KubeJS禁止的反射类型。已删除整段反射/接口代理，改用已有的
`ClientEvents.highPriorityAssets` 事件。没有放宽类过滤；当时尚未修改Photon/OYSM。后续为解决20Hz起始点新增的Photon帧采样API见下文。

`crash-2026-11-17_23.51.56-client.txt` 的启动脚本已无错误，但滑翔采样时出现
`FieldAndMethods.getDefaultValue → ScriptRuntime.add` 空指针。实际SRG的Vec3坐标字段和方法都映射为
`x/y/z`；Rhino的同名字段/方法对象以原字段名索引，映射后数值读取落到未绑定接收者的模板。
已将相机和翼尖坐标求和改为明确的 `x()/y()/z()` 调用，不改Rhino或过滤器。
前轮named环境的相机夹具是JOML Vector3f，未覆盖此生产映射问题；新增独立SRG JVM回归，
直接加载安装Minecraft和Rhino内置映射，先复现原栈，再执行部署脚本的坐标表达式验证三轴世界坐标。

2026-11-18 00:03日志确认：`Cannot find function position in object ...Transform` 后尾迹被停用。
根因是实际Photon同时提供 `transform` 字段和 `transform()` 方法，Rhino的同名对象不能继续当字段链调用。
已改为 `emitter.transform().position(...)`，新建和持续更新均使用该调用。测试补齐真实同名成员形状，
并直接对实际Photon发射器复现旧链失败，再执行部署脚本的修复行验证坐标更新。
用户重载后确认尾迹出现，但光影下仅见透明线条；此前renderer的Bloom未开启，材质使用普通透明混合。
现启用原Photon `renderer.setBloomEffect(true)`、白色Bloom乘色、`SRC_ALPHA / ONE` 颜色混合，
alpha通道仍保留原规则；滑翔/推进alpha改为0.9/1。用户确认无光影的发光/泛光已出现，
但Helian下尾迹只有以水面为背景时隐约可见，其他背景全透明。不能把原Photon的Bloom开关视为任意光影包兼容保证。

### Helian粒子通道与原生平滑（2026-11-18）

对照安装Photon/Oculus字节码与Helian包源码：Photon的Bloom粒子着色器只有颜色、Bloom两个输出，
`TrailConfig.RenderType.prepareStatus()`启用Bloom时绕开 `GameRenderer.getParticleShader()`；
其输入FBO钩到地形颜色缓冲。Helian的 `gbuffers_textured`、`gbuffers_water` 均为 `DRAWBUFFERS:012`，
分别保存albedo、法线和打包材质数据，再由后续pass读取深度与材质合成。旧条带还关闭了深度写入。
这构成渲染契约不匹配，能解释随背景/水面层变化的可见性；尚未作GPU捕帧，不能把所有表象都认定为同一原因。

现在使用两个原生配置：无光影使用满亮加法软纹理、Translucent层、不写深度；有光影关闭Photon自身Bloom，
让其原有TextureMaterial保留Oculus选出的粒子着色器，并使用实体绘制后的Translucent粒子pass，
使 `RenderLivingEvent.Post` 本帧采样的翼尖位置能在同帧参与尾迹绘制。光影配置仍启用深度写入。安装Oculus `ExtendedShader.apply()` 会绑定该程序自己的before/after-translucent FBO，
因此最终绘制使用光影包的输出格式。固定灯光仍为原生15/15。这里的Opaque是Photon的阶段选择，
不是替换成不透明贴图；但Helian的粒子alpha裁剪/混合规则仍会改变软边表现，且写深度可能影响后绘透明表面。
开启光影时泛光由光影包决定，满亮灯光不等于材质emissive；尚未承诺Helian中有泛光。
用户随后确认Helian下尾迹已可见并给出截图；阴影、不同背景和多人场景尚未逐项验收。
无光影出现全黑屏的回执后，把 `vanillaBloom` 默认设为false，停止风切调用Photon全屏合成，
保留原生15/15灯光和SRC_ALPHA/ONE软纹理。用户最终回执“通过了，可以提交”，确认此版本无光影黑屏消失且尾迹可见。
这样暂时取消无光影后期泛光，仍使用Photon粒子Shader/FBO；没有完全绕过Photon渲染。
独立复核发现原版 `resetBloomTarget` 的INPUT/TRANSLUCENT_INPUT共享纹理各自销毁，在GL复用纹理ID时
可能释放刚重建的目标；安装字节码符合此逻辑。但没有GPU捕帧证据证明它就是本次黑屏根因，未修改该私有实现。
光影开关清除旧条带并按新通道重建，不发actionbar消息。
新增的通道诊断 `console.info` 曾被ApricityUI全局Console替换后导致运行时停用（00:30:12日志）；
已删除非必要日志，并恢复不含info方法的测试夹具。脚本加载成功本身不能证明之后的事件回调可运行。

平滑使用原生 `new TrailEmitter()`（默认启用 `smoothInterpolation`）及独立配置；没有反射、NBT配置访问或Java派生类。
早期版本的CPU Catmull–Rom细分数按距离平方增长，脚本只能提高 `minVertexDistance` 控制细分量；急转时这会稀疏原始历史点，重新呈现接近20Hz的折线。
2026-11-23 Photon CPU曲线改为按线段长度与最小插值间距计算细分数，与原有GPU曲线路径一致。KJS固定使用 `minVertexDistance=0.01` 格进行渲染帧原始采样；Photon曲线插值间距下限仍为0.05格。每个高速度段的细分量随线段长度线性增长，不再平方膨胀。
真实原生历史回归包含150格/秒、急转和一tick内4次帧更新，验证固定采样间距、曲线细分、有限坐标及每个原始输入点不超过64个曲线点。

### 渲染帧采样（2026-11-23）

Photon基准仓库现在公开 `TrailEmitter.sampleHead(float partialTicks)`，内部调用
`TrailParticle.sampleHead(float)`。它只在渲染线程读取当前 Transform，按 `minVertexDistance` 判断是否追加一个原生历史节点，
然后复用 Photon 的 Catmull–Rom 路径生成；不会推进粒子寿命、不会调用 tick，也不会改变渲染队列。
KubeJS 在人物 `RenderLivingEvent.Post` 的每次渲染中先更新翼尖 Transform，再传入本帧 `partialTicks` 调用 `sampleHead`。
同一客户端 tick 内多次渲染因此可以追加多个历史节点，尾迹起始点不再只能等下一个20Hz tick。

2026-11-23 光影跟手性调整：此前光影条带使用 Photon 的 `Opaque` 粒子阶段，该阶段在人物绘制前执行，早于本帧 `RenderLivingEvent.Post` 翼尖采样。
现改为实体绘制后的 `Translucent` 粒子阶段，让本帧新采样能进入本帧尾迹绘制；仍走 Oculus 粒子着色器/帧缓冲，保留满亮和深度写入。
原生测试确认 renderer 层级配置和深度设置，未运行游戏/GPU，Helian 下的实际帧序和跟手性需要重载后实测。

生命周期仍由 Photon 客户端 tick 管理，节点不会无条件按每帧增长；只有挂点移动达到0.01格才写入，避免静止时产生重复点。
`calculateSmoothByShader` 仍不是采样率开关，当前没有使用反射、内部数组访问或每帧调用 tick。

## 当前脚本与职责

- `kubejs/startup_scripts/windcut_photon_events.js`：单次注册Forge的帧开始、世界阶段、人物Post、客户端tick。实际处理函数从 `global.windcutPhoton` 读取，客户端脚本重载时替换。Rhino可捕获的脚本异常会清场、停用尾迹并单次记录日志；不能据此保证拦住Rhino内部的原始JVM异常。
- `kubejs/client_scripts/windcut_photon_trails.js`：创建**原生已注册**的 `TrailEmitter()`，通过公开Transform接口设置最终翼尖世界位置和停止状态；按光影选择原生通道，控制曲线间距；每个人物渲染帧调用 Photon 的 `sampleHead(partialTicks)`；在KubeJS资源事件中提交客户端线程清理。没有JavaAdapter自定义渲染、反射或自行生成顶点/历史数组。
- `kubejs/client_scripts/windcut_model_state.js`：保持既有OYSM Presentation状态桥，提供明确的滑翔/推进视觉参数，不再依赖新增Photon API。
- `kubejs/config/windcut_trails.json`：模型、左右主翼骨名、Bedrock模型单位挂点、材质、寿命、宽度及平滑间距/细分预算。

Photon原生负责渲染帧历史节点、tick寿命衰减、透明粒子队列、材质及光影入口。脚本没有每帧重造发射器；只在首次启用、模式切换、模型切换或传送断开时创建。

## 参数和挂点

| 参数 | 滑翔 | 推进 |
| --- | --- | --- |
| 寿命 | 8客户端tick，正常20TPS约0.4秒 | 14客户端tick，约0.7秒 |
| 新点全宽 | 0.12格 | 0.23格 |
| 颜色/透明度 | 淡蓝 / 0.9 | 更亮浅蓝 / 1 |

历史按经过的位置保留，长度由速度×寿命决定，不再是人物表面的长薄片。当前参数为首轮试验值。
停用时冻结Transform，再 `remove(false)`，避免Photon渲染时临时头部继续跟随人物。
已有轨迹继续老化，脚本按同一未暂停客户端tick时钟降低整体透明度，寿命结束强制清理。
切模式时旧条带淡出，新条带使用新样式；原生宽度曲线从旧端渐细至当前端。

世界主pass `AFTER_SKY` 保存实体绘制前的视图矩阵；OYSM原有 `RenderLivingEvent.Post` 提供本帧已求值数据。
挂点为 `inverse(worldView) × renderEarlyMat × 原生人物比例 × 完整骨链 × 挂点`，加实际Camera世界位置。
保留dispatcher偏移、外部缩放、DABR根骨和风切收展。Bedrock X按OYSM烘焙规则镜像，单位除16。
模型匹配使用capability包ID加 `/main`，与既有Presentation桥一致。

GUI、纸娃娃、预览及阴影pass不采样；显隐父骨三轴scale全0则停止发射。停止滑翔/卸下/模型变化、
超过32格的单次跳变、超过2客户端tick采样间断断开。人物不绘制时约1tick后停发，旧条带保留并淡出。
换世界、客户端脚本重载和资源重载清理全部受管发射器。资源清理注册在客户端脚本的
`ClientEvents.highPriorityAssets`，由 `Minecraft.execute(Runnable)` 交给客户端线程；
任务执行时读取当前bridge，避免资源重载与脚本重载交错时使用旧实例。安装KubeJS字节码已确认
该事件在 `GeneratedClientResourcePack.generate` 以CLIENT类型发出，不依赖反射或SRG方法名。

## 当前取舍

- 使用原生Photon历史节点与每帧 `sampleHead`，寿命仍按客户端tick衰减。历史采样受 `minVertexDistance` 限制，不承诺固定60/120Hz节点数；实际连续性受渲染帧率、最小间距和 Photon 原生曲线限制。
- 启用原生CPU曲线，按本条带最大tick路径自适应间距，限制距离平方细分；寿命最多20tick，原始历史节点约不超过寿命tick数量，生成曲线节点更多。连续减速时保留较大的间距，以免旧长段暴增细分。
- 光影使用包自身粒子着色器、实体后的Translucent阶段和深度写入；切层前用户已确认尾迹可见，新阶段仍待实机确认。不强行套Photon自身Bloom。Helian会把脚本加法混合覆盖为自己的ONE/ZERO规则，仍由光影包决定emissive、泛光及alpha裁剪，满亮不保证泛光；写深度会参与后续透明表面绘制，软边/淡出可能更像裁切。
- 无光影默认关闭全屏Bloom，以排除用户回报的黑屏；保留满亮加法软边，不将其称为后期泛光。未修改Photon后期处理或光影包。
- 原生UV按节点分布、正对视线的带状法线仍有退化边界。本轮不接管渲染来修这些问题；软纹理无纵向图案，减少UV差异。
- 停用时整体淡出，活动条带用原生尾端曲线；不是上一版逐点按年龄的自定义渲染。
- 保留两条主翼，不添加脚踝或细翼喷流。精确采样依赖本帧人物绘制，不独立求值离屏骨骼。
- KJS计算两条短骨链，原生Photon管理较重的历史/渲染部分；增加脚本事件胶水成本，换取不维护两个定制JAR。

## 验证与使用

`python tests/spirit/run-trails.py` 在测试目录把实际安装的 Photon 1.1.17 帧采样构建、LDLib 1.0.52、KubeJS 映射为named依赖，
使用安装Rhino运行部署脚本；不会构建或替换模组。
72项集成用例检查真实发射器构造/注册名、Transform、TrailParticle历史/原生曲线、停用冻结/淡出、模式和模型切换、
传送断开、GUI/阴影/预览、脚本/世界/资源清理及出错隔离。世界、玩家、粒子引擎和事件为夹具，
Photon实际构造、历史、材质、曲线和数学类使用原生类；类加载器使用安装KubeJS的ClassFilter和
BuiltinKubeJSPlugin原始规则，先验证 `java.lang.Class` 确实被拒绝，再执行全部部署脚本。
资源事件夹具验证清理通过实际Runnable接口进入客户端任务队列。测试中的反射仅用于读取
原生历史作为断言，运行脚本没有反射。
完整历史集成现在也加载安装Rhino的Minecraft映射；相机夹具使用真实Minecraft Vec3。
Transform测试保留发射器同名字段和方法，并直接验证实际Photon对象；新增Bloom/加法混合、独立配置、
光影切换清理/原生阶段/深度/固定灯光、不调用console.info、禁用全屏Bloom后仍为FULL_BRIGHT、
40tick高速急转细分预算与每帧头部检查。
这些离线检查不执行GPU后期处理，不能作为光影可见性、泛光或帧率证明。

同一入口还运行 `CheckWindcutSrg.java`，以安装SRG Minecraft优先于named开发依赖，加载安装Rhino的
`mm.jsmappings`。旧 `camera.x + point.x` 必须复现同一FieldAndMethods空指针，部署表达式必须
通过三轴预期值断言；这是独立于72项历史集成检查的生产映射回归。同入口还验证两份客户端
速度回执传单个真实SRG Vec3到仅暴露向量重载的接收器；修复 `keybind.js` 和 `yh_dabr_dodge.js`
三数值调用被映射为仅接收Vec3的 `m_20256_` 后失败的问题。72项推进、57项闪避Node/安装Rhino套件通过。

本次重跑51项Node/安装Rhino灵力/HUD/滑翔场景及共享玩家集成通过。日志另确认
`booster_gliding.js` 的 `ItemStack.is(TagKey)` 被KJS物品转换器判为歧义，已改用已有的
`hasTag(ResourceLocation)`；安装KubeJS的该方法在Java内部直接调用TagKey重载，避免JS选择重载。
前轮10种安装Rhino状态及OYSM原生模型/动画二进制同步检查已通过，本次未更改这些资产或状态桥。
没有启动游戏或操控窗口；用户实测暴露了上述SRG错误，并已确认Helian下修订粒子通道可见。
用户最终确认关闭无光影全屏Bloom后通过，可提交。曲线平滑观感与性能仍未取得单独量化回执，
不能将几何插值的离线用例称为真实高帧率历史验证。

上一轮独立BDFL复核验证过原生构造/Transform、停止冻结、客户端时钟淡出、事件异常隔离及
实际JsonIO Map/List配置形态，但遗漏了资源监听的KubeJS类过滤限制。本次已补真实类过滤回归；
最终独立复核确认反射已移除、资源事件可达、清理交回客户端线程且执行时查当前bridge，29项检查通过，
部署资源hash一致，原版Photon/OYSM未变，该次范围内无阻断项。SRG坐标与滑翔标签修复已完成独立复核：
复核者重跑SRG复现/三轴断言及29项原生集成，并确认安装ItemStackMixin实现ItemStackKJS、
hasTag映射和Java内部TagKey调用均成立，无阻断项；没有新增模组修改。最新Transform、客户端速度和
最近一次独立复核重跑72项原生集成与SRG回归，核对安装Photon/Oculus通道绑定顺序、
各条带独立配置/平方细分预算、移除console.info以及关闭全屏Bloom仍保持FULL_BRIGHT。
之后光影粒子层级从Opaque改为Translucent，并重跑72项原生集成与SRG回归；没有运行GPU光影验收。
新增帧采样 API 的历史节点、tick寿命和低速间距均通过回归。
渲染帧率、float、正对法线和 GPU 光影观感仍是实机边界；Photon 已修改为公开帧采样 API，OYSM 和光影包未修改。

**本次需要完整重启客户端加载新的 Photon JAR，进入世界后再执行 `/kubejs reload client_scripts`**。后续只改尾迹参数或client脚本可 `/kubejs reload client_scripts`；startup事件或 Photon JAR 改动需要重启。
重启后先选择灵梦、佩戴风切，在第三人称/CMDCam滑翔和推进，检查转弯/桶滚、停推/落地/卸下、
背包/第一人称、传送/换维度、多玩家以及光影开关。
