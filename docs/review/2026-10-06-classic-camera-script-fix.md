# 经典镜头与符卡宣言排查（2026-10-06）

实例：`D:\.Minecraft\mchxx\.minecraft\versions\归家之梦ReSt`。

## 10:20 补充：已确认命令反馈的 ArrowFunction 缺陷

玩家截图与 10:14–10:15 日志均显示 `ArrowFunction (0) => {...}`。安装版 KubeJS `CommandSourceStackMixin` 将原版 `sendSuccess(Supplier<Component>, boolean)` 标为 `@HideFromJS`，通过 `@RemapPrefixForJS("kjs$")` 暴露 `kjs$sendSuccess(Component, boolean)`。旧调用 `source.sendSuccess(() => Text.of(message), false)` 会把函数转成文本，不能沿用 Java 源码的调用方式。

已改为 `source.sendSuccess(Text.of(message), false)`，并把命令的同一条状态输出写入客户端日志。加载标记：`[YH Classic Camera] Script loaded (2026-10-06 feedback-v2)`。本次备份在 `backups/classic-camera-feedback-20261006-101912`。

此前脚本测试及旧 Java 命令替身错误地假设 `sendSuccess` 接受 Supplier，所以漏掉了该缺陷。已修正 `scenarios.js` 的契约，新增 `CheckInterop.java`，以真实 Rhino 注解隐藏/重映射规则、真实 Component 参数和 Brigadier 执行状态/on/off；旧调用能复现函数文本泄露，现调用断言必须输出中文状态且不含 `ArrowFunction` 或 `=>`。22 项生命周期测试、原生场景/选项互操作、新命令反馈检查均通过。

观察到设置文件 `enabled:false`，这支持 off 回调已执行，但不能证明可见镜头已经停止。仍需新的归属状态确认原因。玩家可直接依次执行 `/kubejs reload client_scripts`、`/yhstg classiccam off`，无需重启。日志应出现 feedback-v2 加载标记以及 `command=off` 的完整状态；如果仍看到 ArrowFunction，表示新客户端脚本未加载。本轮未自动执行游戏重载。

测试日志说明：首轮原生 Java 检查曾误用实例工作目录，触发 Log4j 尝试轮转正在使用的日志，当前 `latest.log` 开头出现空字节。测试启动器已改为隔离的 `build/tmp/classic-camera-regression` 工作目录；后续只读实例日志的有效尾部，较早日志证据来自轮转前读取。测试没有修改世界存档。

## 已确认与已修复

1. **宣言模板未部署。** `config/cmdcam/scenes` 原为空；当前世界 `saves/新的世界 (1)/data/cmdcam_Scenes.dat` 解压读取为 `data: {}`；未找到世界 JSON 覆盖。已原样部署 CMDCam 仓库 `examples/remilia/remilia_spellcard_show.json`，SHA-256 `AC28E2EC74E9751BB1764FB6A08919D01D5C363307B9D58E07044D060C719236`。它是保存的 tracking 场景，不是 closeup/shoulder 这类内置 preset。没有新增自动符卡事件触发器；仍需确认用户原本失败的调用入口。
2. **等待目标时退出会遗失镜头归属。** 原 `stopOwnedScene` 只停止正在播放的镜头，随后立即删除引用。若此时镜头处于等待目标阶段，随后开始播放时，现代模式下的 tick 不会再停止它，24 小时场景继续运行。已保留引用并在后续 tick 停止晚到的自有镜头；平滑退出完成前同样保留归属。CMDCam 0.2.0 没有公开等待场景的身份查询，脚本不能取消未知归属的 pending；等待目标阶段最多 40 tick，到达后停止，超时则由 CMDCam 清理。
3. **模式读取错误静默保留镜头。** 原 tick 捕获 YH 调用错误后直接返回，没有日志也没有退出。已改为记录一次具体错误、释放自有镜头；恢复读取后允许重新同步。事件钩子缺失不再禁用可用的 tick 轮询。
4. **局部归属判断未覆盖淡入淡出。** 原脚本在“没有正在播放的镜头”时启动经典镜头，可能打断其他镜头的 fade 入场。已将 fade 纳入忙碌状态，且删除现代模式下无条件强制第一人称的分支；自有镜头仍由 CMDCam 在退出时恢复启动前捕获的第一人称状态。
5. **状态反馈不足。** `/yhstg classiccam` 现在报告 YH 实际模式、镜头归属及输入阻断原因。`on/off` 只控制绑定，不修改 YH 的操作模式。输入仅作用于本脚本持有的相机，不能调整或停止其他调用方的镜头。

