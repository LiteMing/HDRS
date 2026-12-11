// priority: 10
// Inspect YH defeat before default-priority stage_key_items discards beaten mobs.
// Stage 1 Cirno encounters migrated from level1.nbt command blocks.
// The NBT keeps only scenery; this file owns encounter state and timing.

var CirnoStage1Dimension = 'dynamicstage:stg_stage';
var CirnoStage1AreaTag = 'yh_cirno_stage1';
var CirnoStage1AreaPrefix = 'yh_cirno_trigger_';
var CirnoStage1EnemyTag = 'yh_cirno_stage1_enemy';
var CirnoStage1BossTag = 'yh_cirno_stage1_boss';
var CirnoStage1ReturnItem = 'kubejs:touhou_return_to_overworld';
var CirnoStage1DamageDelay = 8; // four redstone repeater ticks
// Template boundary relative to touhou:level1's structure origin (offset -16,0,-32).
var CirnoStage1Bounds = { min: [0, 0, -4], max: [32, 17, 68] };

var CirnoStage1Encounters = [
    {
        id: '1', triggerZ: 13.5,
        origin: [2, 0, 5],
        spawns: [
            { type: 'arcadiandream:fairy', offset: [0, 5, 0] },
            { type: 'arcadiandream:fairy', offset: [0, 5, 0] },
            { type: 'arcadiandream:sunflower_fairy', offset: [0, 5, 0] }
        ],
        positions: [[9.5, 1.5, 13.5], [11.5, 1.5, 13.5], [10.5, 2.5, 13.5]]
    },
    {
        id: '2',
        origin: [7, 0, 9],
        spawns: [
            { type: 'arcadiandream:sunflower_fairy', offset: [0, 5, 0] },
            { type: 'arcadiandream:sunflower_fairy', offset: [0, 5, 0] },
            { type: 'arcadiandream:sunflower_fairy', offset: [0, 5, 0] }
        ],
        positions: [[14.5, 1.5, 17.5], [16.5, 1.5, 17.5], [15.5, 2.5, 17.5]]
    },
    {
        id: '3',
        origin: [8, 0, 27],
        spawns: [
            { type: 'arcadiandream:fairy', offset: [0, 5, 0] },
            { type: 'arcadiandream:fairy', offset: [0, 5, 0] },
            { type: 'arcadiandream:sunflower_fairy', offset: [0, 5, 0] }
        ],
        positions: [[15.5, 1.5, 35.5], [17.5, 1.5, 35.5], [16.5, 2.5, 35.5]]
    },
    {
        id: '4',
        origin: [13, 0, 46],
        spawns: [
            { type: 'arcadiandream:ice_fairy', offset: [0, 5, 0] },
            { type: 'arcadiandream:ice_fairy', offset: [0, 5, 0] },
            { type: 'youkaishomecoming:cirno', offset: [0, 5, 0], boss: true }
        ],
        positions: [[15.5, 1.5, 49.5], [17.5, 1.5, 49.5], [16.5, 2.5, 49.5]]
    }
];

function cirnoStage1Coord(entity, name) {
    try {
        var getter = 'get' + name.charAt(0).toUpperCase() + name.substring(1);
        if (typeof entity[getter] === 'function') return Number(entity[getter]());
    } catch (ignored) {}
    try { return Number(entity[name]); } catch (ignored2) {}
    return 0;
}

function cirnoStage1TagFor(area) {
    var uuid = String(area.getUuid()).replace(/-/g, '');
    return CirnoStage1AreaPrefix + uuid;
}

function cirnoStage1Data(area) {
    var data = area.getAttachedData();
    return data || area.getOrCreateAttachedData();
}

function cirnoStage1AreaId(area) {
    var data = cirnoStage1Data(area);
    var id = String(data.getString('Encounter'));
    if (id) return id;
    for (var i = 0; i < CirnoStage1Encounters.length; i++) {
        if (area.getTags().contains(CirnoStage1AreaPrefix + CirnoStage1Encounters[i].id)) {
            data.putString('Encounter', CirnoStage1Encounters[i].id);
            return CirnoStage1Encounters[i].id;
        }
    }
    return '';
}

function cirnoStage1FindEncounter(id) {
    for (var i = 0; i < CirnoStage1Encounters.length; i++) {
        if (CirnoStage1Encounters[i].id === id) return CirnoStage1Encounters[i];
    }
    return null;
}

