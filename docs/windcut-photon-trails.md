# 风切 Photon 尾迹：当前为纯 KJS 接入

仅适配玩家模型 `HCDRS/「博丽灵梦」/main`。Photon 已恢复原始1.1.17，SHA256为
`3bd09a759744e9e3b3e7315eaafa9dcd27945ef13331148e8b8169950560e5fb`。
OYSM保持原0.6.1。两个模组都没有本轮新增Java类或挂钩，人物原生模型资产保持不变。

## 崩溃与撤回

`crash-2026-11-17_23.16.16-client.txt` 的根因是 `not registered class ...BoneTrailEmitter`。
LDLib的 `FXObject` 构造时按实际class查 `LDLRegisterClient` 类型信息；新增派生类不具备此注册。
上一轮矩阵/链接检查没有实际构造发射器，遗漏了这条约束，不能作为构造安全证明。

本轮没有给派生类补注册，而是撤回全部8个Java源文件、2个Java测试、增量构建工具及新增compileOnly依赖。
保留Photon仓库原有的6份dirty构建配置，不整仓reset。崩溃版JAR移入 `mods/backup`，原始JAR逐字节恢复。
历史回执 `windcut_photon_deployment.json` 标记withdrawn，当前见 `windcut_photon_script_deployment.json`。

随后启动报错 `windcut_photon_events.js#26: java.lang.Class is not allowed by class filter`，
原因是资源监听注册错误地使用了KubeJS禁止的反射类型。已删除整段反射/接口代理，改用已有的
`ClientEvents.highPriorityAssets` 事件。没有放宽类过滤，也没有修改Photon/OYSM。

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
让其原有TextureMaterial保留Oculus选出的粒子着色器，改用Opaque层的额外粒子pass（实体和延迟光照前），
并启用深度写入。安装Oculus `ExtendedShader.apply()` 会绑定该程序自己的before/after-translucent FBO，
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
原Photon `generateSmoothPath` 使用CPU Catmull–Rom，细分数按距离平方增长且无上限。脚本记录每tick已观测的
帧间路径长度之和，保留本条带的最大值，设置 `minVertexDistance=max(0.1, maxTickTravel/6)`。
考虑原生忽略短距离节点后，历史一段长度仍受“一个tick位移+最小间距”约束；64的配置预算留有余量。
每条带配置独立、间距只增不减，旧长段不会在降速后被重新过度细分；代价是降速后的采样间距要等新条带才恢复。
真实原生历史回归包含150格/秒、急转和一tick内4次帧更新，验证曲线细分、有限坐标及节点预算。

这改善几何折线，仍不是60/120Hz历史。原生头部按每帧Transform变化，历史和曲线每客户端tick更新；
`calculateSmoothByShader` 在当前更新路径未被调用，也不是提高采样率的开关。运行时 `trailParticle` 为protected，
发射器没有公开取样入口；未通过反射获取后再向内部数组塞点，也没有每帧调用tick加快寿命。

## 当前脚本与职责

- `kubejs/startup_scripts/windcut_photon_events.js`：单次注册Forge的帧开始、世界阶段、人物Post、客户端tick。实际处理函数从 `global.windcutPhoton` 读取，客户端脚本重载时替换。Rhino可捕获的脚本异常会清场、停用尾迹并单次记录日志；不能据此保证拦住Rhino内部的原始JVM异常。
- `kubejs/client_scripts/windcut_photon_trails.js`：创建**原生已注册**的 `TrailEmitter()`，通过公开Transform接口设置最终翼尖世界位置和停止状态；按光影选择原生通道，控制曲线间距；在KubeJS资源事件中提交客户端线程清理。没有JavaAdapter自定义渲染、反射或自行生成顶点/历史数组。
- `kubejs/client_scripts/windcut_model_state.js`：保持既有OYSM Presentation状态桥，提供明确的滑翔/推进视觉参数，不再依赖新增Photon API。
- `kubejs/config/windcut_trails.json`：模型、左右主翼骨名、Bedrock模型单位挂点、材质、寿命、宽度及平滑间距/细分预算。

Photon原生负责20Hz历史节点、寿命、透明粒子队列、材质及光影入口。脚本没有每帧重造发射器；只在首次启用、模式切换、模型切换或传送断开时创建。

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

- 使用原生20Hz历史及每帧临时末端，不提供已撤回版的60Hz/double历史。流畅度、远坐标精度继承Photon原生限制。
- 启用原生CPU曲线，按本条带最大tick路径自适应间距，限制距离平方细分；寿命最多20tick，原始历史节点约不超过寿命tick数量，生成曲线节点更多。连续减速时保留较大的间距，以免旧长段暴增细分。
- 光影使用包自身粒子着色器、光照前阶段和深度写入，用户已确认可见；不强行套Photon自身Bloom。Helian会把脚本加法混合覆盖为自己的ONE/ZERO规则，仍由光影包决定emissive、泛光及alpha裁剪，满亮不保证泛光；写深度会参与遮挡后方实体及透明表面，软边/淡出可能更像裁切。其余观感待实测。
- 无光影默认关闭全屏Bloom，以排除用户回报的黑屏；保留满亮加法软边，不将其称为后期泛光。未修改Photon后期处理或光影包。
- 原生UV按节点分布、正对视线的带状法线仍有退化边界。本轮不接管渲染来修这些问题；软纹理无纵向图案，减少UV差异。
- 停用时整体淡出，活动条带用原生尾端曲线；不是上一版逐点按年龄的自定义渲染。
- 保留两条主翼，不添加脚踝或细翼喷流。精确采样依赖本帧人物绘制，不独立求值离屏骨骼。
- KJS计算两条短骨链，原生Photon管理较重的历史/渲染部分；增加脚本事件胶水成本，换取不维护两个定制JAR。

## 验证与使用

`python tests/spirit/run-trails.py` 在测试目录把实际安装Photon1.1.17、LDLib1.0.52、KubeJS映射为named依赖，
使用安装Rhino运行部署脚本；不会构建或替换模组。
47项集成用例检查真实发射器构造/注册名、Transform、TrailParticle历史/原生曲线、停用冻结/淡出、模式和模型切换、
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
通过三轴预期值断言；这是独立于47项历史集成检查的生产映射回归。同入口还验证两份客户端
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
最新最终独立复核通过：重跑47项原生集成与SRG回归，核对安装Photon/Oculus通道绑定顺序、
延迟光照前pass、各条带独立配置/平方细分预算、移除console.info以及关闭全屏Bloom仍保持FULL_BRIGHT。
复核未发现新的代码阻断项；保留上述光影混合/深度、低速间距及20Hz取舍。
原生20Hz/float/正对法线边界仍为明确取舍；未修改Photon、OYSM或光影包。

**本次仅需 `/kubejs reload client_scripts`**：Transform、速度回执、光影通道和平滑均为客户端脚本/配置改动。
后续只改尾迹参数或client脚本可 `/kubejs reload client_scripts`；startup事件改动需要重启。
重启后先选择灵梦、佩戴风切，在第三人称/CMDCam滑翔和推进，检查转弯/桶滚、停推/落地/卸下、
背包/第一人称、传送/换维度、多玩家以及光影开关。
