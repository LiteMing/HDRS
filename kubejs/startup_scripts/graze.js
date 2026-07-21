// 全局擦除状态
let eraseActive = false;
let eraseTimeout = null;

try {
    const $GrazeEvent = Java.loadClass("dev.xkmc.youkaishomecoming.events.DanmakuGrazeEvent");

    // 监听擦弹事件（修正语法）
    ForgeEvents.onEvent($GrazeEvent, event => {
        // 安全获取玩家对象
        const player = event.getEntity();
        const danmaku = event.danmaku;

        //if(danmaku.getItem().getId() !=="youkaishomecoming:green_circle_danmaku"){danmaku.discard() } //擦除实体弹幕
        if(danmaku.getItem().getId() !=="youkaishomecoming:magenta_butterfly_danmaku"&&eraseActive ){danmaku.markErased(true)

            player.giveExperiencePoints(-1)
        } //擦除boss弹幕

        //if(danmaku.getOwner()){Utils.server.tell(`${danmaku.getOwner()}`)} //待办WIP：月神夜擦弹系统，根据弹幕发射者设置一段时间的可擦弹值

        player.giveExperiencePoints(1)
    }
         // 音效
        //player.playSound("touhou:se_graze", 0.5, 1.0);
    );
} catch (error) {
    console.log(`[Graze] DanmakuGrazeEvent not available, skipping graze startup hook: ${error}`);
}
