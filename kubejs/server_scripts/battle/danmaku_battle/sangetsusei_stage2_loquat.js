// priority: 10
// Read native YH defeat before stage_key_items removes beaten mobs.
// Geometry and spawns use touhou:level2 local coordinates; translation only.
var SangetsuseiDimension = 'dynamicstage:stg_stage';
var SangetsuseiAreaTag = 'yh_sangetsusei_stage2';
var SangetsuseiEnemyTag = 'yh_sangetsusei_enemy';
var SangetsuseiBossTag = 'yh_sangetsusei_boss';
var SangetsuseiBounds = [-1, 0, 0, 133, 91, 200];
// BEGIN GENERATED ENCOUNTERS
var SangetsuseiEncounters = [
    {id: "entrance", box: [48, 0, 165, 112, 35, 200], spawns: [
        {"type": "arcadiandream:fairy", "pos": [62.5, 6.5, 171.5]},
        {"type": "arcadiandream:sunflower_fairy", "pos": [58.5, 12.5, 165.5]},
        {"type": "arcadiandream:fairy", "pos": [64.5, 6.5, 171.5]},
        {"type": "arcadiandream:fairy", "pos": [62.5, 7.5, 179.5]},
        {"type": "arcadiandream:sunflower_fairy", "pos": [56.5, 12.5, 164.5]},
        {"type": "arcadiandream:fairy", "pos": [63.5, 7.5, 178.5]},
        {"type": "arcadiandream:sunflower_fairy", "pos": [63.5, 7.5, 179.5]},
        {"type": "arcadiandream:fairy", "pos": [75.5, 7.5, 184.5]},
        {"type": "arcadiandream:fairy", "pos": [76.5, 7.5, 183.5]},
        {"type": "arcadiandream:sunflower_fairy", "pos": [76.5, 7.5, 184.5]},
        {"type": "arcadiandream:fairy", "pos": [86.5, 7.5, 171.5]},
        {"type": "arcadiandream:fairy", "pos": [87.5, 7.5, 170.5]},
        {"type": "arcadiandream:sunflower_fairy", "pos": [87.5, 7.5, 171.5]},
    ]},
    {id: "south_west", box: [45, 0, 134, 77, 35, 165], spawns: [
        {"type": "arcadiandream:fairy", "pos": [63.5, 7.5, 146.5]},
        {"type": "arcadiandream:fairy", "pos": [63.5, 7.5, 156.5]},
        {"type": "arcadiandream:fairy", "pos": [64.5, 7.5, 145.5]},
        {"type": "arcadiandream:sunflower_fairy", "pos": [64.5, 7.5, 146.5]},
        {"type": "arcadiandream:fairy", "pos": [64.5, 7.5, 155.5]},
        {"type": "arcadiandream:sunflower_fairy", "pos": [64.5, 7.5, 156.5]},
    ]},
    {id: "south_east", box: [77, 0, 134, 133, 35, 165], spawns: [
        {"type": "arcadiandream:fairy", "pos": [83.5, 6.5, 153.5]},
        {"type": "arcadiandream:sunflower_fairy", "pos": [84.5, 6.5, 152.5]},
        {"type": "arcadiandream:fairy", "pos": [85.5, 6.5, 153.5]},
        {"type": "arcadiandream:fairy", "pos": [83.5, 7.5, 153.5]},
        {"type": "arcadiandream:fairy", "pos": [84.5, 7.5, 152.5]},
        {"type": "arcadiandream:sunflower_fairy", "pos": [84.5, 7.5, 153.5]},
        {"type": "arcadiandream:fairy", "pos": [85.5, 7.5, 153.5]},
        {"type": "arcadiandream:fairy", "pos": [105.5, 7.5, 146.5]},
        {"type": "arcadiandream:fairy", "pos": [106.5, 7.5, 145.5]},
        {"type": "arcadiandream:sunflower_fairy", "pos": [106.5, 7.5, 146.5]},
    ]},
    {id: "west", box: [20, 0, 83, 61, 35, 134], spawns: [
        {"type": "arcadiandream:fairy", "pos": [37.5, 17.5, 101.5]},
        {"type": "arcadiandream:fairy", "pos": [38.5, 17.5, 100.5]},
        {"type": "arcadiandream:sunflower_fairy", "pos": [38.5, 17.5, 101.5]},
        {"type": "arcadiandream:fairy", "pos": [55.5, 17.5, 104.5]},
        {"type": "arcadiandream:fairy", "pos": [56.5, 17.5, 103.5]},
        {"type": "arcadiandream:sunflower_fairy", "pos": [56.5, 17.5, 104.5]},
    ]},
    {id: "east", box: [92, 0, 84, 133, 35, 134], spawns: [
        {"type": "arcadiandream:fairy", "pos": [98.5, 17.5, 98.5]},
        {"type": "arcadiandream:fairy", "pos": [99.5, 17.5, 97.5]},
        {"type": "arcadiandream:sunflower_fairy", "pos": [99.5, 17.5, 98.5]},
        {"type": "arcadiandream:fairy", "pos": [115.5, 17.5, 131.5]},
        {"type": "arcadiandream:fairy", "pos": [116.5, 17.5, 130.5]},
        {"type": "arcadiandream:sunflower_fairy", "pos": [116.5, 17.5, 131.5]},
        {"type": "arcadiandream:fairy", "pos": [121.5, 17.5, 102.5]},
        {"type": "arcadiandream:fairy", "pos": [122.5, 17.5, 101.5]},
        {"type": "arcadiandream:sunflower_fairy", "pos": [122.5, 17.5, 102.5]},
        {"type": "youkaishomecoming:rumia", "pos": [123.5, 17.5, 102.5], "boss": true},
    ]},
    {id: "luna", box: [20, 0, 30, 53, 35, 83], spawns: [
        {"type": "youkaishomecoming:luna_child", "pos": [45.5, 16.5, 52.5], "boss": true, "speech": "居然不逃跑而迎面向这里走来了吗？不得不进行战斗了呢。"},
        {"type": "arcadiandream:fairy", "pos": [40.5, 17.5, 53.5]},
        {"type": "arcadiandream:fairy", "pos": [41.5, 17.5, 52.5]},
        {"type": "arcadiandream:sunflower_fairy", "pos": [41.5, 17.5, 53.5]},
        {"type": "arcadiandream:fairy", "pos": [41.5, 17.5, 68.5]},
        {"type": "arcadiandream:fairy", "pos": [42.5, 17.5, 67.5]},
        {"type": "arcadiandream:sunflower_fairy", "pos": [42.5, 17.5, 68.5]},
    ]},
    {id: "north", box: [53, 0, 30, 80, 26, 84], spawns: [
        {"type": "arcadiandream:fairy", "pos": [61.5, 17.5, 46.5]},
        {"type": "arcadiandream:fairy", "pos": [62.5, 17.5, 45.5]},
        {"type": "arcadiandream:sunflower_fairy", "pos": [62.5, 17.5, 46.5]},
    ]},
    {id: "north_east", box: [80, 0, 30, 115, 35, 84], spawns: [
        {"type": "arcadiandream:fairy", "pos": [94.5, 17.5, 49.5]},
        {"type": "arcadiandream:fairy", "pos": [94.5, 17.5, 71.5]},
        {"type": "arcadiandream:fairy", "pos": [95.5, 17.5, 48.5]},
        {"type": "arcadiandream:sunflower_fairy", "pos": [95.5, 17.5, 49.5]},
        {"type": "arcadiandream:fairy", "pos": [95.5, 17.5, 70.5]},
        {"type": "arcadiandream:sunflower_fairy", "pos": [95.5, 17.5, 71.5]},
    ]},
    {id: "sunny", box: [61, 0, 84, 92, 35, 134], spawns: [
        {"type": "arcadiandream:fairy", "pos": [69.5, 17.5, 105.5]},
        {"type": "youkaishomecoming:sunny_milk", "pos": [70.5, 17.5, 104.5], "boss": true, "speech": "哇，是送上门的人类！好，到我大展身手的时候了！"},
        {"type": "arcadiandream:sunflower_fairy", "pos": [70.5, 17.5, 105.5]},
        {"type": "arcadiandream:fairy", "pos": [84.5, 17.5, 104.5]},
        {"type": "arcadiandream:fairy", "pos": [85.5, 17.5, 103.5]},
        {"type": "arcadiandream:sunflower_fairy", "pos": [85.5, 17.5, 104.5]},
    ]},
    {id: "tree", box: [53, 26, 45, 94, 80, 92], spawns: [
        {"type": "youkaishomecoming:star_sapphire", "pos": [76.5, 40.5, 72.5], "boss": true, "speech": "找到这里还不罢休吗，确定要打？看样子逃不掉了呢。"},
    ]},
];
// END GENERATED ENCOUNTERS
var SangetsuseiFinale = {
    id: 'finale', box: [55, 0, 96, 92, 35, 132],
    spawns: [
        {type: 'youkaishomecoming:sunny_milk', pos: [65.5,18.5,111.5], gather: [67.5,17.5,111.5], boss: true, from: 'sunny', speech: '无论战或逃，你还是有一套嘛，但是到此为止了！'},
        {type: 'youkaishomecoming:star_sapphire', pos: [68.5,18.5,114.5], gather: [68.5,17.5,112.5], boss: true, from: 'tree', speech: '可不要被闪闪星光迷住了眼哦~'},
        {type: 'youkaishomecoming:luna_child', pos: [71.5,18.5,111.5], gather: [69.5,17.5,111.5], boss: true, from: 'luna', speech: '大家的背后就由我来守着吧。'}
    ]
};

