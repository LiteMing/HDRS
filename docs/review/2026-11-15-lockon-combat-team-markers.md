# LockOn 战斗显示、队伍颜色与 Ping Wheel 移除

后续修正：0.2.5 移除了下述玩家弹幕战总门槛，改为仅按 YH 的逐实体敌我结果显示普通战斗与弹幕战目标；当前规则见 `2026-11-15-lockon-client-marker-config.md`。本文保留 0.2.4 的交付历史。

## 已交付行为

- 部署 LockOn `4.0.0_HDRS0.2.4`。当前整合包 EXTERNAL 模式下，玩家不处于 YH 战斗状态时，隐藏自动菱形、普通屏外箭头及手动锁定目标的屏外箭头。
- 战斗状态复用已有 `YHStgApi.isInDanmakuSession`：手动开启的 YH 战斗模式、妖怪会话或 PvP 对手任一存在即为战斗中，不要求已经出现敌人。
- 显示条件独立于允许锁定的目标集合。非战斗时仍可手动锁定；原有世界空间锁定准星不变，不代玩家开关战斗或解除锁定。
- 对战中，小菱形与边缘箭头使用目标的原版计分板队色。锁定目标也沿用队色，并保留双箭头形状；盟友仍按已有 YH/LockOn 筛选排除。
- 无队伍或队伍未设置颜色时回退配置颜色，保留原有 alpha。黑色、深蓝等深色队伍使用浅描边，亮色使用深描边，RGB 队色本身不变。队色变更直接读取客户端原版同步的计分板，不增加自定义网络包。
- `/lockon markers on|off|toggle` 继续控制本地自动标记偏好，战斗显示条件优先于此偏好。

## 接口、脚本与性能取舍

1. LockOn 新增通用 `TargetMarkers.setExternalVisibility(Predicate<Player>)` / `clearExternalVisibility()`，没有导入 YH、KubeJS、CMDCam 或 DBR 类。外部条件异常时隐藏标记并仅记录一次日志；释放回调恢复独立模组显示行为。
2. 服务端 `server_scripts/battle/yh_lockon_targeting.js` 仅在原有订阅和每 5 tick 扫描中附加一次只读战斗状态查询，将 `inCombat` 纳入快照及变化 key。目标集合相同但进出战斗仍会推送；无变化不额外发包，不调用会创建会话的伤害接口。
3. 客户端 `client_scripts/yh_lockon_targeting.js` 初始显示状态为 false；有效 token、玩家实例、世界实例及维度匹配后才采用快照。回调在重新订阅、脚本重载与登出时释放/重建；渲染每帧只读取缓存布尔值。
4. 非战斗停止额外客户端标记扫描，投影与 GUI 绘制均重新检查显示条件。原有服务端 EXTERNAL 选敌扫描继续服务手动锁定。战斗变化最多约 5 tick / 0.25 秒加网络延迟；进入战斗后的普通目标重新发现另有客户端最多 5 tick。离开战斗收到快照后不再等待客户端候选扫描。
5. YH 显示条件随当前 EXTERNAL 订阅安装。主动切换为 HOSTILE/ALL_LIVING 时会释放 YH 回调，恢复 LockOn 独立行为；本轮未把 YH 状态写进原生默认规则或另加一套战斗开关。
6. 保留上一版真实渲染矩阵投影、64 格范围与玩家 LOS 规则。重叠箭头仍不聚类，正后方仍约定向下，未加入旋转平滑。

## Ping Wheel 清理

- 活动 `mods/Ping-Wheel-1.12.1-forge-1.20.1.jar` 已移至 `mods/backup/Ping-Wheel-1.12.1-forge-1.20.1-removed-marker-replacement-20261115.jar`，遵守旧模组只放 mods/backup 的规则。
- 删除 `kubejs/assets/pingwheel/textures/ping.png`（157 bytes）、`config/pingwheel.json`、`config/pingwheel.server.json`。
- 删除 `config/keymap-keys.json` 中专用按键条目，以及本地 `options.txt` 中两条 Ping Wheel 按键。没有专用 Ping Wheel KJS 脚本可删。
- 活动 KJS、配置和 options 搜索无 Ping Wheel 引用。保留历史交付文档、JAR 备份和无关用户改动。

## 验证与构建

- 全部实际工作区源码及本轮暂存提交的独立源码均用 Java 17 / cached mapped Forge 47.3.0 编译通过。
- 最终发布 JAR 反向映射后：生产选敌 26、投影 131、显示门控/队色/命令/生命周期/GUI 绕序 40，共 197 项通过。覆盖非战斗隐藏普通与已锁定箭头、保留手动锁定、进出战斗、异常隐藏、无队伍/RESET/红蓝绿黑队色、锁定 alpha、深色描边。
- Node 与已安装 Rhino 的真实整合脚本回归各 145 项通过，含目标集合不变的战斗切换、初始非战斗、身份绑定、重载与登出；真实 Java BiPredicate 和 Predicate 转换通过。
- BDFL 最终只读审查未发现新的已证实阻塞项。安装版 YH JAR 已确认存在所调用接口；YH 源码和 JAR 未改。
- 沿用已记录的缓存编译与 SpecialSource 1.11.0 原映射链重混淆，不是标准 Gradle build。Mixin class 和 refmap 同 0.2.3 逐字节一致；发布包不含测试类或测试依赖。
- 未进行游戏内 HUD、多人联机和着色器验收，未代重启或热重载。需要完整重启客户端加载新 Java API；本地单机重启也会重新加载服务端脚本。

## 制品与提交边界

- LockOn 源码提交：`89acf4f`。
- 活动 JAR：`mods/lockon-1.20.1-4.0.0_HDRS0.2.4.jar`，44453 bytes。
- SHA256：`9b7cdb4ff64057615e026084075991f8f39a36cc0319d99eff8665c82139857a`。
- 旧 LockOn：`mods/backup/lockon-1.20.1-4.0.0_HDRS0.2.3-before-combat-team-markers-20261115.jar`。
- 制品继承任务开始时已安装 0.2.3 的控制工作区基线，再叠加本轮增量。原有无关改动不混入提交，不宣称单个干净源码提交可复现同字节。
- 模组清单已全量生成到工作区，提交仅纳入本轮 LockOn/Ping Wheel 制品记录及对应统计。脚本清册只追加本轮记录。
