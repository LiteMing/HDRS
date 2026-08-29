let StgResourcesYHStgApi = null;
try {
    StgResourcesYHStgApi = Java.loadClass('dev.xkmc.youkaishomecoming.compat.stg.YHStgApi');
} catch (error) {
    console.log(`[YH STG] YHStgApi not available, skipping STG resource pickup: ${error}`);
}

let TlmPowerCapabilityProvider = null;
try {
    TlmPowerCapabilityProvider = Java.loadClass('com.github.tartaricacid.touhoulittlemaid.capability.PowerCapabilityProvider');
} catch (error) {
    console.log(`[YH STG] TLM power capability not available, skipping TLM power sync: ${error}`);
}

const JavaPattern = Java.loadClass('java.util.regex.Pattern');
const TLM_POWER_POINT_VALUE_PATTERN = JavaPattern.compile('(?:^|[,{ ])Value:([0-9]+)[sS]?');

const STG_RESOURCE_DROP_KEY = 'stg_resource_drop';
const STG_RESOURCE_TYPE_KEY = 'stg_resource_type';
const STG_RESOURCE_VALUE_KEY = 'stg_resource_value';
const STG_RESOURCE_SCORE_VALUE_KEY = 'stg_resource_score_value';
const STG_RESOURCE_STAGE_KEY = 'stg_stage_id';
const STG_RESOURCE_THRESHOLD_KEY = 'stg_resource_threshold';
const STG_RESOURCE_SOURCE_KEY = 'stg_resource_source';
const TLM_POWER_POINT_ENTITY = 'touhou_little_maid:power_point';
const TLM_POWER_POINT_RAW_REMAINDER_KEY = 'stg_tlm_power_point_raw_remainder';
const TLM_POWER_POINT_TO_YH_POWER_RATE = 0.1;
const TLM_POWER_POINT_SYNCED_KEY = 'stg_tlm_power_synced';
const TLM_POWER_LAST_KEY = 'stg_tlm_power_last';
const TLM_POWER_DEBUG_COOLDOWN_KEY = 'stg_tlm_power_debug_cooldown';
const YH_EFFECT_RESOURCE_RANGE = 10;
const RESOURCE_PICKUP_DISTANCE_SQR = 6.25;
const STG_RESOURCE_SCAN_INTERVAL = 20;
const STG_RESOURCE_MAGNET_INTERVAL = 2;
const YH_RESOURCE_EFFECTS = [
    'youkaishomecoming:youkaified',
    'youkaishomecoming:fairy'
];

let trackedStgResourceEntities = [];
let trackedStgResourceKeys = {};

const STG_RESOURCE_ITEMS = {
    'touhou_little_maid:power_point': { type: 'power', value: 1, label: 'POWER' },
    'arcadiandream:power_item': { type: 'power', value: 0.11, label: 'POWER' },
    'arcadiandream:big_power_item': { type: 'power', value: 1, label: 'POWER' },
    'arcadiandream:extend_item': { type: 'life', value: 1, label: 'LIFE' },
    'arcadiandream:life_fragment': { type: 'life', value: 1, threshold: 8, label: 'LIFE碎片' },
    'arcadiandream:bomb_item': { type: 'bomb', value: 1, label: 'BOMB' },
    'arcadiandream:point_item': { type: 'point', value: 0.10, scoreValue: 10, label: 'POINT' },
    'arcadiandream:star_item': { type: 'point', value: 0.01, scoreValue: 1, label: 'POINT' },
    'arcadiandream:faith_item': { type: 'point', value: 0.09, scoreValue: 9, label: 'POINT' },
    'arcadiandream:max_point_item': { type: 'point', value: 1, scoreValue: 100, label: 'POINT' }
};

function isStageDimension(level) {
    const dimension = `${level.dimension}`;
    return dimension === 'dynamicstage:stg_stage';
}

function isStagePlayer(player) {
    return player.persistentData.getBoolean('stg_active') ||
        player.tags.contains('stg_stage') ||
        player.tags.contains('instage') ||
        isStageDimension(player.level);
}

function hasYHCharacterEffect(player) {
    return YH_RESOURCE_EFFECTS.some(effect => !!player.getEffect(effect));
}

