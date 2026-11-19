# 给 YH 弹幕绑定 Photon 特效

整合包通过 YH 0.38.0 的客户端弹幕接口播放 Photon 特效。默认规则覆盖 Dynamic Spell、内置符卡及普通物品生成的物品弹、文字弹和激光。激光的默认特效跟随发射实体的位置，不沿整条光束布置。

1. 在游戏里运行 `/photon_editor`，打开 `tools/yh-vfx/projects/` 下的 `birth.fxproj`、`trail.fxproj` 或 `vanish.fxproj` 作为模板。
2. 调好后用 **File → Export → FX** 导出。把 `.fx` 放到 `kubejs/assets/<命名空间>/fx/` 或资源包里的 `assets/<命名空间>/fx/`。例如 `kubejs/assets/rest/fx/danmaku/custom_trail.fx` 对应 `rest:danmaku/custom_trail`。
3. 把规则 JSON 放进同一资源包的 `assets/<命名空间>/yh_vfx/`。整合包自带 `kubejs/assets/rest/yh_vfx/default.json`，可复制后为特定弹种、物品或数据符卡改写。按 `F3+T` 重载客户端资源后再发射测试。

```json
{
  "format": 1,
  "priority": 10,
  "match": { "spell_id": "mypack:my_spell" },
  "spawn": "rest:danmaku/birth",
  "trail": "rest:danmaku/custom_trail",
  "remove": "rest:danmaku/vanish"
}
```

| 筛选字段 | 值 |
| --- | --- |
| `entity_type` | 弹幕实体 ID，例如 `youkaishomecoming:item_danmaku` |
| `item_id` | 弹丸自身携带的物品 ID。文字弹没有此字段值 |
| `spell_id` | 数据符卡定义 ID。Java 内置符卡及直接发射的弹幕可用上面两个字段绑定 |

每个筛选字段可写一个 ID 或一组 ID。字段之间须全部匹配，同一组命中一个即可。每发选择一条规则，按 `priority` 从大到小，平级按规则资源 ID 的字典顺序。默认规则优先级为 `-100`。三个阶段均可省略，省略的阶段不播放。阶段全部省略的规则可用来屏蔽特定弹幕的默认特效。格式或资源有误时，客户端脚本日志会给出规则或资源 ID。

`spawn` 在客户端收到新弹幕时播放，`trail` 跟随弹幕位置，`remove` 在弹幕离开客户端时播放。寿命结束、清弹或实体离开追踪范围都可能触发 `remove`，因此适合做通用消散。换世界和重载会清理现有特效。重载后已存在的弹幕只恢复拖尾。把想继承弹幕颜色的发射器命名为 `tint`，颜色会乘到该发射器的原色上。

在 48 格范围内启动特效。适配层最多追踪 64 发，同时保留 96 个 Photon runtime、128 个发射器，共预留 768 个粒子槽。`spawn` 和 `remove` 用非循环发射器，最多播放 60 tick。拖尾发射器的历史长度上限为 32 tick，单个粒子发射器的粒子容量上限为 64，每份资源最多四个发射器。额外的子发射器和每粒子拖尾当前不支持，可使用独立的 Trail Emitter。日常 tick 只更新已跟踪弹幕，初次进世界或资源重载才枚举现存弹幕。所有表现均在客户端播放，YH 仍负责弹幕模拟。

首次安装后完整重启客户端。YH 网络协议为 6，联机服务端和客户端需要同一构建。默认资源的原生解析和 runtime 创建已验证。内置符卡、普通物品、Dynamic Spell 的实际观感，以及 Helian 光影下的显示还需在游戏内验收。
