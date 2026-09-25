    function buildDynamicPreReflexPrompt(activeState) {
        var stateTitle = activeState ? ('【' + activeState.name + '】(' + activeState.desc + ')') : '【空闲/待命】';
        var transitionsText = '';

        if (activeState && activeState.transitions) {
            for (var act in activeState.transitions) {
                transitionsText += '- ' + act + ' (' + activeState.transitions[act] + ')\n';
            }
        } else {
            // 空闲状态下的通用候选
            for (var gAct in globalActionRegistry) {
                transitionsText += '- enter:' + gAct + ' (' + globalActionRegistry[gAct].desc + ')\n';
            }
        }

        return '你是NPC状态机原子决策器。NPC当前正在' + stateTitle + '。\n'
            + '请根据玩家的话，判断是否需要状态转移。\n'
            + '候选操作格式：\n'
            + transitionsText
            + '- defer (推迟决定：涉及腐肉/毒土豆等恶搞争议物品、调侃、或意向不明确，需交由NPC对话表态后再终审)\n'
            + '- keep (保持当前状态不变：包括要求继续当前行为、双重否定催促、或者与NPC互动无关的闲聊)\n\n'
            + '示范：\n'
            + '输入："别烧了，给你块腐肉尝尝" -> defer\n'
            + '输入："今天天气真好" -> keep\n\n'
            + '严格只输出上述一行标识，禁止任何解释！';
    }
