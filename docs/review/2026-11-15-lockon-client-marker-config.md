# LockOn 0.2.5：普通战斗标记、桥接刷新与发布修复

## 最终显示规则

图标依据逐实体敌我关系显示，不要求玩家进入 YH 弹幕战。
`GrazeHelper.isUntargetedPlayerSpellTarget` 本身已经允许普通敌对怪物、敌对小妖精及当前与玩家交战的 NPC，排除和平中立 NPC 与盟友。
此前在此结果上再叠加 `isInDanmakuSession(player)` 会错误地隐藏普通战斗目标；现已删除该全局条件及其 `combat_only` 配置，不复制另一套敌我表。

服务端快照仅同步维度、订阅 token 和允许的目标 UUID。它不再查询或同步玩家弹幕战状态。客户端只安装 EXTERNAL 目标筛选回调，不再安装全局显示门槛。
中立 NPC 对玩家敌对时，沿用 YH 的 `youkai.targets`、会话或 `Mob.getTarget()` 等权威判定；恢复中立后在后续快照中移除。
YH 将部分原版 `Enemy` 类别的中立生物也归为默认敌对，这是现有符卡规则；本轮不另外重定义。

## 客户端配置

位置：`config/lockon-client.toml`，Forge `CLIENT` 类型，各玩家独立保存。

```toml
[target_markers]
auto_mark_targets = true
offscreen_indicators = true
```

- `auto_mark_targets`：整项新图标功能总开关。关闭时同时停止客户端自动扫描、隐藏自动菱形和所有新增屏外箭头；保留手动锁定及原世界空间锁定准星。
- `offscreen_indicators`：单独控制屏外箭头；关闭后画面内自动菱形仍可显示。
- `/lockon markers on|off|toggle` 保存同一本地总开关；`rendering.render_icon` 继续控制原锁定准星。
- 队色继续读取原版计分板，锁定目标保留双箭头形状。范围受 YH 64 格上限及 LockOn range/LOS 限制。

## 两项已证实的技术错误

1. `logs/kubejs/server.log` 在 18:18:33 起报告 `getGameTime()` 不可用，导致首次订阅后的敌我关系无法刷新。现改为每订阅玩家累计五次 `PlayerEvents.tick` 后扫描；订阅立即扫描、重订阅重置计数、登出/退订释放状态。测试删除了不存在方法的 mock，逐次触发实际数量的 tick。
2. `crash-2026-11-15_19.03.22-client.txt` 报告 `Player.isAlive()` 的 `NoSuchMethodError`。原 SpecialSource 命令以 `java -jar ... --live` 启动，未向继承解析提供 mapped Minecraft 依赖，实际旧包漏转 28 个成员引用。现使用 `java -cp` 提供完整依赖，并直接对已安装 Forge 47.4.16 的 SRG 定义检查最终 JAR。反向映射功能测试会掩盖此类遗漏，不能单独证明发布符号正确。

原生仓库新增 `tools/reobfuscate-release.ps1` 和 `tests/RuntimeLinkageCheck.java`：候选文件先通过直接 SRG 符号检查，才移动为最终发布名；失败清理本次候选，不产生最终输出。沿用缓存 javac + SpecialSource，不声称标准 Gradle build 通过。

## 分层、性能和验证边界

- 渲染及总开关在 LockOn，YH 敌我解释在 KJS。保留通用 `setExternalVisibility` API 供显式集成使用，但本整合包不安装它；原生没有新增 YH/KubeJS/CMDCam 硬编码依赖。
- 服务端与客户端额外扫描各为五 tick，普通目标刷新最坏约十 tick 加网络延迟。无订阅不做服务器扫描，快照只在内容变化时发送；总开关关闭后服务器筛选仍服务手动锁定。
- 不以放宽资格、调用伤害接口、强制进入弹幕战、取消生命检查或硬编码 SRG 名称绕过问题。没有修改 YH 源码或制品。
- 直接 SRG 检查覆盖 Minecraft owner 的方法、字段及方法句柄，核对继承、描述符和 static/instance 类型；不替代访问变换、Mixin、HUD、着色器和实机战斗验证。
- 新测试直接读取已安装 YH 的纯选敌策略，验证普通敌对/小妖精可在未交战时被选中，和平 NPC 排除、交战 NPC 纳入；安装版 Rhino 的 Java 引用恒等比较也通过。

## 交付回执

用户要求修正在同一小版本内完成：撤回额外发布提交，全部 amend 到 `0.2.5`；不保留额外小版本发布记录。旧失败制品仅归档到 `mods/backup`，不在活动目录加载。

- 原生提交：`825cdaa`，已 amend 到 `0.2.5`，父提交仍为 `89acf4f`；额外版本发布提交已撤回，未推送远端。
- 活动制品：`mods/lockon-1.20.1-4.0.0_HDRS0.2.5.jar`，44,452 bytes，SHA-256 `9d834c84557f85961e73dc96cde684eab52bebce344e59dd463302c1f6114823`。复制后已重新核对哈希，活动目录仅此一份 LockOn。
- 备份：旧失败 `0.2.5` 保留在 `mods/backup/lockon-1.20.1-4.0.0_HDRS0.2.5-before-runtime-linkage-fix-20261115.jar`；替换前候选归档为 `mods/backup/lockon-runtime-linkage-candidate-before-amend-20261115.jar`，均不加载。
- 发布包功能回归共 202 项（资格 26、投影 131、生命周期/显示 45），Node 与安装版 Rhino 桥接各 115 项，直接 SRG 链接检查覆盖 104 个唯一 Minecraft 成员引用，均通过；安装版 YH 纯策略、Rhino Java 引用恒等与 Java 函数接口互操作检查通过。原生索引源码已独立导出并编译，最终只读审查通过。
- 已手动运行清单生成器；提交仅记录本轮 LockOn 活动件及两个备份的变化，其他现存模组差异留在工作区。未使用会自动暂存整张清单的提交钩子，避免夹带无关改动。

未代重启或热重载；Java 制品更换及删除旧全局显示回调后需完整重启客户端，尚待实机普通战斗与 NPC 对战图标回执。上述自动检查不等同于完整游戏启动或 HUD 实机验收。
