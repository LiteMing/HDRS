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
const StageKeyItemsCurrentStageKey = 'stg_current_stage_item';

const StageKeyItemsEntries = {
    'kubejs:touhou_cirno_portal': {
        label: '琪露诺关卡',
        dimension: StageKeyItemsStageDimension,
        target: { x: 216, y: 163, z: 197 },
        platformCommand: 'place template touhou:platform 216 161 197',
        stageCommand: 'spawnpieces touhou:level1 200 155 200',
        requireYoukaified: false,
        markerTag: 'stg_cirno_stage',
        markerPos: { x: 200, y: 155, z: 200 }
    },
    'kubejs:touhou_sangetsusei_portal': {
        label: '三月精关卡',
        dimension: StageKeyItemsStageDimension,
        target: { x: 111, y: 136, z: 692 },
        platformCommand: 'place template touhou:platform 111 133 692',
        stageCommand: 'spawnpieces touhou:level2 0 125 500',
        requireYoukaified: false,
        markerTag: 'stg_sangetsusei_stage',
        markerPos: { x: 0, y: 125, z: 500 }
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
    if (!item) return;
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
    player.persistentData.remove(StageKeyItemsCurrentStageKey);
}

// 结构幂等：关卡结构已生成则跳过（多人重复进入不重复放置/不互相覆盖）
function stageKeyItemsIsStructurePlaced(entry) {
    if (!entry.markerTag || !entry.markerPos) return false;

    try {
        const level = Utils.server.getLevel(entry.dimension);
        if (!level) return false;

        const mp = entry.markerPos;
        const aabb = AABB.of(
            mp.x - 96, mp.y - 96, mp.z - 96,
            mp.x + 96, mp.y + 416, mp.z + 96
        );
        const found = level.getEntitiesWithin(aabb).filter(e => {
            try {
                return e.type === 'minecraft:marker' && e.tags.contains(entry.markerTag);
            } catch (ignored) {
                return false;
            }
        });
        return found.length > 0;
    } catch (e) {
        return false;
    }
}

function stageKeyItemsPlaceStage(entry) {
    if (stageKeyItemsIsStructurePlaced(entry)) return;

    if (entry.platformCommand) {
        Utils.server.runCommandSilent(`execute in ${entry.dimension} run ${entry.platformCommand}`);
    }
    if (entry.stageCommand) {
        Utils.server.runCommandSilent(`execute in ${entry.dimension} run ${entry.stageCommand}`);
    }

    // 放置完成打标记，后续进入跳过
    if (entry.markerTag && entry.markerPos) {
        Utils.server.runCommandSilent(
            `execute in ${entry.dimension} run summon minecraft:marker ${entry.markerPos.x} ${entry.markerPos.y} ${entry.markerPos.z} {Tags:["${entry.markerTag}"]}`
        );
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
    player.persistentData.putString(StageKeyItemsCurrentStageKey, item.id);

    var target = entry.target;
    Utils.server.runCommandSilent(`execute in ${entry.dimension} run tp ${player.username} ${target.x} ${target.y} ${target.z}`);
    stageKeyItemsMarkStagePlayer(player);
    stageKeyItemsPlaceStage(entry);

    var originalGameMode = player.persistentData.getString(StageKeyItemsReturnGameModeKey);
    if (originalGameMode !== 'creative' && originalGameMode !== 'spectator') {
        Utils.server.runCommandSilent(`gamemode adventure ${player.username}`);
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
    Utils.server.runCommandSilent(`execute in ${dimension} run tp ${player.username} ${x} ${y} ${z} ${yaw} ${pitch}`);

    var gameMode = data.getString(StageKeyItemsReturnGameModeKey);
    if (gameMode === 'survival' || gameMode === 'creative' || gameMode === 'adventure' || gameMode === 'spectator') {
        Utils.server.runCommandSilent(`gamemode ${gameMode} ${player.username}`);
    }

    player.tell('你已回到原来的位置。');
}

ItemEvents.rightClicked(event => {
    var clickedPlayer = event.player;
    var clickedItem = event.item;
    var clickedId = clickedItem.id;

    if (clickedId === 'kubejs:stage_reset') {
        stageKeyItemsResetWithReturn(clickedPlayer, clickedItem);
        event.cancel();
        return;
    }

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

// =============================================================================
// 关卡重复游玩：/stage_reset [all|cirno|sangetsusei]
// 清除关卡结构的 marker 标记，下次进入时重新生成关卡结构（需 OP 权限）
// =============================================================================

const StageKeyItemsResetEntries = {
    cirno: { tag: 'stg_cirno_stage', dimension: StageKeyItemsStageDimension },
    sangetsusei: { tag: 'stg_sangetsusei_stage', dimension: StageKeyItemsStageDimension }
};

function stageKeyItemsResetTag(entry) {
    Utils.server.runCommandSilent(
        `execute in ${entry.dimension} run kill @e[type=minecraft:marker,tag=${entry.tag}]`
    );
    Utils.server.tell(`已重置关卡标记：${entry.tag}（下次进入将重新生成关卡）`);
}

function stageKeyItemsResetAll() {
    for (const key in StageKeyItemsResetEntries) {
        stageKeyItemsResetTag(StageKeyItemsResetEntries[key]);
    }
    Utils.server.tell('已重置全部关卡标记（下次进入将重新生成关卡）');
}

// 重置关卡并把使用者和周围玩家（同维度 64 格内）传送回主世界
function stageKeyItemsHasReturnState(player) {
    const data = player.persistentData;
    return data.contains(StageKeyItemsReturnDimensionKey) || data.contains('overworldPos');
}

function stageKeyItemsResetWithReturn(player, item) {
    stageKeyItemsResetAll();

    const resetRadius = 64;
    const playerDim = stageKeyItemsDimensionOf(player.level);
    var targets = [];

    for (const p of Utils.server.players) {
        if (stageKeyItemsDimensionOf(p.level) === StageKeyItemsOverworldDimension) continue;
        if (p === player) {
            targets.push(p);
            continue;
        }
        if (stageKeyItemsDimensionOf(p.level) !== playerDim) continue;
        if (!stageKeyItemsHasReturnState(p)) continue;
        const dx = p.x - player.x;
        const dy = p.y - player.y;
        const dz = p.z - player.z;
        if (dx * dx + dy * dy + dz * dz > resetRadius * resetRadius) continue;
        targets.push(p);
    }

    for (const p of targets) {
        const stageItemId = p.persistentData.getString(StageKeyItemsCurrentStageKey);
        stageKeyItemsReturn(p, p === player ? item : null);
        // 传回后按玩家进入关卡时记录的物品重新发放 1 个
        if (stageItemId) {
            Utils.server.runCommandSilent(`give ${p.username} ${stageItemId} 1`);
            p.tell('§e已重新发放关卡物品 1 个。');
        }
    }
}

ServerEvents.commandRegistry(event => {
    const $Commands = Java.loadClass('net.minecraft.commands.Commands');
    const $HasPermission = Java.loadClass('net.minecraft.commands.CommandSourceStack');

    event.register(dispatcher => {
        const root = $Commands.literal('stage_reset')
            .requires(source => source.hasPermission(2));

        root.then($Commands.literal('all').executes(ctx => {
            stageKeyItemsResetAll();
            return 1;
        }));

        for (const key in StageKeyItemsResetEntries) {
            const entry = StageKeyItemsResetEntries[key];
            root.then($Commands.literal(key).executes(ctx => {
                stageKeyItemsResetTag(entry);
                return 1;
            }));
        }

        dispatcher.register(root);
    });
});
