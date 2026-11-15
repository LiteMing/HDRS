# 自动敌机标记与屏幕边缘方向箭头

## 已实现

- 部署 LockOn `4.0.0_HDRS0.2.3`，整合包默认开启自动标记。
- 普通敌机在画面内显示小菱形；离开画面安全区后变为贴边箭头，尖端指向目标相对当前画面的方向；重新进入画面时恢复实体跟随标记。
- 当前锁定目标保留原有世界空间准星，出画面后使用原有锁定颜色与双箭头，避免只靠颜色区分。
- 自动标记直接调用上一版只读 `getTargetCandidates(player, true)`，沿用当前 YH EXTERNAL 筛选、范围和 LOS 配置，仅跳过玩家视角锥限制。没有自动锁定、相机旋转或位移副作用。
- 使用原生 Forge GUI overlay：`lockon:target_markers`。F1、打开界面、死亡、旁观者等情况下隐藏；CMDCam 的隐藏 HUD 事件可正常取消该 overlay。

## 指令和配置

以下均为客户端指令，无需 OP，设置保存到本地 `config/lockon-client.toml`：

```text
/lockon markers
/lockon markers on
/lockon markers off
/lockon markers toggle
```

无参数只显示状态。`off` 关闭自动发现与普通敌机标记；手动锁定目标的既有准星及新增边缘箭头仍保留。

```toml
[target_markers]
auto_mark_targets = true
offscreen_indicators = true
color = "#D9FF6655"
edge_padding = 24
```

`offscreen_indicators=false` 可关闭全部屏外方向箭头。手动锁定目标使用既有 `rendering.color`；`rendering.render_icon` 同时控制它的世界准星和边缘箭头。

## 实现与取舍

1. 投影来自 `AFTER_ENTITIES` 的真实相机位置、视图矩阵和投影矩阵，包含 CMDCam 镜头偏移、俯仰、FOV 和桶滚后的画面方向。不从玩家 yaw/pitch 猜测屏幕方向，不在 LockOn 中引用 CMDCam、DBR 或 YH 类。
2. 身后目标不除以负 clip w，防止左右/上下镜像。正后方没有唯一的最短转向，约定固定向下。
3. 箭头位于屏幕中心射线与内缩矩形的交点；GUI 像素边距默认 24，因此会在标记中心进入安全边距时稍早切成箭头，以容纳完整图形。没有加入镜头或箭头旋转阻尼。
4. 客户端仅每 5 tick 扫描候选，渲染帧只投影缓存。死亡、移除、跨世界和超范围即时过滤；其余关系变化加上服务端每 5 tick 快照，最坏约 10 tick / 0.5 秒，另加网络延迟。关闭自动标记停止额外客户端扫描；既有外部筛选订阅仍服务于手动锁定。
5. 范围继续使用 LockOn 配置，整合包当前为 64 格；LOS 继续使用玩家原有 LockOn 规则，没有新增相机射线、第二套距离或敌我分类表。
6. 同方向目标的箭头可能重叠；本版不做会偏移真实方向的聚类布局。没有名字、血条、距离文字、手动 ping、轮盘或额外按键。
7. 模组独立安装默认关闭自动发现，整合包通过显式配置开启。没有改动 KubeJS、YH、CMDCam、DBR 或 Ping Wheel 文件。

## 验证与构建

- 全部工作区源码、仅本轮暂存提交的独立源码均以 Java 17 / cached mapped Forge 47.3.0 编译通过。
- 最终发布 JAR 重新反向映射后运行：既有生产筛选 26 项、真实 JOML 投影 131 项、标记生命周期/命令持久化/GUI 顶点绕序等 23 项，共 180 项通过。
- 投影覆盖前方/相机平面/身后的八方向、正后方、90/180 度桶滚、俯视、变化 FOV、竖屏、小窗口与无效输入；生命周期覆盖不接管锁定、锁定目标去重、扫描周期、死亡/卸载、开关、世界变化和登出。
- BDFL 只读审查确认并修复 GUI 顶点绕序缺陷：实际 guiOverlay 保留 CULL，箭头和四条菱形边均增加方向断言。其余没有已证实的交付阻塞项。
- 沿用上一版缓存编译与 SpecialSource 1.11.0 原映射链重混淆；不是标准 Gradle build。Mixin class 与 refmap 同已安装 0.2.2 逐字节一致，发布 JAR 不含测试类或测试依赖。
- 未进行游戏内、着色器或实际多镜头飞行验收；未重启或重载正在运行的游戏。新增 Java 渲染代码需要完整重启客户端。

## 制品和提交边界

- 源码提交：`7164a7e`（LockOn）。
- 新活动 JAR：`mods/lockon-1.20.1-4.0.0_HDRS0.2.3.jar`，43614 bytes。
- SHA256：`45b52d0fca4b5003a8744c768b3da9cdb6fd5f9b624fb7799e9efc65507b8897`。
- 旧 JAR：`mods/backup/lockon-1.20.1-4.0.0_HDRS0.2.2-before-target-markers-20261115-173252.jar`。
- 仅更换目标 JAR；原有无关工作区改动保留。发布制品继承任务开始时已安装 0.2.2 的现有控制工作区基线，再加本轮标记增量；不宣称单独干净检出此提交可得到相同字节。
- 模组清单已全量生成到工作区；提交仅纳入本轮 LockOn 制品记录和对应统计，不混入其他模组此前的未提交变化。