## 输入故障与服务端镜头冲突的证据边界

- 现有 Shift+WASD、滚轮参数修改通过同版 Rhino + 真实 CamScene/TrackingOptions/UUID/Java Map 的离线互操作检查。已安装 JAR 的 `CMDCamClient.getScene()` 确实返回正在播放的场景，因此没有把该方法误判为“只返回配置场景”。当前证据不足以声称输入失灵的根因已定位。
- 当前客户端日志在 08:01:35 加载经典脚本、08:02:22 加载 Java API，但没有本次脚本启动镜头的日志。状态检查用于进一步区分模式尚未启用、别的镜头占用、失焦、菜单和 API 失败。
- CMDCam runtime 在存在本地镜头时返回 `LOCAL_CAMERA_BUSY`。因此经典镜头运行期间，服务端声明镜头请求会被拒绝；命令的“已受理”仅表示服务端接受请求，不表示已经呈现。维持现有所有权契约，未加入强抢相机的逻辑。
- 日志 08:09:15、08:09:36 有 tracking 目标超时。这证明有目标未在客户端可用，不证明经典脚本自身触发了这两次请求。使用下面的 `@s @s` 测试可以排除错误 NPC 选择器；远端或已移除实体仍可能超时。

## 玩家复测

客户端脚本必须重新加载才生效。最稳妥是重启游戏；本轮没有替玩家执行 `/reload`、退出世界或重启。未替换 JAR，未开启 CChat 镜头能力。

宣言镜头先独立测试：

```mcfunction
/yhstg classiccam off
/cam-server reload
/cam-server list
/cam-server start tracking remilia_spellcard_show @s @s enter_style=cut exit_style=cut damping=0 nogui=1
```

关闭经典绑定后，等待退出过渡结束再执行宣言。若此前由原生命令启动了其他服务端镜头，可先用 `/cam-server stop @s` 结束自己观看的服务端镜头。本轮未自动发送此命令。

宣言测试应持续约 2 秒并恢复视角。`@s @s` 拍摄自己；拍摄蕾米莉亚时将第一个 `@s` 换为 `@e[type=youkaishomecoming:remilia_scarlet,sort=nearest,limit=1]`。这些命令只播放相机，不会启动符卡或模型动画。

经典模式测试：

1. `/yhstg classiccam on`，然后在 YH 弹幕战中切到经典操作模式。该命令自身不会切换操作模式。
2. `/yhstg classiccam` 应显示 `YH=classic`、`镜头=经典脚本持有`。在聊天栏查询时提示关闭聊天栏是正常的；关闭后再操作。
3. 左 Shift+WASD 调水平偏移，滚轮调高度。原保存高度为上限 20，继续增高会被限幅；降低高度应有响应。原 X/Z 偏移保持不变。
4. 切回现代操作模式，或结束弹幕战，镜头应平滑退出。再切入经典模式并立即退出，检查等待目标或入场期间不会遗留镜头。
5. 若仍失败，提供无参数 `/yhstg classiccam` 的完整输出、原宣言调用命令/物品/按键，以及本次 `logs/kubejs/client.log` 的相关错误。尚未取得这轮玩家反馈，不能将离线测试写成实机验收通过。

## 验证与回滚

运行 `tests/camera/run.ps1 -CmdCamRoot D:\IdeaProjects\CMDCam`：22 个脚本场景全部通过；原生 Java 互操作与已部署宣言模板验证通过。脚本覆盖自有 pending 晚到、重载、关闭绑定、模式钩子缺失、读取异常、死亡、其他镜头、fade、输入保护与持久化。使用备份旧脚本运行同一套测试，在 `pending reference must survive mode exit` 断言失败。

测试的 Minecraft/Forge 事件和播放循环仍由替身提供；原生场景与选项类型由已有 CMDCam 编译结果提供。它不能证明实际按键分发、渲染、网络 ACK 或动画同步。测试运行目录隔离在 CMDCam `build/tmp/classic-camera-regression`。

脚本备份目录：`backups/classic-camera-20261006-100355`。恢复其中 `yh_classic_control_camera.js` 到 `kubejs/client_scripts` 可回退脚本，随后重新加载客户端。新增场景可单独移出全局场景目录；没有修改世界存档或玩家保存的高度、偏移。startup 脚本虽留了备份，本轮内容未改。

本轮仅修改实例脚本、新增场景、测试与文档；CMDCam 源码仓库保持原 HEAD `80ba621`，没有构建或部署新 JAR。实例内其他未提交修改保持原状。