function isResourcePlayer(player) {
    return isStagePlayer(player) || hasYHCharacterEffect(player);
}

function stackCount(stack) {
    const count = stack.count;
    return count && count > 0 ? count : 1;
}

function getStageIdFor(player) {
    return `${player.level.dimension}`;
}

function nearestResourcePlayer(server, entity, maxDistance) {
    return nearestResourcePlayerFromList(resourcePlayersFor(server), entity, maxDistance);
}

function resourcePlayersFor(server) {
    const players = [];
    for (const player of server.players) {
        if (isResourcePlayer(player)) players.push(player);
    }
    return players;
}

function nearestResourcePlayerFromList(players, entity, maxDistance) {
    let nearest = null;
    let nearestDistanceSqr = maxDistance * maxDistance;

    for (const player of players) {
        if (`${player.level.dimension}` !== `${entity.level.dimension}`) continue;

        const dx = player.x - entity.x;
        const dy = player.y - entity.y;
        const dz = player.z - entity.z;
        const distanceSqr = dx * dx + dy * dy + dz * dz;
        if (distanceSqr > nearestDistanceSqr) continue;

        nearest = player;
        nearestDistanceSqr = distanceSqr;
    }

    return nearest;
}

function trackedResourceKey(entity) {
    let dimension = '<unknown>';
    try {
        dimension = `${entity.level.dimension}`;
    } catch (ignored) {
    }

    try {
        if (entity.uuid) return `${dimension}:${entity.uuid}`;
    } catch (ignored) {
    }

    try {
        return `${dimension}:${entity.getStringUUID()}`;
    } catch (ignored) {
    }

    try {
        return `${dimension}:${entity.getUUID()}`;
    } catch (ignored) {
    }

    try {
        return `${dimension}:${entity.getId()}`;
    } catch (ignored) {
    }

    try {
        if (typeof entity.id === 'number') return `${dimension}:${entity.id}`;
    } catch (ignored) {
    }

    return null;
}

function isLiveTrackedResource(entity) {
    if (!entity) return false;

    try {
        if (entity.isRemoved()) return false;
    } catch (ignored) {
    }

    try {
        if (!entity.isAlive()) return false;
    } catch (ignored) {
    }

    try {
        return isResourceMagnetEntity(entity);
    } catch (ignored) {
        return false;
    }
}

function trackResourceEntity(entity) {
    if (!isLiveTrackedResource(entity)) return;

    const key = trackedResourceKey(entity);
    if (key && trackedStgResourceKeys[key]) return;

    if (key) trackedStgResourceKeys[key] = true;
    trackedStgResourceEntities.push(entity);
}

function untrackResourceEntity(entity) {
    const key = trackedResourceKey(entity);
    if (key) delete trackedStgResourceKeys[key];
}

function scanResourceEntities(server) {
    server.getEntities()
        .filter(stgEntity => isLiveTrackedResource(stgEntity))
        .forEach(stgEntity => trackResourceEntity(stgEntity));
}

function isStgResourceDrop(entity) {
    return entity.type === 'minecraft:item' && entity.persistentData.getBoolean(STG_RESOURCE_DROP_KEY);
}

function resourceDefForItemEntity(entity) {
    if (entity.type !== 'minecraft:item') return null;
    return STG_RESOURCE_ITEMS[entity.getItem().id] || null;
}

function isResourceMagnetEntity(entity) {
    return isStgResourceDrop(entity) ||
        !!resourceDefForItemEntity(entity) ||
        entity.type === 'minecraft:experience_orb' ||
        entity.type === TLM_POWER_POINT_ENTITY;
}

function markStgResourceDrop(entity, def, player) {
    const data = entity.persistentData;
    data.putBoolean(STG_RESOURCE_DROP_KEY, true);
    data.putString(STG_RESOURCE_TYPE_KEY, def.type);
    data.putDouble(STG_RESOURCE_VALUE_KEY, def.value);
    data.putDouble(STG_RESOURCE_SCORE_VALUE_KEY, def.scoreValue == null ? def.value : def.scoreValue);
    data.putString(STG_RESOURCE_STAGE_KEY, player ? getStageIdFor(player) : `${entity.level.dimension}`);
    data.putString(STG_RESOURCE_SOURCE_KEY, entity.getItem().id);
    data.putInt(STG_RESOURCE_THRESHOLD_KEY, def.threshold || 1);
    entity.addTag('stg_resource');
    entity.setNoPickUpDelay();
}

