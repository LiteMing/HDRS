function buildDynamicPreReflexPrompt(activeState) {
    const transitionsText = Object.entries(activeState.transitions)
        .map(([k, v]) => `- ${k} (${v})`).join('\n');

    return `你是NPC状态机原子决策器。NPC当前正在【${activeState.name}】(${activeState.desc})。
请根据玩家的话，判断是否需要发生状态转移。
候选操作格式：
${transitionsText}
- defer (推迟决定：涉及腐肉/毒土豆等恶搞争议物品、调侃、或意向不明确，需交由NPC对话表态后再终审)
- keep (保持当前状态不变：包括要求继续当前行为、双重否定催促、或者与NPC互动无关的闲聊)

示范：
输入："别发呆了，跟我走" -> exit:FOLLOW
输入："别弄了，给你块腐肉尝尝" -> defer
输入："今天天气真好" -> keep

严格只输出一行标识，禁止任何解释！`;
}
