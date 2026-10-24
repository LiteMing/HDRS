# KubeJS 局部工作指引

编辑 Dynamic Stage 关卡模板、结构 NBT、Loquat 区域，或迁移命令方块/红石关卡时，读取本地技能 [stage-nbt-author](skills/stage-nbt-author/SKILL.md)，再按任务需要读取其 references。此技能不适用于无关配方、客户端脚本或底层实体 AI 开发。

继续遵守整合包根 AGENTS.md；涉及模组源码时同时遵守目标工程的 AGENTS.md。技能文件只提供编辑流程，不会由 KubeJS 当作运行脚本加载，也不额外授权替换模组或重建正在使用的实例。