function cirnoStage1WorldPoint(area, encounter, point, yOffset) {
    var origin = area.getOrigin();
    // Explicit Vec3 methods avoid Rhino's remapped field/method name collision.
    return {
        x: Number(origin.x()) + Number(point[0]) - Number(encounter.origin[0]),
        y: Number(origin.y()) + Number(point[1]) - Number(encounter.origin[1]) + Number(yOffset || 0),
        z: Number(origin.z()) + Number(point[2]) - Number(encounter.origin[2])
    };
}

function cirnoStage1InstancePlayers(level, area, encounter) {
    var min = cirnoStage1WorldPoint(area, encounter, CirnoStage1Bounds.min, 0);
    var max = cirnoStage1WorldPoint(area, encounter, CirnoStage1Bounds.max, 0);
    var players = [];
    for (var player of level.players) {
        if (!player.isAlive() || player.isSpectator()) continue;
        var x = cirnoStage1Coord(player, 'x');
        var y = cirnoStage1Coord(player, 'y');
        var z = cirnoStage1Coord(player, 'z');
        if (x >= min.x && x < max.x && y >= min.y && y < max.y
            && z >= min.z && z < max.z) players.push(player);
    }
    return players;
}

function cirnoStage1PlayerPastPlane(players, area, encounter) {
    var plane = cirnoStage1WorldPoint(area, encounter, [0, 0, encounter.triggerZ], 0);
    for (var player of players) {
        if (cirnoStage1Coord(player, 'z') >= plane.z) return player;
    }
    return null;
}

function cirnoStage1Spawn(server, encounter, area, spec, position, areaTag, slot) {
    var worldPosition = cirnoStage1WorldPoint(area, encounter, position, spec.offset[1]);
    worldPosition.x += spec.offset[0];
    worldPosition.z += spec.offset[2];
    var slotTag = areaTag + '_spawn_' + slot;
    // Recover an entity saved before its attached-data completion flag.
    var exists = Number(server.runCommandSilent('execute in ' + CirnoStage1Dimension
        + ' if entity @e[tag=' + slotTag + ',limit=1]')) > 0;
    if (!exists) {
        // execute summon calls finalizeSpawn; summon with Tags NBT does not.
        var command = 'execute in ' + CirnoStage1Dimension + ' positioned '
            + Number(worldPosition.x) + ' ' + Number(worldPosition.y) + ' ' + Number(worldPosition.z)
            + ' summon ' + spec.type + ' run tag @s add ' + slotTag;
        if (Number(server.runCommandSilent(command)) <= 0) return false;
    }
    var tags = [CirnoStage1EnemyTag, areaTag, slotTag];
    if (spec.boss) tags.push(CirnoStage1BossTag);
    // Add tags without reloading entity NBT or overwriting mod initialization tags.
    for (var i = 0; i < tags.length; i++) {
        server.runCommandSilent('execute in ' + CirnoStage1Dimension
            + ' run tag @e[tag=' + slotTag + '] add ' + tags[i]);
    }
    return true;
}

function cirnoStage1Trigger(server, level, area, encounter, player) {
    var data = cirnoStage1Data(area);
    if (data.getBoolean('Triggered')) return;
    data.putBoolean('Triggered', true);
    if (encounter.id !== '4') data.putBoolean('TrackWaveKills', true);
    data.putString('TriggerPlayer', String(player.getUuid()));
    LoquatAreaManager.of(level).setDirty();
    cirnoStage1ContinueSpawns(server, level, area, encounter);
}

function cirnoStage1WaveCleared(level, area, encounter, data) {
    if (!data.getBoolean('SpawnComplete')) return false;
    if (data.getBoolean('TrackWaveKills')) {
        for (var i = 0; i < encounter.spawns.length; i++) {
            if (!data.getBoolean('Killed' + i)) return false;
        }
        return true;
    }
    // Waves already started before the update have no recorded deaths.
    var areaTag = cirnoStage1TagFor(area);
    for (var entity of level.getEntities()) {
        var tags = entity.getTags();
        if (tags.contains(areaTag) && tags.contains(CirnoStage1EnemyTag) && entity.isAlive()) return false;
    }
    return true;
}

