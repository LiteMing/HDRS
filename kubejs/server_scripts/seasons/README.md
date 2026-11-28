# 幻想乡岁时记与四季节气桥接系统 (Gensokyo Seasons Bridge)

## 1. 系统概述
本目录是连接 **Ecliptic-Seasons（黄道四季模组）** 与 **CreatureChat（AI 对话系统）** 的桥接扩展包。
核心功能是将 Minecraft 世界的时间流逝与节气变换，翻译为符合《东方 Project》原作世界观的季历信息（第百三十季、四季之月、二十四节气、时令节日活动），并按实际节期动态注入 NPC 对话上下文。日历来自模组 API；活动文案属于整合包设定，不是对现场天气、NPC 动作或宴会生成情况的观测。

---

## 2. 文件夹目录结构
```
seasons/
├── cchat_seasons_bridge.js      # 核心 KubeJS 桥接脚本（时令计算、感知夹具发射、世界知识同步）
├── gensokyo_festivals.json      # 幻想乡岁时记节日活动配置表（可手动自由增删改）
└── README.md                    # 本交接与架构文档
```

---

## 3. 双重注入技术架构

### (1) 瞬时感知夹具 (Perception Fixture: `cchat:seasons_environment`)
- **注入时机**：玩家向 NPC 发送对话消息时（通过 `KubeJSEventHelper.onPlayerSendMessage` 监听）。
- **作用**：把当前时令写入目标 NPC 的感知缓冲。安装版普通 CHAT 最终只保留六条夹具；原生观察与交谈/座位候选可将日历挤出，因此夹具成功发送不等于已进提示词。独立 WORLD 当前日历入口提供日历知识。优先读取 NPC 所在维度；该维度未启用四季时回退主世界。
- **呈现样例**：
  ```
  [cchat:seasons_environment] 【时令】第百三十季·冬之月（仲冬），冬至第2/7天。今日节庆：冬至·暖炉与温泉。
  ```

### (2) 动态世界知识库 (Curated World Knowledge)
- **当前日历（gensokyo_current_calendar）**：不论是否节日，常驻提供主世界当前季历、季节、节气、节气内日期及今日活动状态；空关键词表示常驻候选，仍受知识总条数限制。与六条感知夹具窗口独立。根目录及两个存档现有知识开关为 enabled=true、maxInjectedEntries=8。
- **对话前刷新**：玩家消息事件在本次请求生成前同步主世界日历，跨日后下一次玩家对话前读取最新 API；非四季维度的默认日历仍明确标为主世界。日历来源是游戏 API，原版 Day 只是存档经过天数。
- **同步机制（v4/v5）**：脚本重载/世界加载时初始化；玩家发起对话前按需读取 EclipticSeasonsApi。日期、节气或配置签名变化时才核对并更新 WORLD 知识。没有 ServerEvents.tick、重复定时器或每分钟文件复核。
- **插拔逻辑**：
  - **节日当天**：调用 `WorldKnowledgeEditor.upsert` 写入当前存档 WORLD 作用域的固定条目，不修改 GLOBAL 知识。
  - **非节日或节日过后**：调用 `WorldKnowledgeEditor.delete` 自动清理条目。
- **一致性**：初始化或签名变化时读取持久化快照，清理旧节日；仅管理 gensokyo_current_calendar 与 gensokyo_active_festival。失败不缓存成功，下次玩家对话或显式同步重试。
- **缓存**：同一服务器且日历/配置签名不变时直接返回，不因墙钟经过时间而读取知识文件。手工修改/删除这两个受管条目后，可显式调用 global.cchatGensokyoCalendar.syncKnowledge(server, true) 强制核对；配置重载会清除签名缓存。

---

## 4. 节日配置表说明 (`gensokyo_festivals.json`)

每个节日对象必须有唯一 id、非空 name 和 knowledge_statement。season 与 term 可省略；同时指定时必须属于同一季节。示例可直接作为 JSON 使用：
```json
{
  "id": "toji",
  "name": "冬至·暖炉与温泉",
  "season": "WINTER",
  "term": "WINTER_SOLSTICE",
  "day_in_term": 0,
  "knowledge_statement": "冬至时节有围炉、火锅等活动设定。",
  "suggested_topics": ["被炉", "火锅"]
}
```

suggested_topics 目前仅为保留字段，不参与检索或动作执行。多个活动同时匹配时，采用配置数组中最靠前的一项。

### `day_in_term` 天数匹配规则：
- `0`（或 null、或省略）：**整个节气期间持续生效**（例如在 7 天的冬至节气里均作为时令活动）。
- `[1, 2]`：**指定天数生效**（1-indexed，例如节气前 2 天生效）；数组也支持 -1 表示最后一天。
- `1`：**仅第 1 天生效**。
- `-1`：**节气最后一天生效**（例如大晦日跨年除夕）。

