const StageKeyItemsStageDimension = 'homecomingdream:stage';
const StageKeyItemsDreamDimension = 'homecomingdream:dream';
const StageKeyItemsOverworldDimension = 'minecraft:overworld';
const StageKeyItemsReturnDimensionKey = 'stg_return_dimension';
const StageKeyItemsReturnXKey = 'stg_return_x';
const StageKeyItemsReturnYKey = 'stg_return_y';
const StageKeyItemsReturnZKey = 'stg_return_z';
const StageKeyItemsReturnYawKey = 'stg_return_yaw';
const StageKeyItemsReturnPitchKey = 'stg_return_pitch';
const StageKeyItemsReturnGameModeKey = 'stg_return_gamemode';

const StageKeyItemsEntries = {
    'kubejs:touhou_cirno_portal': {
        label: '琪露诺关卡',
        dimension: StageKeyItemsStageDimension,
        target: { x: 216, y: 163, z: 197 },
        platformCommand: 'place template touhou:platform 216 161 197',
        stageCommand: 'spawnpieces touhou:level1 200 155 200',
        requireYoukaified: false
    },
    'kubejs:touhou_sangetsusei_portal': {
        label: '三月精关卡',
        dimension: StageKeyItemsStageDimension,
        target: { x: 111, y: 136, z: 692 },
        platformCommand: 'place template touhou:platform 111 133 692',
        stageCommand: 'spawnpieces touhou:level2 0 125 500',
        requireYoukaified: false
    },
    'kubejs:dreamworld_key': {
        label: '梦境通道',
        dimension: StageKeyItemsDreamDimension,
        target: { x: 0, y: 68, z: -130 },
        platformCommand: null,
        stageCommand: null,
        requireYoukaified: true
    }
};

function stageKeyItemsDimensionOf(level) {
    return `${level.dimension}`;
}

function stageKeyItemsIsCreative(player) {
    try {
        return !!player.isCreative();
    } catch (ignored) {
    }

    try {
        return !!player.creative;
    } catch (ignored) {
    }

    return false;
}

function stageKeyItemsGameModeOf(player) {
    try {
        return `${player.gameMode.getGameModeForPlayer().getName()}`;
    } catch (ignored) {
    }

    return '';
}

function stageKeyItemsConsume(item, player) {
    if (stageKeyItemsIsCreative(player)) return;
    item.count--;
}

function stageKeyItemsSaveReturnState(player) {
    var data = player.persistentData;
    var dimension = stageKeyItemsDimensionOf(player.level);
    data.putString(StageKeyItemsReturnDimensionKey, dimension);
    data.putDouble(StageKeyItemsReturnXKey, player.x);
    data.putDouble(StageKeyItemsReturnYKey, player.y);
    data.putDouble(StageKeyItemsReturnZKey, player.z);
    data.putDouble(StageKeyItemsReturnYawKey, player.yaw);
    data.putDouble(StageKeyItemsReturnPitchKey, player.pitch);
    data.putString('overworldPos', `${player.x},${player.y},${player.z}`);

    var gameMode = stageKeyItemsGameModeOf(player);
    if (gameMode) {
        data.putString(StageKeyItemsReturnGameModeKey, gameMode);
    }
}

function stageKeyItemsMarkStagePlayer(player) {
    player.addTag('instage');
}

function stageKeyItemsClearStagePlayer(player) {
    player.removeTag('instage');
    player.removeTag('instage1');
    player.removeTag('stg_stage');
    player.persistentData.putBoolean('stg_active', false);
}

function stageKeyItemsPlaceStage(entry) {
    if (entry.platformCommand) {
        Utils.server.runCommandSilent(`execute in ${entry.dimension} run ${entry.platformCommand}`);
    }
    if (entry.stageCommand) {
        Utils.server.runCommandSilent(`execute in ${entry.dimension} run ${entry.stageCommand}`);
    }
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

    stageKeyItemsSaveReturnState(player);
    stageKeyItemsConsume(item, player);

    var target = entry.target;
    player.runCommandSilent(`execute in ${entry.dimension} run tp @s ${target.x} ${target.y} ${target.z}`);
    stageKeyItemsMarkStagePlayer(player);
    stageKeyItemsPlaceStage(entry);

    var originalGameMode = player.persistentData.getString(StageKeyItemsReturnGameModeKey);
    if (originalGameMode !== 'creative' && originalGameMode !== 'spectator') {
        player.runCommandSilent('gamemode adventure @s');
    }

    player.tell(`已进入${entry.label}。`);
}

function stageKeyItemsReturn(player, item) {
    if (stageKeyItemsDimensionOf(player.level) === StageKeyItemsOverworldDimension) {
        player.tell('你只能从关卡使用这个物品！');
        return;
    }

    var data = player.persistentData;
    var dimension = data.getString(StageKeyItemsReturnDimensionKey) || StageKeyItemsOverworldDimension;
    var x = data.getDouble(StageKeyItemsReturnXKey);
    var y = data.getDouble(StageKeyItemsReturnYKey);
    var z = data.getDouble(StageKeyItemsReturnZKey);
    var yaw = data.getDouble(StageKeyItemsReturnYawKey);
    var pitch = data.getDouble(StageKeyItemsReturnPitchKey);

    if (!data.contains(StageKeyItemsReturnDimensionKey)) {
        var legacyPos = data.getString('overworldPos');
        if (!legacyPos) {
            player.tell('找不到返回坐标！');
            return;
        }

        var parts = legacyPos.split(',').map(Number);
        if (parts.length < 3 || !Number.isFinite(parts[0]) || !Number.isFinite(parts[1]) || !Number.isFinite(parts[2])) {
            player.tell('返回坐标无效！');
            return;
        }

        dimension = StageKeyItemsOverworldDimension;
        x = parts[0];
        y = parts[1];
        z = parts[2];
        yaw = player.yaw;
        pitch = player.pitch;
    }

    stageKeyItemsConsume(item, player);
    stageKeyItemsClearStagePlayer(player);
    player.runCommandSilent(`execute in ${dimension} run tp @s ${x} ${y} ${z} ${yaw} ${pitch}`);

    var gameMode = data.getString(StageKeyItemsReturnGameModeKey);
    if (gameMode === 'survival' || gameMode === 'creative' || gameMode === 'adventure' || gameMode === 'spectator') {
        player.runCommandSilent(`gamemode ${gameMode} @s`);
    }

    player.tell('你已回到原来的位置。');
}

ItemEvents.rightClicked(event => {
    var clickedPlayer = event.player;
    var clickedItem = event.item;
    var clickedId = clickedItem.id;

    if (clickedId === 'kubejs:touhou_return_to_overworld') {
        stageKeyItemsReturn(clickedPlayer, clickedItem);
        event.cancel();
        return;
    }

    var entry = StageKeyItemsEntries[clickedId];
    if (!entry) return;

    stageKeyItemsEnter(clickedPlayer, clickedItem, entry);
    event.cancel();
});
