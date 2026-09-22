# CChat 脚本验证与 2026-09-20 审查

“文件加载成功”不能当作“动作可用”。检查分三层，报告必须说明通过了哪一层。

| 层次 | 当前工具 | 能证明什么 |
| --- | --- | --- |
| 纯逻辑与静态检查 | Node `.test.cjs` | 分类、评分、分支断言、V8 语法及已知 `java.io/java.nio` 静态禁用项；不会执行 Rhino 的 `Java.loadClass` 或 KubeJS 回调 |
| 安装版本的 Rhino | `run_cchat_checks.ps1` | 使用安装版 Rhino 执行脚本、`Java.loadClass`、注册回调和场景；替身会拒绝 `java.io/java.nio` class filter 禁止项 |
| Forge/KubeJS 世界 | 尚未自动化 | 实际包装器、注册、物品、碰撞、寻路、Goal 运行与真实 reload |

## 运行

需要 PATH 中的 JDK 17+；不构建或替换模组，不启动游戏，不写存档。

整合包根目录：

```powershell
.\kubejs\tests\run_cchat_checks.ps1
node --test kubejs/tests/creaturechat_rhino_syntax.test.cjs kubejs/tests/reimu_food_roles.test.cjs
node --test kubejs/tests/creaturechat_entity_lifecycle.test.cjs
```

`run_cchat_checks.ps1` 在 Rhino 场景之后还会运行
`llm_error_reload.test.cjs`。它从 `logs/latest.log` 找到最近一次 KubeJS
脚本 reload 边界，只读取之后的 `logs/kubejs/llm.log.error`，并把每条错误
打印出来；没有错误日志文件或本次 reload 后没有错误都明确报告。发现新错误
时 Node 测试失败，避免把旧日志误当成当前脚本问题。

CreatureChat 源码仓库根目录（替换整合包路径）：

```powershell
.\tests\run_cchat_checks.ps1 -PackRoot 'D:/.Minecraft/mchxx/.minecraft/versions/归家之梦ReSt' -ScriptsRoot './examples/kubejs'
node --test tests/kubejs_rhino_syntax.test.cjs tests/reimu_food_roles.test.cjs
```

Rhino 从 `PackRoot/mods` 读取唯一的 Rhino jar，打印文件名和 SHA256；Gson、Commons Lang 使用启动器版本 JSON 指定的版本。默认 Minecraft libraries 在 `PackRoot/../../libraries`，可用 `-LibrariesRoot` 指定。

整合包扫描 server/startup/client 三类目录及子目录中，文件名包含 `creaturechat`、`reimu` 或 `structure_location` 的 `.js`；源码仓库扫描指定示例目录的全部 `.js`。禁用脚本不参与。新增其它命名的相关脚本时须更新筛选规则。缺目录、无输入或失败均返回失败，不能静默通过。

## Rhino 场景的边界

`rhino/CChatRhinoCheck.java` 使用 **dev.latvian.mods.rhino**。`reimu_movement.js` 加载完整的日常和冒险脚本，收集并执行注册的 loaded/tick 回调。`reimu_interaction.js` 加载完整日常、进食、分类和（存在时）LLM 日志脚本，执行右键与食物标签回调；它还明确断言 `java.nio.file.Files` 会被 class filter 拒绝。它们不截取内部函数、不修改生产开关。

GoalSelector、Navigation 是 Java 替身，实际穿过 Rhino 的 Java enum、boolean、参数转换和 `ArrayList` 边界。实体、方块、NBT、事件和 CChat facade 是受控替身。因此并不包含 KubeJS 的 Minecraft 映射、包装器、真实 GoalSelector 调度或世界碰撞。模拟重载会替换监听器并重新求值脚本，同时保留实体及 selector；这不等价于实际 `/kubejs reload`。

当前场景：

- 闲逛 fallback 交回原生 AI；整个观察窗口中 MOVE 可用且没有脚本闲逛导航。
- `moveTo=false` 时，打扫和就寝入口报告失败、回到 idle。
- 打扫和就寝行进超时后，在同一次回调中释放 MOVE，不能将“未到达”当作“已到达”。
- CChat 导航抢占短动作时，立即结束旧日常任务，不刷新旧目标，也不停止新路径。
- 神社短动作锁住 MOVE 时重载两次，清除旧锁。
- 冒险先执行、日常后执行以及两次模拟重载时，日常不抢冒险的 MOVE 控制。