配置中的正整数不做夹限：若当前节气总天数短于指定日期，该日期不会触发。盂兰盆沿用处暑（END_OF_HEAT）第 2/3 天，按模组定义归入 AUTUMN，修复原 SUMMER 与处暑互斥导致永不生效的问题。

---

## 5. 接口与重载

- 使用内置 JsonIO.readString(path) 读取配置，再转成 JS 对象；不要加载受服务端类过滤限制的 java.io / java.nio 类。
- Java API 使用 Java.loadClass；感知源注册及夹具发送均检查 OperationResult.isSuccess()。夹具字段使用 observedAt，而不是会被 CChat 拒绝的 timestamp，并包含 subject、observerNpcId、authority 和 dimension。
- WorldKnowledgeEditor 的 snapshot、upsert、delete 使用当前快照 revision 作乐观并发校验；失败后重新读取，不用空 revision 覆盖现状。delete 最后一个参数为确认删除，只对本脚本保留的固定 ID 传 true。
- 已核对安装版本 Ecliptic Seasons 0.15.5：getSolarYear 首年为 1，偏移 129 后为第百三十季；getDayInTerm 为 0-based，展示及配置匹配统一加 1。无效的 NONE/日期不会作为可靠快照使用。
- 全局 API：global.cchatGensokyoCalendar.getSnapshot(level)、reloadConfig()、syncNpc(npcId, level, server)、syncKnowledge(server, force)。force=true 强制核对持久化知识；默认仅签名变化时核对。配置无效时仍同步可靠日历，但返回 false 表示节日同步未完成。
- KubeJS 的 LevelKJS#kjs$getDimension 映射为 dimension 属性，值是 ResourceLocation，不能调用 level.dimension()。桥接同时支持属性形式与原生 Java 的 dimension() / ResourceKey.location()，元数据提取异常也不会丢弃有效日历。
- Java 不可变集合：WorldKnowledgeEditor.Snapshot.entries 和感知回读返回 List.copyOf 的包私有实现。必须先 new java.util.ArrayList(list)，再调用 size/get，不能直接反射调用 ImmutableCollections$List12/ListN。
- 夹具 summary 超过 256 字符时缩短，仅限夹具摘要；WORLD 节日条目保留完整活动文案，当前日历文案也受接口 4000 字符上限保护。首次发送后从共享缓冲区回读，成功记录一次，失败按原因限频。
- 状态源 global.cchatEntityStateSources.seasons 保留既有季节与 FESTIVAL_ACTIVE 状态，并明确列出不可读取日历时的 UNKNOWN。

修改脚本或活动表后，可在游戏执行 /reload。只改活动表时，也可在服务端 KubeJS 上下文调用 global.cchatGensokyoCalendar.reloadConfig()，随后调用 syncKnowledge() 立即同步，或等下一次玩家对话。这些 JS 调用不是直接输入聊天框的 Minecraft 命令。

配置缺失、JSON 无效、ID 重复、季节/节气矛盾或非法日期会记录错误并缓存为不可用，避免每次请求重复读配置文件。此时仍可提供可靠日历，但不会断言无节日或删除已有知识；修正后需 reloadConfig() 或 /reload。合法空 festivals 数组明确表示不安排活动，可清除旧节日条目。

### v5 简短正文与节庆事实注入

- 当前日历与感知摘要只含纪年、季节/亚季、节气日期及节庆名称。普通日例：
  【时令】第百三十季·冬之月（孟冬），立冬第1/7天。今日无节庆。
- 删除“询问日期以此为准”“原版 Day”“不代表现场已举办”等附加说明。配置不可用时仅写“节庆未知”。
- 完整活动设定只存放在 gensokyo_active_festival，不重复写进当前日历或感知摘要。
- 日期与季节取 EclipticSeasonsApi；九个节庆的 id、名称、season/term/day_in_term 和 knowledge_statement 定义在 gensokyo_festivals.json。节庆日期是整合包的规则，不是由模组推算真实公历或农历节日。
- 按配置数组顺序匹配，取第一条同时满足 season、term 和 day_in_term 的活动。0/省略表示整个节气，正整数为节气内日期，数组表示多个日期，-1 表示节气末日；同时填写 season/term 时必须一致。
- 世界加载、运行中脚本重载或玩家对话前读取日历；内容变化时调用 WorldKnowledgeEditor.upsert 写入当前存档 WORLD 的 gensokyo_current_calendar 和匹配的 gensokyo_active_festival。空关键词使这两个条目成为常驻检索候选，仍受 CChat 知识总条数上限约束。普通日自动 delete 活动条目，保留当前日历。
- suggested_topics 当前仅保留为配置资料，不参与提示词生成或执行。此链路只设置 NPC 可读的节庆背景，不会自动搭建场景、召集 NPC、发奖或执行活动行为。
- v5 已落盘且 Node 44/44 与安装版接口联测通过；加载标记 calendar-brief-context-v5，仍需 /reload。本轮未修改九条活动规则或文案。