function autoMarkStageResource(entity) {
    if (entity.type !== 'minecraft:item') return;
    if (isStgResourceDrop(entity)) return;

    const def = resourceDefForItemEntity(entity);
    if (!def) return;

    const player = Utils.server ? nearestResourcePlayer(Utils.server, entity, 64) : null;
    if (!player && !isStageDimension(entity.level)) return;

    markStgResourceDrop(entity, def, player);
}

function addStageScore(player, amount) {
    const key = 'stg_stage_points';
    player.persistentData.putInt(key, player.persistentData.getInt(key) + Math.round(amount));
}

function addFragmentedResource(player, type, amount, threshold) {
    const key = `stg_${type}_fragments`;
    let fragments = player.persistentData.getInt(key) + Math.round(amount);
    let gained = 0;

    while (fragments >= threshold) {
        fragments -= threshold;
        gained++;
    }

    player.persistentData.putInt(key, fragments);
    if (gained <= 0) return 0;

    if (type === 'life') StgResourcesYHStgApi.addLife(player, gained);
    if (type === 'bomb') StgResourcesYHStgApi.addBomb(player, gained);
    return gained;
}

function addYHPoints(player, amount, scoreValue) {
    addStageScore(player, scoreValue);
    StgResourcesYHStgApi.addPoints(player, amount);
    return amount;
}

function formatResourceValue(value) {
    if (Math.abs(value - Math.round(value)) < 0.0001) return `${Math.round(value)}`;
    if (Math.abs(value) < 0.01) return value.toFixed(3);
    return value.toFixed(2);
}

function parseTlmPowerPointValueText(text) {
    const matcher = TLM_POWER_POINT_VALUE_PATTERN.matcher(`${text}`);
    if (!matcher.find()) return 0;

    const value = Number(`${matcher.group(1)}`);
    return Number.isFinite(value) ? Math.max(0, value) : 0;
}

function getTlmPowerPointValue(entity) {
    var stgTlmValue = 0;

    try {
        stgTlmValue = Number(entity.getValue());
        if (Number.isFinite(stgTlmValue)) return Math.max(0, stgTlmValue);
    } catch (ignored) {
    }

    try {
        stgTlmValue = Number(entity.value);
        if (Number.isFinite(stgTlmValue)) return Math.max(0, stgTlmValue);
    } catch (ignored) {
    }

    try {
        stgTlmValue = Number(entity.getClass().getMethod('getValue').invoke(entity));
        if (Number.isFinite(stgTlmValue)) return Math.max(0, stgTlmValue);
    } catch (ignored) {
    }

    try {
        stgTlmValue = Number(entity.getClass().getField('value').get(entity));
        if (Number.isFinite(stgTlmValue)) return Math.max(0, stgTlmValue);
    } catch (ignored) {
    }

    try {
        stgTlmValue = Number(entity.nbt.getShort('Value'));
        if (Number.isFinite(stgTlmValue)) return Math.max(0, stgTlmValue);
    } catch (ignored) {
    }

    try {
        stgTlmValue = Number(entity['kjs$getNbt']().getShort('Value'));
        if (Number.isFinite(stgTlmValue)) return Math.max(0, stgTlmValue);
    } catch (ignored) {
    }

    try {
        stgTlmValue = parseTlmPowerPointValueText(`${entity.nbt}`);
        if (stgTlmValue > 0) return stgTlmValue;
    } catch (ignored) {
    }

    try {
        stgTlmValue = parseTlmPowerPointValueText(`${entity['kjs$getNbt']()}`);
        if (stgTlmValue > 0) return stgTlmValue;
    } catch (ignored) {
    }

    return 0;
}

function addTlmPowerPointValue(player, value) {
    const data = player.persistentData;
    const totalRaw = Math.max(0, data.getDouble(TLM_POWER_POINT_RAW_REMAINDER_KEY)) +
        Math.max(0, value) * TLM_POWER_POINT_TO_YH_POWER_RATE;
    const rawGain = Math.floor(totalRaw);
    data.putDouble(TLM_POWER_POINT_RAW_REMAINDER_KEY, totalRaw - rawGain);

    try {
        StgResourcesYHStgApi.addPowerRaw(player, rawGain);
    } catch (ignored) {
        StgResourcesYHStgApi.addPower(player, rawGain / 100);
    }
    return rawGain;
}