- 空手潜行主手交互仅返回一条完整状态消息，不触发睡眠音效；排除副手、持物、非潜行、其他实体和客户端调用，cancel 的 EventExit 不被捕获。
- 分类脚本与 LLM 日志脚本顶层加载及报告回调不依赖被禁止的 java.nio 类，目录创建和报告写入均被执行。
- 生命周期观察器在已加载区块中把缺失的 CChat NPC 写入可复活记录，重复扫描保持幂等；未加载区块只进入 pending，不会误判死亡。该项由 `creaturechat_entity_lifecycle.test.cjs` 覆盖，尚未替代 Forge 世界中的 discard/模组迁移回放。

这些回归只验证所列回调，不表示全部脚本或所有回调通过实机验收。

## 审查发现与本次处理

1. **P1：闲逛入口可造成永久 MOVE 锁。** 修复前日常脚本关闭 `ENABLE_SCRIPT_STROLL`，但 `triggerStroll()` 仍进入 `strolling` 并锁住 MOVE；唯一的超时退出分支在关闭的开关内。调试入口与进餐失败 fallback 都能触发。已删除停用的脚本闲逛路线，入口改为结束动作、释放控制并等待 YH 原生 AI 调度，不再声称 Goal 已启动。
2. **P1：冒险与日常的 MOVE 所有权冲突。** 冒险先锁 MOVE，日常第一次初始化却无条件解锁；冒险的缓存布尔值仍为 true。已将日常初始化放到神社模式判定之后。这个具体回调顺序已在实际 Rhino 中复现并通过回归。
3. **P2：导航失败也报告启动成功。** `maintainNavigation` 原先忽略 `moveTo` 的 boolean。现已检查返回值，调试入口拒绝失败的导航，行进中拒绝/超时回到 idle 并释放控制。
4. **测试信号失真。** 旧“Rhino static check”实际是 `vm.Script`，没有执行回调；旧 JUnit 使用 `org.mozilla:rhino:1.7.14`，事件注册 mock 直接丢弃回调，未知 Java 类退化成 Object。已纠正标注、消除 Node 测试的固定本机目录，并新增独立的安装版引擎测试。旧 JUnit 仍只算顶层加载检查。

历史代码确实删除过原生 RandomStrollGoal，随后只安装 OpenDoorGoal，通过 tick 手动导航，没有安装其日志所声称的自定义闲逛 Goal。旧 `logs/kubejs/server.log` 的 2026-09-19 23:49 记录与此一致。该日志早于当前冒险模式/修复，不能证明新脚本已被游戏加载。

重新收敛的 YH 0.30.9 恢复 GeneralYoukaiEntity 的 WaterAvoidingRandomStrollGoal 与 RumiaEntity 的 MoveRandomlyGoal，均保留优先级 7。共用地面导航在节点搜索中拒绝赛钱箱、开启竖立活板门以及它们上方的落脚节点；关闭活板门沿用原版。YoukaiEntity 安装 OpenDoorGoal 并允许规划穿过木门。玩法脚本不再设置寻路 malus 或安装/移除原生 Goal。

Shift 查询已移到可随 server scripts 重载的 ItemEvents.entityInteracted；启动脚本只保留 feedCD 反射桥。报告导出通过 KubeJSPaths.dir 与 JsonIO.write。上述 API、空手事件和 EventExit 语义另用当前安装的 KubeJS jar 字节码核对；宿主替身本身不证明 KubeJS 类过滤、事件包装器或真实 reload 正常。

尚未覆盖进餐/背包/座位的完整物品事务与世界路径到达，尤其不能从 Rhino 测试推断赛钱箱/活板门避障已经通过实机验证。

## 后续世界测试应断言什么

建议在独立 Forge/KubeJS 测试世界接入 GameTest，保留真实 YH、CChat、Rhino 版本和神社障碍模板。每项都有 tick 截止时间和失败报告，不能只检查脚本的 `success`、`phase`、`movementLocked` 或一条 loaded 日志。

- 记录 GoalSelector 中的实际类名、优先级、MOVE flags 和 running 状态；区分“已注册”和“正在运行”。不要手动调用 `canUse()` 做只读探针，它可能选择目标并改变状态。
- 检查导航接受结果、实际路径、位置差、目标距离；在固定赛钱箱/开闭活板门场景检查碰撞和期限内到达。原生随机闲逛须控制随机性，单帧 `running=false` 不能判为未安装。
- 从“手上已有物品”启动用餐，确认不会吞物品或重复结算；超时后短任务结束，原生 AI 重新获得运行机会。
- 在移动、拿物品和就座期间分别连续真实 reload 两次，确认旧任务有终态、监听器/按钮不重复、旧实体引用不被继续使用。
- 在神社和冒险间切换，验证控制交接、跟随、无人返回及广播仅一次。

运行游戏层检查前必须明确使用测试世界；本轮尚未运行这层验收，尤其未声称赛钱箱/活板门寻路通过。
