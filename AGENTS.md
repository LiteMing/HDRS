# Agent Rules

1. **唯一规则基准**：涉及本整合包（`归家之梦ReSt`）的 JAR 替换、脚本修改与提交治理，**统一以本文件（`归家之梦ReSt/AGENTS.md`）为准**；如与其他模组源仓库的 `AGENTS.md` 存在冲突，整合包侧操作按本文件执行。
2. 不要把反编译文件乱放，看完就删掉。
3. 更新模组时候旧模组放进 `mods/backup`，而不是其他任何地方。
4. Forge 整合包可以直接替换 `mods` 中的目标模组，替换不影响已经运行中的游戏实例（下次重启生效）；操作时只动目标 JAR，旧 JAR 移入 `mods/backup`，并同步更新根目录 `mods_lock.json`。
5. **多 Agent 目录归属与隔离提交准则（零新建仓库、垂直自治）**：
   - `kubejs/server_scripts/cchat/`（含 `cchat/wishes/`，除跨模组 `bridge_*.js` 外）→ **CChat 垂直会话**负责；
   - `kubejs/server_scripts/body_contact_*`、`touch_*`、`skin_care.js`、`massage_contact.js`、`weather_wipe.js` → **MMD / 触摸垂直会话**负责；
   - `kubejs/server_scripts/battle/` → **战斗 / 东方归家垂直会话**负责；
   - 跨模组 `bridge_*.js` 与整合包配方/任务 → **整合包集成会话**负责（只调用公开 `CreatureChatEvents.*` / `global.*`，不跨目录修改他方私有实现）。
   - **提交纪律**：每个会话只修改自己归属的文件；在本仓库提交时必须显式 `git add` 本次改动文件（严禁 `git add -A`），不得覆盖或回滚其他会话的未提交修改。
   - **版本锁定**：替换核心自研/魔改模组 JAR 时，同步更新根目录 `mods_lock.json` 中该模组的 `jar / version / sha256 / source_commit`，并与对应脚本改动一起提交，避免“新脚本跑在旧 JAR 上”。
6. **架构分层准则（脚本层 vs 模组层）**：
   - 轻度逻辑（对话、任务发奖、胶水事件）走 **KubeJS 脚本**；中度以上且与实体强相关的底层交互（持续伴飞、寻路、物理调度、渲染）**优先在对应模组层解决**，避免在脚本层死磕被原版物理阻尼刹死的问题。详见 [docs/ARCHITECTURE_AND_LAYERING_GUIDE.md](file:///D:/.Minecraft/mchxx/.minecraft/versions/归家之梦ReSt/docs/ARCHITECTURE_AND_LAYERING_GUIDE.md)。
   - 模组开发必须在专属基准仓库（如 `Youkai-Homecoming-hd-stable`、`voxy-thirdparty-java17`）进行，严禁使用废弃实验分支。
7. **专有业务领域文档索引**：
   - CChat/灵梦 KubeJS 脚本库逐文件实况清册（新增/改动脚本后必同步）：[docs/creaturechat/CChat_SCRIPT_LIBRARY_INVENTORY.md](file:///D:/.Minecraft/mchxx/.minecraft/versions/归家之梦ReSt/docs/creaturechat/CChat_SCRIPT_LIBRARY_INVENTORY.md)
   - CChat Observer/Action 总目录：[docs/creaturechat/OBSERVER_AND_ACTION_CATALOG.md](file:///D:/.Minecraft/mchxx/.minecraft/versions/归家之梦ReSt/docs/creaturechat/OBSERVER_AND_ACTION_CATALOG.md)
   - CChat 随从 AI 与动作开发踩坑指南：[docs/creaturechat/COMPANION_AI_AND_ACTION_SCRIPTING.md](file:///D:/.Minecraft/mchxx/.minecraft/versions/归家之梦ReSt/docs/creaturechat/COMPANION_AI_AND_ACTION_SCRIPTING.md)
   - CChat 角色与世界观讨论备忘：[docs/creaturechat/DISCUSSIONS_TIME_LIFESPAN_AND_WORLDVIEW.md](file:///D:/.Minecraft/mchxx/.minecraft/versions/归家之梦ReSt/docs/creaturechat/DISCUSSIONS_TIME_LIFESPAN_AND_WORLDVIEW.md)
   - 灵梦灵力/冒险/弹幕特训系统设计：[docs/creaturechat/REIMU_SPIRIT_ADVENTURE_AND_TRAINING_SYSTEM.md](file:///D:/.Minecraft/mchxx/.minecraft/versions/归家之梦ReSt/docs/creaturechat/REIMU_SPIRIT_ADVENTURE_AND_TRAINING_SYSTEM.md)

8. **LLM 提示词前缀缓存经验**：
   - Provider 命中按精确 token 前缀统计，不按语义、NPC 身份或本地稳定性标签推断。共享 output/base/Bridge 协议要先于 public/private、玩家、角色和请求动态区块；私聊强制合同不能放在所有私聊的首 candidate。
   - public/urge 不得为了缓存收益接收私聊专属字段。提示词重排必须保持 offer、allowlist、parser 和 required/预算语义不变，并以最终已解析 candidate 顺序定位插入边界。
   - 复核必须同时记录 provider `cache_hit_tokens` 和离线 tokenizer LCP，区分同角色同 voice、跨角色和跨 voice addon；llm-core stable-prefix 仅是本地诊断。取舍、测试入口和未完成实机命中率回执记录在 CChat 的 `docs/plans/`，不把偶发 Bridge voice 格式问题混入缓存修复。
- 改动触摸工具（`touch_tools*`、`clothes_mending`、`injury_care`、`surface_care_tools`、`surface_brush_state`、工具总线）或它们调用的 MmdSkin / Item Drag 接口后，提交前必须跑 `pwsh -File kubejs/tests/run_touch_regression.ps1` 并全部通过。`touch_tools_e2e` 让真实客户端脚本直连真实服务端脚本，笔画必须落到服务端效果（缝合、擦除、上色）才算过。
