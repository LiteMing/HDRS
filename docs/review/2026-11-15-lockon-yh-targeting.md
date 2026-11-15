# LockOn / YH 统一选敌筛选

## 已交付范围

- LockOn 0.2.2 新增通用 `LockOnTargeting`，通过显式外部谓词衔接整合包；模组源码不引用 YH、KubeJS 或 CMDCam。
- 发现候选、Tab、直接 API 锁定与目标保持统一验证资格。Tab 不再临时偏向另一套 vanilla Enemy 列表。
- `getTargetCandidates(player, ignoreAngle)` 是不改锁定状态/轮转列表的只读候选查询，供后续 HUD 使用。
- 实例 `config/lockon-client.toml` 选择 `EXTERNAL`，新增客户端/服务端 `yh_lockon_targeting.js` 适配。
- 本轮没有加入自动标记 HUD、标记开关指令或 Ping Wheel 改动。

## 规则与取舍

1. 复用现有 YH `GrazeHelper.isUntargetedPlayerSpellTarget`，即**无指定目标符卡**的自动选敌规则；不是更宽松的主动瞄准入口 `isValidPlayerSpellTarget`。默认敌对小妖精、已交战/主动指定对象、盟友及 PvP 判断都沿用原方法。YH 的 vanilla `Enemy` 分类本来就覆盖部分平时中立的生物，本轮不另抄表修正。
2. `lock_on_all_entities` 和 `Config.canLockOnAllEntities()` 被移除，一次切换为 `target_filter = HOSTILE | ALL_LIVING | EXTERNAL` 与 `getTargetFilterMode()`。模组独立默认 HOSTILE；整合包显式选择 EXTERNAL。未注册/异常/已清除回调时不回退到另一套选敌。
3. 客户端基础条件仍排除自身、死亡/移除、不同世界、观察者、不可攻击以及任一方向的盟友。几何约束与资格分开：初选按距离/LOS/视角，直接指定忽略角度但仍验证资格/距离/LOS，保持阶段不新增 LOS/角度要求；保留原最小距离开关并补充最大距离检查。
4. 动态交战关系在服务端计算，不假设客户端 Mob.getTarget 含有完整权威状态。仅订阅玩家每 5 tick 扫描一次附近实体，最多约 250ms 关系更新延迟；UUID 集合或维度不变不重发数据。玩家离线或退出 EXTERNAL 时停止对应扫描。
5. 服务端扫描范围为 `min(LockOn 配置范围, YH SPELL_TARGET_RANGE)`，当前 YH 上限为 64 格。范围/视角仍由原 LockOn 配置控制，不为标记另建第二份战斗距离真源。
6. 快照绑定订阅 token、玩家实例、世界实例和维度；换世界、重生、客户端重载清旧数据。服务端重载主动请求重新订阅，不以永久空心跳恢复。UUID 避免实体数字 ID 复用。查询不调用会创建会话的 shouldHurt/tryPlayerDanmakuHit。

## 验证与构建

- 全部 LockOn Java 源码在 mapped Forge 47.3.0 上以 `--release 17` 编译通过；本次提交的独立暂存源码也单独编译通过。
- 真实 Minecraft 实体 Mockito 测试 26 项，覆盖生产筛选与实际 Handler 的只读查询、Tab、直接 API 及目标保持失效。
- Node 103 项、安装版 Rhino 103 项快照生命周期断言通过；真实 Rhino → Java BiPredicate 转换通过。
- 原经典镜头 LockOn 回归 26 场景通过。
- 旧 ForgeGradle 5.1 动态插件缺少可用缓存，未宣称正常 Gradle build 成功。采用缓存 mapped Minecraft 编译全源，按原 SpecialSource 1.11.0 `--live` + 原 MCP→SRG / mixin 映射链生成产物；Mixin 源码未改，复用 refmap 与安装版 0.2.1 逐字节一致。
- 正式 JAR 反向映射后，再于 Java 17 运行生产规则/Handler 的 26 项回归通过。制品不含测试类/依赖。
- BDFL 只读审查通过，无需阻止部署的已证实缺陷。真实游戏收发、进出维度与重载仍待实机确认。

## 部署与提交

- 新活动制品：`mods/lockon-1.20.1-4.0.0_HDRS0.2.2.jar`（33782 bytes）。
- SHA-256：`d2a041d62da624b591fe601a84228bb30d109c6c78b9ced31ce9da8ae479117e`。
- 旧件：`mods/backup/lockon-1.20.1-4.0.0_HDRS0.2.1-before-target-filter-20261115-170709.jar`，旧 SHA-256 `dafcd5da4eada737389ea79f67fdb1b2293dd893bf6cd152e3f7cedda712666f`，34935 bytes。
- `mods-manifest.tsv` 同步两项。YH JAR 和源码未改。
- LockOn 本轮独立提交：`aa7cc7d`。现有工作区中先前的控制/Forge 基线改动保留未混入此提交；制品继承已安装 0.2.1 的现有控制工作区基线，再叠加本轮增量，不宣称从该单一提交干净检出即可复现相同字节。
- 未重启游戏或执行游戏内重载。需要完整重启客户端以加载新 Java API。
