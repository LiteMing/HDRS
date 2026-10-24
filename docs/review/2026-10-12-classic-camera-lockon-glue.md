# classiccam / LockOn 脚本联动

本轮按用户“简单联动”的范围实现：classiccam 负责镜头，独立 LockOn 胶水负责 Z 门控与临时禁止鼠标位移。没有修改 LockOn、YH、CMDCam 源工程或 JAR。

## 生效行为

- 仅相机绑定开启、YH classic 模式、自有 CMDCam 场景实际播放且没有请求退出时生效；外部镜头、modern、classiccam off、平滑退出均不授权联动。
- 物理 Z 是唯一锁定门控；左键/攻击键不触发。松 Z、打开 GUI、暂停、窗口失焦、死亡或旁观者状态立即释放镜头模式下的锁定。
- 镜头模式中临时关闭 LockOn 鼠标位移，消费 T / 直接鼠标飞行开关的点击，避免 LockOn START 热键重新开启后 END 造成位移。无 Z 时 O/Tab 点击也被消费；Z 下保留其手动选敌行为。
- 退出自有镜头/登出恢复进入时的临时鼠标开关（true、false 均可），释放会话最后采用的目标。离开镜头后被其他调用方替换的锁不被误删。`global.yhClassicLockOnSession` 保存会话以支持 client_scripts 重载。
- 默认在按 Z 且当前没有锁定时调用现有 `LockOnHandler.findNearby`，当前锁定保持不变，原生解锁后可以重新获取。射向、yaw/pitch、垂直追踪由既有模组行为决定；脚本不再访问已在实机报错的 `getYRot`。
- 缺少 LockOn 时警告一次并停用联动；异常日志不会逐 tick 刷屏或阻断相机。

**屏幕方向连线选敌、沿连线由近到远、忽略高差的 XZ 策略未实现。** 默认 `findNearby` 仍按 LockOn 的三维视角、距离和视线规则选敌，不把它描述为用户理想的屏幕鼠标算法。

## 创作者策略入口

在独立客户端脚本设置回调即可完全替换默认选敌：

```js
global.yhClassicLockOnSelectTarget = function(context) {
  // context.minecraft / context.player / context.currentTarget
  // 在此计算屏幕方向、XZ 候选、敌我关系、距离顺序等。
  return undefined; // 保持当前锁；也可返回 Entity，或 null 解锁。
};
```

回调仅在联动门控允许时每客户端 tick 执行；存在回调时不会回退到默认选敌。Entity 仍交给 LockOn `tryLockOnEntity` 的原距离/视线验证。返回 undefined 可关闭自动获取而保留 Z 下 O/Tab 手动操作。

创作者也可调用 `global.yhClassicLockOnTryTarget(entity)`；返回成功布尔值，必须满足自有镜头 + Z 门控，不能借此绕过安全输入状态。传 null 可释放当前锁，返回 false。不在策略层直接修改玩家旋转或锁定标记。

## 文件与边界

| 文件 | 变化 |
| --- | --- |
| `kubejs/client_scripts/yh_classic_control_camera.js` | 修正其他镜头误认领，提供严格只读 active gate，恢复原生日志优先绑定/异常隔离 |
| `kubejs/client_scripts/yh_classic_lockon_aim.js` | 原型替换为独立联动、输入门控、会话恢复、策略扩展 |
| `kubejs/startup_scripts/yh_classic_lockon_bridge.js` | 新增 HIGHEST 客户端/渲染 tick 桥接，早于 LockOn NORMAL 监听处理 |
| `tests/classic-lockon/` | 已安装 Rhino 的行为回归、Java Map/Objects 重载互操作 |
| `tests/camera/scenarios.js` | 新增自有镜头、模式变化、平滑退出 gate 验证 |

没有重置镜头高度与偏移，`yh_classic_control_camera.json` 保留原值；未修改 `config/lockon-client.toml`。进入联动前已经被旧原型永久设置成 false 的临时鼠标偏好无法推断其更早原值；退出按本轮进入时的实际状态恢复。

## 验证

- `tests/classic-lockon/run.ps1`：17 个场景通过，覆盖仅 Z、原生选敌、Z 松开先于 render 追踪、T/直接飞行、O/Tab、菜单/暂停/失焦/死亡/旁观、两个鼠标原始值、退出/登出、重载、外部锁、创作者覆盖/null/undefined、原生目标拒绝、重新获取、缺可选模组与异常不刷屏。
- 使用实例安装 Rhino；测试 fixture 模拟已核查源码的 START 热键/END 位移/render 追踪顺序，不等同于完整 Forge 游戏启动。另测试真实 Java HashMap global 与 Objects 的会话重载/目标身份。
- `tests/camera/run.ps1`：28 个相机场景、真实 CMDCam scene/options/布尔值/Java Map/UUID、Brigadier/Component 指令互操作通过。修改前同一相机回归在“外部镜头归属”场景失败；删除无引用认领分支后恢复。
- `tests/client-console/run.ps1`：全部客户端 JS 的 Rhino 编译阶段完成；后续未改动的 `creaturechat_fsm_diag_client.js` 在 UI 覆盖共享 console 后加载时触发 `Business error reached AUI`。本次不扩展修改 CChat 面板或其他日志脚本。
- 对已安装 `lockon-1.20.1-4.0.0_HDRS0.2.1.jar` 用 javap 核对 public 接口，未产生临时反编译文件。脚本本地变量采用 var 规避本实例 Rhino 在函数内部 const 的 redeclaration 故障。

## 部署

已直接写入实例脚本目录。本次新增 startup Forge 注册，**需要重启客户端一次**，`/kubejs reload client_scripts` 只能加载客户端逻辑，无法补上新桥接的输入顺序保证。完成第一次重启后，修改独立策略/client 脚本可使用 client_scripts 重载。

尚未替玩家重启、执行游戏指令或进行实机输入验证。加载标记：镜头 `2026-10-12 lockon-gate-v6`、联动 `2026-10-12 z-gate-v2`。

修改前文件备份：`backups/classic-lockon-20261012-124309`（两个客户端脚本、清册、相机测试场景）；回退时还需移除本轮新增的 `yh_classic_lockon_bridge.js` 并重启。