function sangetsuseiData(area) {
    return area.getAttachedData() || area.getOrCreateAttachedData();
}
function sangetsuseiDirty(level) { LoquatAreaManager.of(level).setDirty(); }
function sangetsuseiTag(area) { return 'yh_sg_' + String(area.getUuid()).replace(/-/g, ''); }
function sangetsuseiSlot(area, encounter, slot) { return sangetsuseiTag(area) + '_' + encounter.id + '_spawn_' + slot; }
function sangetsuseiCoord(entity, axis) {
    return Number(entity['get' + axis.toUpperCase()]());
}
function sangetsuseiPoint(area, pos) {
    var o = area.getOrigin();
    return [Number(o.x()) + pos[0], Number(o.y()) + pos[1], Number(o.z()) + pos[2]];
}
function sangetsuseiInside(player, area, box) {
    var min = sangetsuseiPoint(area, box);
    var max = sangetsuseiPoint(area, [box[3], box[4], box[5]]);
    return sangetsuseiCoord(player, 'x') >= min[0] && sangetsuseiCoord(player, 'x') < max[0]
        && sangetsuseiCoord(player, 'y') >= min[1] && sangetsuseiCoord(player, 'y') < max[1]
        && sangetsuseiCoord(player, 'z') >= min[2] && sangetsuseiCoord(player, 'z') < max[2];
}
function sangetsuseiPlayers(level, area) {
    var result = [];
    for (var p of level.players) {
        if (p.isAlive() && !p.isSpectator() && sangetsuseiInside(p, area, SangetsuseiBounds)) result.push(p);
    }
    return result;
}
function sangetsuseiNearest(entity, players) {
    var best = Infinity, target = null;
    for (var p of players) {
        if (p.isCreative()) continue;
        var dx = sangetsuseiCoord(entity, 'x') - sangetsuseiCoord(p, 'x');
        var dy = sangetsuseiCoord(entity, 'y') - sangetsuseiCoord(p, 'y');
        var dz = sangetsuseiCoord(entity, 'z') - sangetsuseiCoord(p, 'z');
        var distance = dx * dx + dy * dy + dz * dz;
        if (distance < best) { best = distance; target = p; }
    }
    return target;
}
function sangetsuseiPrefix() { return 'execute in ' + SangetsuseiDimension; }
function sangetsuseiSelector(area, encounter, slot) {
    return '@e[type=' + encounter.spawns[slot].type + ',tag=' + sangetsuseiTag(area)
        + ',tag=' + sangetsuseiSlot(area, encounter, slot) + ',limit=1]';
}
function sangetsuseiFindEntity(level, tag, type) {
    for (var e of level.getEntities()) {
        if (String(e.type) === type && e.getTags().contains(tag) && e.isAlive()) return e;
    }
    return null;
}
function sangetsuseiMessage(server, players, text, color) {
    for (var p of players) server.runCommandSilent(sangetsuseiPrefix() + ' as ' + String(p.getUuid())
        + ' run tellraw @s ' + JSON.stringify({text: text, color: color || 'yellow'}));
}
function sangetsuseiEncounter(id) {
    for (var e of SangetsuseiEncounters) if (e.id === id) return e;
    return null;
}
function sangetsuseiBossIndex(encounter) {
    for (var i = 0; i < encounter.spawns.length; i++) if (encounter.spawns[i].boss) return i;
    return -1;
}
function sangetsuseiSpawn(server, level, area, encounter, i) {
    var spec = encounter.spawns[i];
    var slotTag = sangetsuseiSlot(area, encounter, i);
    var existing = sangetsuseiFindEntity(level, slotTag, spec.type);
    if (!existing && spec.from) {
        var solo = sangetsuseiEncounter(spec.from);
        var old = sangetsuseiFindEntity(level, sangetsuseiSlot(area, solo, sangetsuseiBossIndex(solo)), spec.type);
        // A native beaten fairy cannot be healed back into a fresh encounter.
        if (old && !old.isBeaten()) {
            var oldSelector = sangetsuseiSelector(area, solo, sangetsuseiBossIndex(solo));
            var pos = sangetsuseiPoint(area, spec.gather);
            if (Number(server.runCommandSilent(sangetsuseiPrefix() + ' run tp ' + oldSelector + ' ' + pos.join(' '))) <= 0) return false;
            if (Number(server.runCommandSilent(sangetsuseiPrefix() + ' run tag ' + oldSelector + ' add ' + slotTag)) <= 0) return false;
            existing = old;
        }
    }
    if (!existing) {
        var point = sangetsuseiPoint(area, spec.pos);
        // Retain finalizeSpawn; do not summon with an NBT Tags compound.
        if (Number(server.runCommandSilent(sangetsuseiPrefix() + ' positioned ' + point.join(' ')
            + ' summon ' + spec.type + ' run tag @s add ' + slotTag)) <= 0) return false;
    }
    var tags = [SangetsuseiEnemyTag, sangetsuseiTag(area)];
    if (spec.boss) tags.push(SangetsuseiBossTag);
    for (var tag of tags) server.runCommandSilent(sangetsuseiPrefix() + ' run tag @e[tag=' + slotTag + '] add ' + tag);
    return true;
}
function sangetsuseiContinue(server, level, area, encounter) {
    var d = sangetsuseiData(area), id = encounter.id;
    if (!d.getBoolean('Started_' + id) || d.getBoolean('Complete_' + id)) return;
    var now = Number(level.getTime());
    if (now < Number(d.getLong('Retry_' + id))) return;
    var complete = true;
    for (var i = 0; i < encounter.spawns.length; i++) {
        if (d.getBoolean('Spawned_' + id + '_' + i)) continue;
        if (sangetsuseiSpawn(server, level, area, encounter, i)) {
            d.putBoolean('Spawned_' + id + '_' + i, true);
            if (encounter.spawns[i].boss && !d.contains('OpeningDue_' + id + '_' + i)) {
                d.putLong('OpeningDue_' + id + '_' + i, now + (id === 'finale' ? 24 + i * 8 : 8));
            }
        } else complete = false;
    }
    d.putBoolean('Complete_' + id, complete);
    if (complete) {
        d.remove('Retry_' + id);
        console.info('[SangetsuseiStage2] encounter=' + id + ' spawn complete area=' + area.getUuid());
    } else {
        if (!d.contains('Retry_' + id)) console.warn('[SangetsuseiStage2] encounter=' + id + ' spawn incomplete; retry in 20 ticks area=' + area.getUuid());
        d.putLong('Retry_' + id, now + 20);
    }
    sangetsuseiDirty(level);
}
function sangetsuseiStart(server, level, area, encounter, player) {
    var d = sangetsuseiData(area);
    d.putBoolean('Started_' + encounter.id, true);
    d.putString('Trigger_' + encounter.id, String(player.getUuid()));
    sangetsuseiDirty(level);
    sangetsuseiContinue(server, level, area, encounter);
}
function sangetsuseiOpenings(server, level, area, encounter, players) {
    var d = sangetsuseiData(area), now = Number(level.getTime());
    for (var i = 0; i < encounter.spawns.length; i++) {
        var key = encounter.id + '_' + i, dueKey = 'OpeningDue_' + key;
        if (!d.contains(dueKey) || now < Number(d.getLong(dueKey))) continue;
        // Central phase owns any reused fairy; its former solo opening is cancelled.
        if (d.getBoolean('Started_finale') && ['sunny', 'luna', 'tree'].indexOf(encounter.id) >= 0) {
            d.remove(dueKey); sangetsuseiDirty(level); continue;
        }
        var spec = encounter.spawns[i];
        var entity = sangetsuseiFindEntity(level, sangetsuseiSlot(area, encounter, i), spec.type);
        if (!entity || entity.isBeaten() || d.getBoolean('Defeated_' + key)) {
            d.remove(dueKey); sangetsuseiDirty(level); continue;
        }
        var target = sangetsuseiNearest(entity, players);
        if (!target) continue;
        var selector = sangetsuseiSelector(area, encounter, i);
        if (encounter.id === 'finale' && !d.getBoolean('Prepared_' + key)) {
            // Vanilla health and YH spell HP have separate maxima in installed 0.37.
            // Use the public combat-HP setters used by YH's SetSpellHealthAction.
            if (Number(server.runCommandSilent(sangetsuseiPrefix() + ' run attribute ' + selector + ' minecraft:generic.max_health base set 50')) <= 0) continue;
            entity.combatProgress.maxProgress = 50;
            entity.setCombatProgress(50);
            entity.validateData();
            d.putBoolean('Prepared_' + key, true);
        }
        // 1 is the effective attribute cap; the old random global command used 999.
        server.runCommandSilent(sangetsuseiPrefix() + ' run attribute ' + selector + ' minecraft:generic.knockback_resistance base set 1');
        server.runCommandSilent(sangetsuseiPrefix() + ' run damage ' + selector
            + ' 0 youkaishomecoming:danmaku by ' + String(target.getUuid()));
        // Zero damage can return 0 after starting a native session; never loop it.
        d.remove(dueKey);
        d.putBoolean('Opened_' + key, true);
        sangetsuseiDirty(level);
        if (spec.speech) sangetsuseiMessage(server, players, spec.speech);
        console.info('[SangetsuseiStage2] encounter=' + encounter.id + ' boss=' + i + ' opening area=' + area.getUuid());
    }
}
function sangetsuseiCanFinale(area) {
    var d = sangetsuseiData(area);
    for (var id of ['sunny', 'luna', 'tree']) {
        var e = sangetsuseiEncounter(id);
        if (!d.getBoolean('Spawned_' + id + '_' + sangetsuseiBossIndex(e))) return false;
    }
    return true;
}
function sangetsuseiFinaleIntro(server, level, area, players) {
    var d = sangetsuseiData(area);
    if (!d.getBoolean('Complete_finale') || d.getBoolean('FinaleIntro')) return;
    var trigger = String(d.getString('Trigger_finale'));
    var now = Number(level.getTime());
    for (var i = 0; i < 3; i++) {
        if (!d.getBoolean('Defeated_finale_' + i)) d.putLong('OpeningDue_finale_' + i, now + 24 + i * 8);
    }
    for (var p of players) {
        if (String(p.getUuid()) === trigger) {
            server.runCommandSilent(sangetsuseiPrefix() + ' as ' + trigger + ' run tp @s '
                + sangetsuseiPoint(area, [68.5,17.5,111.5]).join(' '));
        }
    }
    sangetsuseiMessage(server, players, '人都到齐了，让你见识一下我们热血沸腾的组合技！');
    for (var p of players) server.runCommandSilent(sangetsuseiPrefix() + ' as ' + String(p.getUuid())
        + ' at @s run playsound arcadiandream:records/fairy_playground music @s ~ ~ ~ 10 1.25');
    d.putBoolean('FinaleIntro', true);
    sangetsuseiDirty(level);
}
function sangetsuseiDefeat(level, area, entity) {
    var d = sangetsuseiData(area);
    if (!d.getBoolean('Started_finale')) return;
    var tags = entity.getTags();
    if (!tags.contains(sangetsuseiTag(area)) || !tags.contains(SangetsuseiBossTag)) return;
    for (var i = 0; i < SangetsuseiFinale.spawns.length; i++) {
        var key = 'finale_' + i;
        if (String(entity.type) !== SangetsuseiFinale.spawns[i].type
            || !tags.contains(sangetsuseiSlot(area, SangetsuseiFinale, i))
            || !d.getBoolean('Spawned_' + key) || d.getBoolean('Defeated_' + key)) continue;
        d.putBoolean('Defeated_' + key, true);
        d.remove('OpeningDue_' + key);
        sangetsuseiDirty(level);
        console.info('[SangetsuseiStage2] final boss=' + i + ' defeated area=' + area.getUuid());
    }
}
function sangetsuseiVictory(server, level, area, players) {
    var d = sangetsuseiData(area);
    if (d.getBoolean('Cleared')) return;
    for (var i = 0; i < 3; i++) if (!d.getBoolean('Defeated_finale_' + i)) return;
    for (var p of players) d.putBoolean('ReturnEligible_' + String(p.getUuid()), true);
    d.putBoolean('Cleared', true);
    sangetsuseiDirty(level);
    sangetsuseiMessage(server, players, '可算是赶跑了这些吵闹的家伙，去看看它们在树屋里藏了什么吧');
    for (var p of players) {
        var as = sangetsuseiPrefix() + ' as ' + String(p.getUuid());
        server.runCommandSilent(as + ' run stopsound @s music arcadiandream:records/fairy_playground');
        if (!p.isCreative()) server.runCommandSilent(as + ' run gamemode survival @s');
    }
    console.info('[SangetsuseiStage2] stage cleared area=' + area.getUuid());
}
function sangetsuseiRewards(server, level, area, players) {
    var d = sangetsuseiData(area), now = Number(level.getTime());
    if (!d.getBoolean('Cleared') || now < Number(d.getLong('ReturnRetryDue'))) return;
    var failed = false;
    for (var p of players) {
        var uuid = String(p.getUuid()), key = 'ReturnRewarded_' + uuid;
        if (!d.getBoolean('ReturnEligible_' + uuid) || d.getBoolean(key)) continue;
        if (Number(server.runCommandSilent(sangetsuseiPrefix() + ' as ' + uuid
            + ' run give @s kubejs:touhou_return_to_overworld 1')) > 0) {
            d.putBoolean(key, true);
            sangetsuseiDirty(level);
            sangetsuseiMessage(server, [p], '你已击破关卡，使用物品返回主世界', 'green');
            console.info('[SangetsuseiStage2] return item granted player=' + uuid + ' area=' + area.getUuid());
        } else failed = true;
    }
    if (failed) {
        if (!d.contains('ReturnRetryDue')) console.warn('[SangetsuseiStage2] return item failed; retry in 20 ticks area=' + area.getUuid());
        d.putLong('ReturnRetryDue', now + 20); sangetsuseiDirty(level);
    } else if (d.contains('ReturnRetryDue')) {
        d.remove('ReturnRetryDue'); sangetsuseiDirty(level);
    }
}
function sangetsuseiAggro(entities, area, players) {
    var areaTag = sangetsuseiTag(area);
    for (var mob of entities) {
        var tags = mob.getTags();
        if (!tags.contains(areaTag) || !tags.contains(SangetsuseiEnemyTag)
            || tags.contains(SangetsuseiBossTag) || !mob.isAlive()) continue;
        var target = sangetsuseiNearest(mob, players), current = mob.getTarget();
        if (target) {
            var uuid = target.getUuid();
            if (!current || String(current.getUuid()) !== String(uuid)) mob.setTarget(target);
            if (String(mob.getPersistentAngerTarget()) !== String(uuid)
                || Number(mob.getRemainingPersistentAngerTime()) <= 0) {
                mob.setPersistentAngerTarget(uuid); mob.startPersistentAngerTimer();
            }
        } else {
            if (current) mob.setTarget(null);
            if (mob.getPersistentAngerTarget() != null) mob.setPersistentAngerTarget(null);
            if (Number(mob.getRemainingPersistentAngerTime()) > 0) mob.setRemainingPersistentAngerTime(0);
        }
    }
}
EntityEvents.death(event => {
    var level = event.entity.level;
    if (String(level.dimension) !== SangetsuseiDimension) return;
    for (var area of LoquatAreaManager.of(level).areas()) {
        if (!area.getTags().contains(SangetsuseiAreaTag)) continue;
        sangetsuseiDefeat(level, area, event.entity);
        sangetsuseiVictory(event.server, level, area, sangetsuseiPlayers(level, area));
    }
});
ServerEvents.tick(event => {
    var server = event.server;
    for (var level of server.getAllLevels()) {
        if (String(level.dimension) !== SangetsuseiDimension) continue;
        var jobs = [];
        for (var area of LoquatAreaManager.of(level).areas()) {
            if (!area.getTags().contains(SangetsuseiAreaTag)) continue;
            var players = sangetsuseiPlayers(level, area), d = sangetsuseiData(area);
            if (players.length && !d.getBoolean('Cleared')) {
                for (var encounter of SangetsuseiEncounters) {
                    if (!d.getBoolean('Started_' + encounter.id)) {
                        // Once gathered, the trio cannot also trigger another solo encounter.
                        if (d.getBoolean('Started_finale') && ['sunny', 'luna', 'tree'].indexOf(encounter.id) >= 0) continue;
                        for (var p of players) {
                            if (sangetsuseiInside(p, area, encounter.box)) {
                                sangetsuseiStart(server, level, area, encounter, p); break;
                            }
                        }
                    } else sangetsuseiContinue(server, level, area, encounter);
                }
                if (!d.getBoolean('Started_finale') && sangetsuseiCanFinale(area)) {
                    for (var p of players) {
                        if (sangetsuseiInside(p, area, SangetsuseiFinale.box)) {
                            sangetsuseiStart(server, level, area, SangetsuseiFinale, p); break;
                        }
                    }
                }
                if (d.getBoolean('Started_finale')) {
                    sangetsuseiContinue(server, level, area, SangetsuseiFinale);
                    sangetsuseiFinaleIntro(server, level, area, players);
                }
            }
            jobs.push({area: area, players: players});
        }
        if (!jobs.length) continue;
        var entities = level.getEntities();
        for (var job of jobs) {
            var area = job.area, players = job.players;
            for (var entity of entities) {
                if (entity.getTags().contains(SangetsuseiBossTag) && entity.isBeaten()) sangetsuseiDefeat(level, area, entity);
            }
            sangetsuseiVictory(server, level, area, players);
            if (players.length && !sangetsuseiData(area).getBoolean('Cleared')) {
                for (var encounter of SangetsuseiEncounters) sangetsuseiOpenings(server, level, area, encounter, players);
                if (sangetsuseiData(area).getBoolean('FinaleIntro')) sangetsuseiOpenings(server, level, area, SangetsuseiFinale, players);
            }
            sangetsuseiRewards(server, level, area, players);
            sangetsuseiAggro(entities, area, players);
        }
    }
});
console.info('[SangetsuseiStage2] runtime=2026-11-04.1 loaded (merged regions; solo fairies; gathered trio; persistent rewards)');