function getTlmPowerCap(player) {
    if (!TlmPowerCapabilityProvider) return null;

    try {
        return player.getCapability(TlmPowerCapabilityProvider.POWER_CAP).resolve().orElse(null);
    } catch (ignored) {
    }

    try {
        return player.getCapability(TlmPowerCapabilityProvider.POWER_CAP, null).resolve().orElse(null);
    } catch (ignored) {
    }

    try {
        return player.getCapability(TlmPowerCapabilityProvider.POWER_CAP, null).orElse(null);
    } catch (ignored) {
    }

    return null;
}

function debugTlmPowerPoint(player, entity, reason) {
    const data = player.persistentData;
    const cooldown = data.getInt(TLM_POWER_DEBUG_COOLDOWN_KEY);
    if (cooldown > 0) return;

    let nbt = '';
    try {
        nbt = `${entity.nbt}`;
    } catch (ignored) {
        nbt = '<nbt unavailable>';
    }
    const parsedValue = parseTlmPowerPointValueText(nbt);

    let className = '<class unavailable>';
    try {
        className = `${entity.getClass().getName()}`;
    } catch (ignored) {
    }

    console.log(`[YH STG] TLM power_point ${reason}: type=${entity.type}, class=${className}, parsedValue=${parsedValue}, nbt=${nbt}`);
    data.putInt(TLM_POWER_DEBUG_COOLDOWN_KEY, 100);
}

function getTlmPower(player) {
    const cap = getTlmPowerCap(player);
    if (!cap) return null;

    const power = Number(cap.get());
    return Number.isFinite(power) ? Math.max(0, power) : null;
}

function addTlmPower(player, amount) {
    const cap = getTlmPowerCap(player);
    if (!cap) return null;

    try {
        cap.add(amount);
        const power = Number(cap.get());
        return Number.isFinite(power) ? Math.max(0, power) : null;
    } catch (ignored) {
        return null;
    }
}

function setTlmPowerBaseline(player, power) {
    if (power == null || !Number.isFinite(power)) return;
    player.persistentData.putDouble(TLM_POWER_LAST_KEY, Math.max(0, power));
}

function syncTlmPowerGrowth(player) {
    const current = getTlmPower(player);
    if (current == null) return;

    const data = player.persistentData;
    if (!data.contains(TLM_POWER_LAST_KEY)) {
        setTlmPowerBaseline(player, current);
        return;
    }

    const last = Math.max(0, data.getDouble(TLM_POWER_LAST_KEY));
    const delta = current - last;
    setTlmPowerBaseline(player, current);

    if (delta <= 0.0001) return;

    try {
        StgResourcesYHStgApi.addPowerRaw(player, Math.round(delta * 100));
    } catch (ignored) {
        StgResourcesYHStgApi.addPower(player, delta);
    }
}

function collectTlmPowerPoint(player, entity) {
    if (entity.persistentData.getBoolean(TLM_POWER_POINT_SYNCED_KEY)) {
        entity.discard();
        return true;
    }

    const value = getTlmPowerPointValue(entity);
    if (value <= 0) return false;

    const power = value / 100;
    try {
        player.takeXpDelay = 2;
    } catch (ignored) {
    }

    const yhPowerGain = addTlmPowerPointValue(player, value) / 100;
    const tlmPower = addTlmPower(player, power);
    if (tlmPower != null) setTlmPowerBaseline(player, tlmPower);
    entity.persistentData.putBoolean(TLM_POWER_POINT_SYNCED_KEY, true);

    try {
        entity.take(player, 1);
    } catch (ignored) {
    }

    entity.discard();
    playStgResourceFeedback(player, 'power', yhPowerGain, yhPowerGain, 1, yhPowerGain);
    return true;
}