function cirnoStage1ContinueSpawns(server, level, area, encounter) {
    var data = cirnoStage1Data(area);
    if (!data.getBoolean('Triggered') || data.getBoolean('SpawnComplete')) return;
    // Installed KubeJS exposes Minecraft game time as getTime(), not getGameTime().
    var now = Number(level.getTime());
    if (now < Number(data.getLong('SpawnRetryDue'))) return;
    var areaTag = cirnoStage1TagFor(area);
    var retrying = data.contains('SpawnRetryDue');
    var complete = true;
    for (var i = 0; i < encounter.spawns.length; i++) {
        var key = 'Spawned' + i;
        if (data.getBoolean(key)) continue;
        var spawn = cirnoStage1Spawn(server, encounter, area, encounter.spawns[i],
            encounter.positions[i], areaTag, i);
        if (spawn) {
            data.putBoolean(key, true);
            if (encounter.spawns[i].boss && !data.getBoolean('OpeningDone')
                && !data.contains('OpeningDue')) {
                data.putLong('OpeningDue', now + CirnoStage1DamageDelay);
            }
        } else {
            complete = false;
        }
    }
    data.putBoolean('SpawnComplete', complete);
    if (complete) {
        data.remove('SpawnRetryDue');
        console.info('[CirnoStage1] wave=' + encounter.id + ' spawn complete area=' + area.getUuid());
    } else {
        data.putLong('SpawnRetryDue', now + 20);
        // Log the first failed attempt, not every retry tick.
        if (!retrying) console.warn('[CirnoStage1] wave=' + encounter.id
            + ' spawn incomplete; retrying failed slots every 20 ticks area=' + area.getUuid());
    }
    LoquatAreaManager.of(level).setDirty();
}

function cirnoStage1RunOpening(server, level, area, encounter) {
    var data = cirnoStage1Data(area);
    if (!data.contains('OpeningDue')) return;
    if (Number(level.getTime()) < Number(data.getLong('OpeningDue'))) return;
    var areaTag = cirnoStage1TagFor(area);
    // Original damage command block: [16, 1, 51].
    var center = cirnoStage1WorldPoint(area, encounter, [16.5, 1.5, 51.5], 0);
    var prefix = 'execute in ' + CirnoStage1Dimension + ' positioned '
        + Number(center.x) + ' ' + Number(center.y) + ' ' + Number(center.z);
    var boss = '@e[type=youkaishomecoming:cirno,tag=' + areaTag
        + ',tag=' + CirnoStage1BossTag + ',limit=1,sort=nearest]';
    if (Number(server.runCommandSilent(prefix + ' if entity ' + boss)) > 0) {
        // A departed trigger player cannot start a fight in another dimension.
        if (Number(server.runCommandSilent(prefix + ' if entity @p[distance=..30]')) <= 0) return;
        // Zero damage may return 0 after setting the boss target; do not repeat it.
        server.runCommandSilent(prefix + ' run damage ' + boss
            + ' 0 youkaishomecoming:danmaku by @p[distance=..30]');
        server.runCommandSilent(prefix + ' as ' + boss
            + ' run say 居然是想要抢夺偶最强名号的恶敌吗？偶接受你的挑战！雹符「Hailstorm」');
    }
    data.remove('OpeningDue');
    data.putBoolean('OpeningDone', true);
    LoquatAreaManager.of(level).setDirty();
    console.info('[CirnoStage1] wave=' + encounter.id + ' opening complete area=' + area.getUuid());
}

function cirnoStage1IsMainTarget(entity, area, encounter) {
    if (encounter.id !== '4' || String(entity.type) !== 'youkaishomecoming:cirno') return false;
    var tags = entity.getTags();
    var areaTag = cirnoStage1TagFor(area);
    return tags.contains(CirnoStage1EnemyTag) && tags.contains(CirnoStage1BossTag)
        && tags.contains(areaTag) && tags.contains(areaTag + '_spawn_2');
}

function cirnoStage1Complete(server, level, area, encounter) {
    var data = cirnoStage1Data(area);
    if (!data.getBoolean('Triggered') || !data.getBoolean('Spawned2')
        || data.getBoolean('MainTargetDefeated')) return;
    // Snapshot recipients at victory; later visitors cannot claim this run's reward.
    for (var player of cirnoStage1InstancePlayers(level, area, encounter)) {
        data.putBoolean('ReturnEligible_' + String(player.getUuid()), true);
    }
    data.putBoolean('MainTargetDefeated', true);
    data.remove('OpeningDue');
    data.putBoolean('OpeningDone', true);
    LoquatAreaManager.of(level).setDirty();
    console.info('[CirnoStage1] main target defeated area=' + area.getUuid());
    cirnoStage1GiveReturnItems(server, level, area, encounter);
}

