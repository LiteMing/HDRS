# 经典镜头控制失效：console 替换后丢失场景归属

## 后续证据：AUI 作用域入口与自动同步日志

已直接读取实例安装的 `ApricityUI-forge-1.20.1-1.2.7.jar` 资源，并以 javap 核对其字节码，未用当前 AUI 源码冒充安装版：

- JAR 自带 `assets/apricityui/apricity/global.js` 第 3 行是 `let console = window.getConsole();`，前两行初始化 document/window。
- `Document` 初始化调用 `Loader.readGlobalJS()`，交给 `AuiScriptService.evalGlobal(...)`；安装版 `ApricityJS.evalGlobal` 取 `KubeJS.getClientScriptManager().topLevelScope`，直接在该作用域执行编译脚本。普通 `eval` 同样使用这一作用域。
- 安装版 `Window.Console` 提供 log/warn/error/time/timeEnd，没有 info。因此这是 AUI 将页面环境写进 KubeJS 客户端共享作用域造成的隔离缺陷，并非整合包镜头脚本执行了 `global.console = ...`。`let` 在此不会自动建立页面私有作用域；KubeJS 的 `global` 对象和 Rhino 的顶层作用域也不是同一概念。
- 镜头脚本自身的异常处理也有缺陷：把成功日志和相机启动放在同一个 try 中，导致日志故障清空相机归属。console-v3 已处理这一点；尚未修改或部署 AUI 模组层修复。正确的 AUI 修复需要隔离页面作用域及其回调，补充 info 只能缓解方法缺失，不能解决共享变量污染。

最新 `logs/kubejs/client.log` 确认 16:56:37 加载 sync-trace-v4。16:56:39–41 的模式事件与轮询均正常，但 binding=false；16:56:45 执行 on 后，16:56:54–16:57:11 连续八轮记录到 YH event=true → Requested classic camera → YH event=false → Requesting owned camera stop → Owned camera released。这一时段未记录 classiccam off，证明自动事件到自有相机启动请求/释放链路已经运行；不能再称自动同步完全没有证据。此结果仍不证明画面恢复、输入手感或长时间运行全部通过，需玩家画面反馈。此前 binding=false 的记录也不能抹除已经证实的 console 丢失归属缺陷。

## 后续：自动模式同步尚未验收（16:54）

玩家确认 on/off 指令能控制相机，但自动跟随 YH 经典操作模式仍异常。console-v3 的手动控制已在 16:46、16:47 实机日志中出现正常镜头启动和指令状态；这不能证明自动事件与轮询同步有效。

当前磁盘已更新为 `sync-trace-v4` 诊断版本：在不改变既有绑定开关语义的前提下，记录 YH 原生状态变化、`classicControlChanged` 事件、tick/poll/event 次数、tick 提前返回条件以及 stop/released 过程。事件和状态变化才输出日志，没有每 tick 日志。需要从玩家实际切换入口获得运行记录，当前未宣称自动同步已修复。

额外排除：直接以实例安装版 YH/KubeJS 类和 Rhino 执行 `ClassicControlModeEventJS` 的 true/false 两种真实事件，`event.classic` 与 `event.isClassic()` 返回值一致。没有依据把自动同步问题归因于 Rhino bean 布尔转换。常规 25 项脚本与原生互操作检查仍通过，但不能替代真实事件分发的观测。

## 结论与证据

镜头脚本未发生文件回退。修复前客户端脚本 SHA-256 是 `A916CAC50D28DBE47E73C794B56DCCAF7E2F7F6975B66EC9C819CFAACAD7AD24`，与 10 月 6 日交付一致。10 月 7 日 14:42:02 的加载日志确认运行 `2026-10-06 feedback-v2`。startup 镜头脚本也与原备份一致。

实机 `logs/latest.log` 的直接证据：

```text
16:02:53 [ApricityUI] [YH Classic Camera] Could not start top-down camera:
TypeError: Cannot find function info in object com.sighs.apricityui.init.Window$Console@798016e.
16:04:12 经典镜头绑定已关闭。YH=modern；镜头=其他调用方持有
16:04:12 Could not run camera command: TypeError: Cannot find function info ... Window$Console
16:04:18 经典镜头绑定已关闭。YH=classic；镜头=其他调用方持有
```

因果链：ApricityUI 替换共享 `console` → `startCloseup` 已成功启动镜头 → 后面的 `console.info` 抛错 → 同一个 catch 误判启动失败，清空 `activeScene` 与 `global.yhClassicControlCameraScene` → 实际镜头继续播放，但模式退出和输入判断都找不到自己的场景。

因此，这次“其他调用方持有”提示是脚本丢失归属后的误报，不能据此归咎于其他相机。保存的 `enabled:false` 是之后执行 off 的结果，也不能单独解释之前丢失归属的原因。当天 off 已正确显示中文，证明前一轮 ArrowFunction 修复仍在运行；成功反馈后的新增日志又因为同一 console 冲突触发了失败提示。

## 修复

- 脚本加载时捕获自己的 `cameraConsole`，回调不再动态查找共享 `console`。
- 所有日志调用经 `cameraLog` 隔离异常；即使捕获的 logger 本身不可用，日志也不能更改相机归属或指令返回值。
- 成功启动后的日志移出启动异常处理块，避免诊断失败被当成相机启动失败。
- 保留反馈的 Component 调用方式、等待目标的归属保留和其他场景保护。没有修改 YH、CMDCam JAR、startup 监听或用户偏移。
- 新加载标记为 `2026-10-07 console-v3`；如果加载时控制台本身已经不支持 info，日志会被安全忽略，相机控制仍然执行。

备份：`backups/classic-camera-console-20261007-160848/yh_classic_control_camera.js`。

## 验证

`tests/camera/run.ps1`：25 个脚本场景、真实 CMDCam 场景/选项互操作、Java 控制台替换与真实 Brigadier/Component 反馈检查通过。新增场景覆盖：运行后全局 console 被替换为无 info 对象、原 logger 自身抛错、在不支持 info 的控制台环境重载、模式事件/轮询退出，以及 on/off 命令成功返回。

`NativeProbe` 另外用没有 info 方法的真实 Java 对象替换 console，在原生场景与选项上验证平移、滚轮、重载与模式退出。用本次修复前的备份运行同一套测试，失败于 `retain ownership when UI console has no info`，与实机丢失归属一致。

以上不代替修改后实机渲染验收。本次未执行游戏重载或指令，当前已遗留的旧镜头仍需释放一次。

## 恢复当前运行状态

```mcfunction
/kubejs reload client_scripts
/cam stop
/yhstg classiccam on
```

`/cam stop` 用于清理已经丢失脚本引用的本地镜头。随后绑定保持 on，在 YH 内切入/退出经典操作模式，确认镜头自动开始/退出，并复测左 Shift+WASD 和滚轮。日常切回现代操作模式无需执行 classiccam off；off 会持久关闭整个自动绑定。
