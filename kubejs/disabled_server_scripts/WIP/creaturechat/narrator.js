const CC = Java.loadClass('com.owlmaddie.events.KubeJSEventHelper')
CC.onScriptReload()

// CreatureChat 走自带 LLM 做 NPC 对话
// LLMjs 用独立 Provider 生成旁白
CC.onPlayerReceiveMessage(event => {
    let npcReply = event.getMessage()
    let entityType = event.getEntityType()

    LLM.chat(`为 NPC 对话写一句旁白（不超过20字）：${entityType} 说: "${npcReply}"`, {
        provider: "longcat",
        temperature: 0.8,
        maxTokens: 40
    })
    .maxLength(50)
    .truncateAt(/[。！？.!?]/)
    .tell(event.getPlayer())
})