function applyStgResource(player, itemEntity, stack) {
    const data = itemEntity.persistentData;
    const type = data.getString(STG_RESOURCE_TYPE_KEY);
    const count = stackCount(stack);
    const baseValue = Math.max(0, data.getDouble(STG_RESOURCE_VALUE_KEY));
    const value = baseValue * count;
    const storedScoreValue = Math.max(0, data.getDouble(STG_RESOURCE_SCORE_VALUE_KEY));
    const scoreValue = (storedScoreValue > 0 ? storedScoreValue : baseValue) * count;
    const threshold = Math.max(1, data.getInt(STG_RESOURCE_THRESHOLD_KEY));
    let directGain = value;

    if (threshold > 1 && (type === 'life' || type === 'bomb')) {
        directGain = addFragmentedResource(player, type, value, threshold);
    } else if (type === 'power') {
        StgResourcesYHStgApi.addPower(player, value);
    } else if (type === 'life') {
        StgResourcesYHStgApi.addLife(player, value);
    } else if (type === 'bomb') {
        StgResourcesYHStgApi.addBomb(player, value);
    } else if (type === 'point') {
        directGain = addYHPoints(player, value, scoreValue);
    }

    playStgResourceFeedback(player, type, value, directGain, threshold, scoreValue);
}

function playStgResourceFeedback(player, type, value, directGain, threshold, scoreValue) {
    let text = '';
    if (type === 'point') {
        text = `+${formatResourceValue(scoreValue)} POINT`;
    } else if (threshold > 1 && directGain <= 0) {
        text = `+${formatResourceValue(value)}/${threshold} ${type.toUpperCase()}碎片`;
    } else {
        text = `+${formatResourceValue(directGain)} ${type.toUpperCase()}`;
    }

    player.runCommandSilent(`title @s actionbar {"text":"${text}","color":"gold"}`);
    player.runCommandSilent('playsound minecraft:entity.experience_orb.pickup master @s ~ ~ ~ 0.25 1.5');
}

function magnetRangeFor(player, entity) {
    if (entity.persistentData.getBoolean('stg_fullscreen_pickup')) return 64;
    if (hasYHCharacterEffect(player) &&
        (entity.type === 'minecraft:experience_orb' || entity.type === TLM_POWER_POINT_ENTITY)) {
        return YH_EFFECT_RESOURCE_RANGE;
    }
    if (!StgResourcesYHStgApi) return 0;
    return StgResourcesYHStgApi.getPower(player) >= 3 ? 10 : 4;
}

function pullResourceTowardPlayer(entity, player) {
    const dx = player.x - entity.x;
    const dy = (player.y + 0.6) - entity.y;
    const dz = player.z - entity.z;
    const distance = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (distance < 0.01) return;

    const speed = distance < 2.5 ? 0.45 : 0.24;
    entity.setMotion(dx / distance * speed, dy / distance * speed, dz / distance * speed);
}

function processResourceMagnetEntity(server, resourcePlayers, stgEntity) {
    if (!isLiveTrackedResource(stgEntity)) return false;

    var stgNearestPlayer = nearestResourcePlayerFromList(resourcePlayers, stgEntity, 64);
    if (!stgNearestPlayer) return true;

    if (stgEntity.type === 'minecraft:item' && !isStgResourceDrop(stgEntity)) {
        var stgResourceDef = resourceDefForItemEntity(stgEntity);
        if (!stgResourceDef) return false;
        markStgResourceDrop(stgEntity, stgResourceDef, stgNearestPlayer);
    }

    var stgMagnetRange = magnetRangeFor(stgNearestPlayer, stgEntity);
    var stgDx = stgNearestPlayer.x - stgEntity.x;
    var stgDy = stgNearestPlayer.y - stgEntity.y;
    var stgDz = stgNearestPlayer.z - stgEntity.z;
    var stgDistanceSqr = stgDx * stgDx + stgDy * stgDy + stgDz * stgDz;
    if (stgDistanceSqr > stgMagnetRange * stgMagnetRange) return true;

    if (stgEntity.type === TLM_POWER_POINT_ENTITY && stgDistanceSqr <= RESOURCE_PICKUP_DISTANCE_SQR) {
        if (collectTlmPowerPoint(stgNearestPlayer, stgEntity)) return false;
        debugTlmPowerPoint(stgNearestPlayer, stgEntity, 'near player but Value could not be read');
    }

    pullResourceTowardPlayer(stgEntity, stgNearestPlayer);
    return true;
}

