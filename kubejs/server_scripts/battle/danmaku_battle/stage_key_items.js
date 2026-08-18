var StageKeyItemsStageDimension = 'dynamicstage:stg_stage';
var StageKeyItemsOverworldDimension = 'minecraft:overworld';
var StageKeyItemsCurrentStageKey = 'stg_current_stage_item';
var StageKeyItemsBeatenEffect = 'youkaishomecoming:beaten';

var StageKeyItemsEntries = {
    'kubejs:touhou_cirno_portal': {
        label: '琪露诺关卡',
        template: 'cirno',
        requireYoukaified: false
    },
    'kubejs:touhou_sangetsusei_portal': {
        label: '三月精关卡',
        template: 'sangetsusei',
        requireYoukaified: false
    },
    'kubejs:dreamworld_key': {
        label: '梦境关卡',
        template: 'dream',
        requireYoukaified: true
    }
};

function stageKeyItemsDimensionOf(level) {
    return `${level.dimension}`;
}

function stageKeyItemsIsCreative(player) {
    try { return !!player.isCreative(); } catch (ignored) {}
    try { return !!player.creative; } catch (ignored) {}
    return false;
}

function stageKeyItemsConsume(item, player) {
    if (!item || stageKeyItemsIsCreative(player)) return;
    item.count--;
}

// The server command source retains operator permission while `execute as`
// supplies the player identity required by Dynamic Stage.
function stageKeyItemsRunAs(player, command) {
    return Utils.server.runCommandSilent(`execute as ${player.username} run ${command}`);
}

function stageKeyItemsEnter(player, item, entry) {
    if (stageKeyItemsDimensionOf(player.level) !== StageKeyItemsOverworldDimension) {
        player.tell('你只能从主世界使用这个物品！');
        return;
    }
    if (entry.requireYoukaified && !player.getEffect('youkaishomecoming:youkaified')) {
        player.tell('你只能在妖怪化效果下使用梦境通道钥匙！');
        return;
    }

    var started = true;
    try {
        stageKeyItemsRunAs(player, `dstage template start ${entry.template}`);
    } catch (error) {
        started = false;
    }
    if (!started) {
        player.tell(`§c无法进入${entry.label}，请检查 DS 模板和服务器日志。`);
        return;
    }
    player.persistentData.putString(StageKeyItemsCurrentStageKey, item.id);
    stageKeyItemsConsume(item, player);
}

function stageKeyItemsExit(player, item) {
    if (stageKeyItemsDimensionOf(player.level) !== StageKeyItemsStageDimension) {
        player.tell('你只能从关卡使用这个物品！');
        return false;
    }
    var exited = true;
    try {
        stageKeyItemsRunAs(player, 'dstage exit');
    } catch (error) {
        exited = false;
    }
    if (!exited) {
        player.tell('§c无法退出当前关卡。');
        return false;
    }
    stageKeyItemsConsume(item, player);
    player.persistentData.remove(StageKeyItemsCurrentStageKey);
    return true;
}

function stageKeyItemsRefundPortal(player) {
    var itemId = player.persistentData.getString(StageKeyItemsCurrentStageKey);
    if (!itemId) return;
    try {
        player.give(Item.of(itemId, 1));
    } catch (error) {
        Utils.server.runCommandSilent(`give ${player.username} ${itemId} 1`);
    }
    player.tell('§e已返还关卡入口物品。');
}

ItemEvents.rightClicked(event => {
    var player = event.player;
    var item = event.item;
    var itemId = item.id;

    if (itemId === 'kubejs:stage_reset') {
        if (stageKeyItemsDimensionOf(player.level) === StageKeyItemsStageDimension) {
            stageKeyItemsRefundPortal(player);
            stageKeyItemsExit(player, item);
        } else {
            player.tell('你当前不在 DS 关卡实例中。');
        }
        event.cancel();
        return;
    }

    if (itemId === 'kubejs:touhou_return_to_overworld') {
        stageKeyItemsExit(player, item);
        event.cancel();
        return;
    }

    var entry = StageKeyItemsEntries[itemId];
    if (!entry) return;
    stageKeyItemsEnter(player, item, entry);
    event.cancel();
});

// Beaten mobs are discarded; beaten players leave through DS so return state,
// instance membership, LOD and Flight state are released together.
ServerEvents.tick(event => {
    if (event.server.getTickCount() % 20 !== 0) return;

    for (var entity of event.server.getEntities()) {
        try {
            if (entity.type === 'minecraft:player' || !entity.isLiving) continue;
            if (stageKeyItemsDimensionOf(entity.level) !== StageKeyItemsStageDimension) continue;
            if (entity.getEffect(StageKeyItemsBeatenEffect)) entity.discard();
        } catch (ignored) {}
    }

    for (var player of event.server.players) {
        try {
            if (stageKeyItemsDimensionOf(player.level) !== StageKeyItemsStageDimension) continue;
            if (!player.getEffect(StageKeyItemsBeatenEffect)) continue;
            player.tell('§c败北效果生效，已退出关卡。');
            stageKeyItemsRunAs(player, 'dstage exit');
            player.persistentData.remove(StageKeyItemsCurrentStageKey);
        } catch (ignored) {}
    }
});