function cirnoStage1GiveReturnItems(server, level, area, encounter) {
    var data = cirnoStage1Data(area);
    if (!data.getBoolean('MainTargetDefeated')) return;
    var now = Number(level.getTime());
    if (now < Number(data.getLong('ReturnRetryDue'))) return;
    var failed = false;
    for (var player of cirnoStage1InstancePlayers(level, area, encounter)) {
        var uuid = String(player.getUuid());
        var key = 'ReturnRewarded_' + uuid;
        if (!data.getBoolean('ReturnEligible_' + uuid) || data.getBoolean(key)) continue;
        // Player-only /give targets reject a bare UUID. Resolve it with execute as,
        // then give to that player; vanilla drops the item if their inventory is full.
        var command = 'execute in ' + CirnoStage1Dimension + ' as ' + uuid
            + ' run give @s ' + CirnoStage1ReturnItem + ' 1';
        if (Number(server.runCommandSilent(command)) > 0) {
            data.putBoolean(key, true);
            LoquatAreaManager.of(level).setDirty();
            console.info('[CirnoStage1] return item granted player=' + uuid + ' area=' + area.getUuid());
            server.runCommandSilent('execute in ' + CirnoStage1Dimension + ' as ' + uuid
                + ' run tellraw @s ' + JSON.stringify({
                    text: '你已击破关卡，使用物品返回主世界', color: 'green'
                }));
        } else {
            failed = true;
            if (!data.contains('ReturnRetryDue')) console.warn('[CirnoStage1] return item failed; retry in 20 ticks player=' + uuid);
        }
    }
    if (failed) {
        data.putLong('ReturnRetryDue', now + 20);
        LoquatAreaManager.of(level).setDirty();
    } else if (data.contains('ReturnRetryDue')) {
        data.remove('ReturnRetryDue');
        LoquatAreaManager.of(level).setDirty();
    }
}

EntityEvents.death(event => {
    var entity = event.entity;
    var level = entity.level;
    if (String(level.dimension) !== CirnoStage1Dimension) return;
    var tags = entity.getTags();
    if (!tags.contains(CirnoStage1EnemyTag)) return;
    for (var area of LoquatAreaManager.of(level).areas()) {
        if (!area.getTags().contains(CirnoStage1AreaTag)) continue;
        var areaTag = cirnoStage1TagFor(area);
        if (!tags.contains(areaTag)) continue;
        var encounter = cirnoStage1FindEncounter(cirnoStage1AreaId(area));
        if (!encounter) continue;
        if (encounter.id === '4') {
            if (cirnoStage1IsMainTarget(entity, area, encounter)) {
                cirnoStage1Complete(event.server, level, area, encounter);
            }
        } else {
            var data = cirnoStage1Data(area);
            if (!data.getBoolean('TrackWaveKills')) return;
            for (var i = 0; i < encounter.spawns.length; i++) {
                if (!tags.contains(areaTag + '_spawn_' + i) || String(entity.type) !== encounter.spawns[i].type
                    || !data.getBoolean('Spawned' + i) || data.getBoolean('Killed' + i)) continue;
                data.putBoolean('Killed' + i, true);
                LoquatAreaManager.of(level).setDirty();
                break;
            }
        }
        return;
    }
});