// 快速判定：仅可能是 STG 资源的实体才值得进完整检查链（弹幕等无关实体直接跳过，
// 避免每次生成都跑 NBT/isAlive/getItem 全链路）
function isPotentialResourceEntity(entity) {
    if (entity.type === 'minecraft:item') return true;
    if (entity.type === 'minecraft:experience_orb') return true;
    if (entity.type === TLM_POWER_POINT_ENTITY) return true;
    return false;
}

EntityEvents.spawned(event => {
    if (!isPotentialResourceEntity(event.entity)) return;
    autoMarkStageResource(event.entity);
    trackResourceEntity(event.entity);
});

ItemEvents.canPickUp(event => {
    const itemEntity = event.itemEntity;
    if (!StgResourcesYHStgApi || !isResourcePlayer(event.player)) return;

    if (!isStgResourceDrop(itemEntity)) {
        const def = resourceDefForItemEntity(itemEntity);
        if (!def) return;
        markStgResourceDrop(itemEntity, def, event.player);
    }

    applyStgResource(event.player, itemEntity, event.item);
    itemEntity.discard();
    untrackResourceEntity(itemEntity);
    event.cancel();
});

ServerEvents.tick(event => {
    if (!StgResourcesYHStgApi) return;

    var stgServerTick = event.server.getTickCount();
    // TLM Power 同步节流：getCapability 是重量级调用，且 Power 增长为低频事件，
    // 每 10 tick 聚合同步一次（总增量与每 tick 同步一致，只是粒度变粗）。
    var stgTlmSync = stgServerTick % 10 === 0;

    var stgResourcePlayers = [];
    for (var stgPlayerIndex = 0; stgPlayerIndex < event.server.players.length; stgPlayerIndex++) {
        var stgTickPlayer = event.server.players[stgPlayerIndex];

        if (isResourcePlayer(stgTickPlayer)) {
            stgResourcePlayers.push(stgTickPlayer);
            if (stgTlmSync) syncTlmPowerGrowth(stgTickPlayer);
        } else if (stgTlmSync) {
            var stgTickTlmPower = getTlmPower(stgTickPlayer);
            if (stgTickTlmPower != null) setTlmPowerBaseline(stgTickPlayer, stgTickTlmPower);
        }

        // 调试 cooldown 递减也并入节流（纯调试用，不需要每 tick 刷 NBT）
        if (stgTlmSync) {
            var stgDebugCooldown = stgTickPlayer.persistentData.getInt(TLM_POWER_DEBUG_COOLDOWN_KEY);
            if (stgDebugCooldown > 0) {
                stgTickPlayer.persistentData.putInt(TLM_POWER_DEBUG_COOLDOWN_KEY, stgDebugCooldown - 1);
            }
        }
    }

    if (stgResourcePlayers.length === 0) {
        if (stgServerTick % STG_RESOURCE_SCAN_INTERVAL === 0) {
            trackedStgResourceEntities = [];
            trackedStgResourceKeys = {};
        }
        return;
    }

    if (stgServerTick % STG_RESOURCE_SCAN_INTERVAL === 0) {
        scanResourceEntities(event.server);
    }

    if (stgServerTick % STG_RESOURCE_MAGNET_INTERVAL !== 0) return;

    var nextTrackedResources = [];
    var nextTrackedKeys = {};
    for (var stgTrackedIndex = 0; stgTrackedIndex < trackedStgResourceEntities.length; stgTrackedIndex++) {
        var stgEntity = trackedStgResourceEntities[stgTrackedIndex];
        if (!processResourceMagnetEntity(event.server, stgResourcePlayers, stgEntity)) {
            untrackResourceEntity(stgEntity);
            continue;
        }

        var stgTrackedKey = trackedResourceKey(stgEntity);
        if (stgTrackedKey && nextTrackedKeys[stgTrackedKey]) continue;
        if (stgTrackedKey) nextTrackedKeys[stgTrackedKey] = true;
        nextTrackedResources.push(stgEntity);
    }

    trackedStgResourceEntities = nextTrackedResources;
    trackedStgResourceKeys = nextTrackedKeys;
});