### v4 按需刷新与事件限制

黄道四季现有 SolarTermChangeEvent 仅在 SolarDataManager.sendAndUpdate 中 changeSolarTerm 为 true 时发布，即整节气切换，不能用它覆盖每日日期推进。已核对源码与安装版事件类；未伪造逐日事件，也未用新计时器替代旧轮询。

无人交互时知识库正文保留上次快照；下一次玩家对话前读原模组 API 并更新。NPC 自主交谈没有经过玩家消息钩子，本版不承诺其启动前自动刷新日历。状态源 getSnapshot/read 按调用实时读取 API。若业务要求日期改变瞬间刷新所有被动上下文，应由模组提供逐日变更事件后再订阅。

v4 文件已落盘，回归通过；此前 ENTRY 13 证明 v3 实机生效，不代表 v4 已加载。本轮未代执行 /reload。

## 6. 故障链、验证与实机验收（2026-11-02）

已核对 D:/IdeaProjects/Ecliptic-Seasons 的 EclipticSeasonsApi、SolarDataManager，和 D:/IdeaProjects/creature-chat 的 EntityChatData、RequestPerceptionSnapshot、ContextBuilder、WorldKnowledgeEditor 与 KnowledgeRetriever，并与安装 JAR 对照：

1. 18:47:35 上轮修复已加载；18:47:42 起因 KubeJS dimension 是属性而非函数，快照失败。第一次离线测试未覆盖此形状。
2. 18:54:34 dimension-property-fix 已加载；18:54:41 知识同步遇到 ImmutableCollections$List12 反射权限错误，现已改为 ArrayList 复制。
3. ENTRY 9 仍缺失时令：即使成功发出，七条候选也会被最终六条窗口淘汰。已在安装 JAR 的真实请求合并/筛选/渲染中复现，不能再把 emit 成功当成模型已收到证据。
4. 旧版 calendar-world-context-v3 新增常驻 WORLD 当前日历，保留节日插拔与原夹具；不改模组 JAR，不抢占或覆盖其他感知源。

回归入口：

    pwsh -NoProfile -File kubejs/tests/run_seasons_bridge_checks.ps1

- Node 44/44：九个活动、日期边界、非法配置、重试、缓存、维度、Java 集合及夹具限额；新增无 tick 注册、空闲无读取、世界加载/运行中脚本重载初始化、同日无周期复核、API 日期/节气/年数/节气长度变更和下次对话重试。
- 安装版 Rhino 和 OperationResult：验证真实 Java getter/原生方法、枚举、List.copyOf、ArrayList 和 record 互操作。
- 安装版 PerceptionBuffer、RequestBoundFixtureFilter、ContextBuilder：验证夹具实际接受、共享 TTL 合并，并复现六条窗口丢失日历。
- 安装版 KnowledgeRetriever：验证当前日历条目可对 Deepseek鲸鱼娘和 baka灵梦匹配。Minecraft、JsonIO 宿主和知识落盘仍是测试替身，未修改实际存档。
- JDK 17 源码启动模式执行，未留下编译产物或反编译文件。

实机验收：

1. 游戏执行 /reload，日志应显示 calendar-brief-context-v5。
2. 运行中脚本重载或世界加载时初始化日历；首次玩家对话的夹具同步另有“发送并回读成功”日志。不再等待五秒，也不定时检查。
3. 再询问“今天什么日子”，检查新 LLM 请求的 [Curated World Knowledge] 中出现“世界时令”和真实季历/节气；感知部分仍可能没有 cchat:seasons_environment，这是六条窗口的既有行为。
4. 普通日保留 gensokyo_current_calendar；节期切换正确插入/清除 gensokyo_active_festival。不得只以 NPC 一次措辞或离线通过宣布验收。

### ENTRY 13 实机回执（2026-11-02）

- latest.log 确认：19:06:19.138 加载 calendar-world-context-v3；19:06:25.831 当前季历 WORLD 知识同步成功，内容为第百三十季、小寒第 4 天；19:06:36.782 灵梦 UUID 91a29365-d651-496c-8d38-6223d51b7c55 的时令夹具发送并回读成功。
- 用户提供的 ENTRY 13（requestId 1bad155f-5e3f-4d14-b79b-875cb3a36306）同时在 Curated World Knowledge 与 cchat:seasons_environment 中包含第百三十季、冬之月（季冬）、小寒第 4/7 天、今日无活动；NPC 对“现在什么节气”回答“小寒”。当前普通日历注入及本次问答已获得实机证据。
- 节日切换、跨日刷新、其他 NPC 和其他维度尚未在此回执中实机验证；原有自动化覆盖不能替代这些实机检查。
- 本次模型回复仍有独立输出问题：未输出所要求的 voice JSON，并声称“屋檐底下都结霜了”，现有感知不能支持该现场断言。未将它们计为日历桥接验收结果。
