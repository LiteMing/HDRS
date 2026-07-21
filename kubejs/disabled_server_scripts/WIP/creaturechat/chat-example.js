
    
    // Get the helper class via reflection
    const KubeJSEventHelper = Java.loadClass('com.owlmaddie.events.KubeJSEventHelper');

    // Listen for player messages
    KubeJSEventHelper.onPlayerSendMessage(event => {        // Cancel messages containing "bad word"
        // if (event.getMessage().contains("badword")||event.getMessage().contains("<")) {
        //     event.setCancelled(true);
        //     Utils.server.tell("cancelled")
        // }
        event.player.tell(`Player ${event.getPlayer().getName().getString()} sent message: ${event.getMessage()} to ${event.getEntityId()}${event.getEntityType()}${event.entity.getUuid()}`)




        // Modify messages
        if (event.getMessage().contains("hello")) {
            event.setMessage(event.getMessage().replace("hello", "you sucks"));
        }
        if(event.getEntityType()=="youkaishomecoming:shrine_maiden"){//Utils.server.tell(3)
            }


    });
    
    // Listen for entity responses
    KubeJSEventHelper.onPlayerReceiveMessage(event => {//Utils.server.tell(2)
        //console.log(`Entity sent message: ${event.getMessage()}`);
        //console.log(`Original message: ${event.getOriginalMessage()}`);
        //Utils.server.tell(123)
         event.player.tell(`${event.getEntityType()}：${event.getMessage()}`)

if (event.getMessage().contains("<REWARD>")) {
            event.setMessage(event.getMessage().replace("<REWARD>", ""));    //似乎没有获取displayname的方法在现在的kjs集成中
        }
    });

    // Listen for specific words in brackets
    KubeJSEventHelper.onCertainWordMentioned(event => {//Utils.server.tell(2.5)
        // console.log(`Word mentioned: ${event.getWord()}`);
        // console.log(`Full message: ${event.getFullMessage()}`);
        // console.log(`From player: ${event.isFromPlayer()}`);
        
        // Special handling for specific words

        //if (event.getWord() === "REWARD") {}
//也行可以完全被其他俩事件的getmessage替代
    });
EntityEvents.hurt(event=>{// 发送自定义消息
//Utils.server.tell(`${event.source.getPlayer()}`)

        // 开始与实体对话

//KubeJSEventHelper.startConversation(event.source.getPlayer(), event.entity.getUuid(),`汉语`);



// 发送带行为的消息
//KubeJSEventHelper.sendMessageWithBehaviors(event.source.getPlayer(), event.entity.getUuid(), "跟随我", ["FOLLOW", "FRIENDSHIP:2"]);

// 设置友谊度
//KubeJSEventHelper.setFriendshipLevel(event.source.getPlayer(), event.entity.getUuid(), 3);

// 检查状态
if (!KubeJSEventHelper.hasCharacterSheet(event.entity.getUuid())&&event.entity.type=="youkaishomecoming:shrine_maiden") {KubeJSEventHelper.startConversation(event.source.getPlayer(),event.entity.getUuid(), `汉语`);

}
})