function cirnoStage1Aggro(entities, area, players) {
    var trackKills = cirnoStage1Data(area).getBoolean('TrackWaveKills');
    var areaTag = cirnoStage1TagFor(area);
    for (var mob of entities) {
        var tags = mob.getTags();
        // Cirno's YH spell/session target is started by the original delayed damage.
        if (!tags.contains(areaTag) || !tags.contains(CirnoStage1EnemyTag)
            || tags.contains(CirnoStage1BossTag) || !mob.isAlive()) continue;
        // Clear-gated enemies must survive ordinary hostile-mob despawn.
        if (trackKills && !mob.isPersistenceRequired()) mob.setPersistenceRequired();
        var target = null;
        var bestDistance = Infinity;
        var mobX = cirnoStage1Coord(mob, 'x');
        var mobY = cirnoStage1Coord(mob, 'y');
        var mobZ = cirnoStage1Coord(mob, 'z');
        for (var player of players) {
            if (player.isCreative()) continue;
            var dx = cirnoStage1Coord(player, 'x') - mobX;
            var dy = cirnoStage1Coord(player, 'y') - mobY;
            var dz = cirnoStage1Coord(player, 'z') - mobZ;
            var distance = dx * dx + dy * dy + dz * dz;
            if (distance < bestDistance) { target = player; bestDistance = distance; }
        }
        var current = mob.getTarget();
        if (target) {
            var targetUuid = target.getUuid();
            if (!current || String(current.getUuid()) !== String(targetUuid)) mob.setTarget(target);
            if (String(mob.getPersistentAngerTarget()) !== String(targetUuid)
                || Number(mob.getRemainingPersistentAngerTime()) <= 0) {
                mob.setPersistentAngerTarget(targetUuid);
                mob.startPersistentAngerTimer();
            }
        } else {
            if (current) mob.setTarget(null);
            if (mob.getPersistentAngerTarget() != null) mob.setPersistentAngerTarget(null);
            if (Number(mob.getRemainingPersistentAngerTime()) > 0) mob.setRemainingPersistentAngerTime(0);
        }
    }
}

ServerEvents.tick(event => {
    var server = event.server;
    for (var level of server.getAllLevels()) {
        if (String(level.dimension) !== CirnoStage1Dimension) continue;
        var instances = {};
        for (var area of LoquatAreaManager.of(level).areas()) {
            if (!area.getTags().contains(CirnoStage1AreaTag)) continue;
            var encounter = cirnoStage1FindEncounter(cirnoStage1AreaId(area));
            if (!encounter) continue;
            // Each wave's AABB has a different origin, but they share a structure origin.
            var origin = cirnoStage1WorldPoint(area, encounter, [0, 0, 0], 0);
            var key = origin.x + ',' + origin.y + ',' + origin.z;
            var instance = instances[key];
            if (!instance) {
                instance = { waves: [], players: cirnoStage1InstancePlayers(level, area, encounter) };
                instances[key] = instance;
            }
            instance.waves[Number(encounter.id) - 1] = { area: area, encounter: encounter };
        }

        var targeting = [];
        for (var key in instances) {
            var instance = instances[key];
            var players = instance.players;
            var earlierCleared = players.length > 0;
            for (var i = 0; i < instance.waves.length; i++) {
                var wave = instance.waves[i];
                if (!wave) {
                    earlierCleared = false;
                    continue;
                }
                var area = wave.area, encounter = wave.encounter;
                var data = cirnoStage1Data(area);
                if (data.getBoolean('Triggered')) {
                    cirnoStage1ContinueSpawns(server, level, area, encounter);
                } else if (earlierCleared) {
                    var trigger = i === 0 ? cirnoStage1PlayerPastPlane(players, area, encounter) : players[0];
                    if (trigger) cirnoStage1Trigger(server, level, area, encounter, trigger);
                }
                if (data.getBoolean('Triggered')) {
                    cirnoStage1RunOpening(server, level, area, encounter);
                    targeting.push({ area: area, encounter: encounter, players: players });
                }
                if (earlierCleared && i + 1 < instance.waves.length) {
                    earlierCleared = cirnoStage1WaveCleared(level, area, encounter, data);
                }
            }
        }
        // Query once after all waves spawn so new fairies acquire targets this tick.
        if (targeting.length > 0) {
            var entities = level.getEntities();
            for (var job of targeting) {
                var encounter = job.encounter;
                if (encounter.id === '4' && !cirnoStage1Data(job.area).getBoolean('MainTargetDefeated')) {
                    for (var entity of entities) {
                        // Absence/discard/unload is not evidence of a kill.
                        if (cirnoStage1IsMainTarget(entity, job.area, encounter) && entity.isBeaten()) {
                            cirnoStage1Complete(server, level, job.area, encounter);
                            break;
                        }
                    }
                }
                cirnoStage1GiveReturnItems(server, level, job.area, encounter);
                cirnoStage1Aggro(entities, job.area, job.players);
            }
        }
    }
});

console.info('[CirnoStage1] runtime=2026-11-29.1 loaded (first Z plane; clear-gated waves; return reward and clear message)');
