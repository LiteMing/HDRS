# 客户端脚本日志保护

## 范围与实现

AUI 1.2.7 的页面初始化会覆盖 KubeJS 客户端共享 `console`。本次为整合包现有脚本增加防护，不修改 AUI JAR 或共享作用域的属性描述符。

扫描全部 8 个 `client_scripts` 文件后，将使用日志的 5 个脚本改为持有 KubeJS 原生日志对象：

```js
const scriptLog = Java.loadClass('dev.latvian.mods.kubejs.script.ScriptType').CLIENT.console;
```

`ScriptType.CLIENT` 和 `console` 字段的公开签名已对照实例安装的 KubeJS `2001.6.5-build.26` JAR 验证。这里通过 Java 字段取得 ConsoleJS，不读取可能已被覆盖的 JS 顶层变量。页面在脚本加载前或加载后覆盖 console，都不会改变已持有的日志对象。

| 文件 | 改动 |
| --- | --- |
| `yh_classic_control_camera.js` | 原有 cameraConsole 改为直接取得原生 ConsoleJS；保留日志异常隔离和全部模式同步诊断，版本 native-log-v5。 |
| `creaturechat_fsm_diag_client.js` | 使用局部 diagConsole，保护 LDLib 初始化成功日志及界面、收包异常日志；保留本次工作之前已有的面板修改。 |
| `keybind.js` | 使用 boosterClientLog。 |
| `mob_battle_music_marker_test.js` | 使用 MBM_ClientLog，保留既有标记监听和聊天反馈。 |
| `smartkey/smartkeytest.js` | 使用 smartKeyClientLog；未处理此前独立存在的 SmartKeyPrompts 类缺失。 |

新增脚本也应在自己的函数作用域保存原生日志对象，使用该对象的 info/log/warn/error；不要重新声明共享 console，也不要只保存加载时的共享 console。关键资源的释放和业务成功状态应独立于日志能否输出。此模式保留 KubeJS 的日志文件与诊断能力，没有通过吞掉所有日志来掩盖问题。

保护范围是本实例现有客户端脚本的日志调用，不是 AUI 页面整体隔离，也不会自动改写未来新增的脚本。当前证据未显示 AUI 修改了 server/startup 的顶层 console，本次不改这些脚本。无需轮询恢复全局变量、冻结共享 console 或依赖脚本加载优先级。

## 验证

- `tests/camera/run.ps1`：26 个场景通过；原生场景/选项/Java 全局引用/布尔/输入与返回，以及真实 Brigadier/Component 互操作通过。
- 新增镜头场景：在共享 console 已缺少 info 时重载，既保持镜头归属，也能记录加载与自动释放日志；旧版只安全忽略日志，无法满足这一断言。
- `tests/client-console/run.ps1`：实例安装版 Rhino 编译全部 8 个客户端脚本通过；CChat 面板和按键回调在加载前/后被替换 console 的 4 个场景通过。测试使用与已检查原生字段签名一致的 Java 日志替身及无 info 的 Java UI console，业务回调执行真实脚本；不模拟 Forge 启动或界面渲染。
- 以本次备份的旧脚本运行同一个日志回归，CChat 初始化日志被导向 AUI 并失败，证明检查能复现旧问题。
- 与本次备份逐文件比较，业务脚本仅有日志绑定、日志调用和镜头版本标记变化。客户端脚本中已无直接调用共享 console 的业务代码。

## 部署与回退

已写入实例 `kubejs/client_scripts`，未执行游戏命令或重启。加载方式：

```mcfunction
/kubejs reload client_scripts
```

镜头日志标记为 `2026-10-07 native-log-v5`；SHA-256：`60E46E2C508FA8EBA91F7CD590E5A1A417FD3036F3D37DD1340474BD83005664`。

备份为 `backups/client-console-guard-20261007-170951`，含本次修改前的五个脚本与镜头场景测试。无需为本次日志保护执行 cam stop、修改绑定开关或重置玩家镜头偏移。实际 AUI 开关页面、CChat 面板渲染和游戏内日志仍需在重新加载后观察。
