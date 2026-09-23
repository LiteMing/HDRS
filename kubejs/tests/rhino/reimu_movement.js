// SPDX-FileCopyrightText: 2026 LiteMing
// SPDX-License-Identifier: AGPL-3.0-or-later
// Full production scripts, registered callbacks and Java collection/enum/boolean boundaries.
// Blocks, entities and events are fixtures, not a Minecraft world.
var global, ServerEvents, ItemEvents, EntityEvents, CreatureChatEvents, Java, console;
var tickHandlers, loadedHandlers, entity, server, level, warnings;
var failures = 0;

function assertThat(condition, message) {
    if (!condition) throw new Error(message);
}

function loadScripts() {
    tickHandlers = [];
    loadedHandlers = [];
    global = {};
    ServerEvents = {
        loaded: function (callback) { loadedHandlers.push(callback); },
        tick: function (callback) { tickHandlers.push(callback); }
    };
    ItemEvents = { entityInteracted: function (callback) {} };
    EntityEvents = { hurt: function (callback) {} };
    console = { info: function () {}, warn: function (message) { warnings.push(String(message)); } };
    CreatureChatEvents = {
        isNavigating: function () { return false; },
        getLocation: function () { return [20, 64, 20]; }
    };
    Java = { loadClass: function (name) {
        if (name === 'net.minecraft.world.entity.ai.goal.Goal$Flag') return { MOVE: Host.moveFlag() };
        if (name === 'net.minecraft.world.level.pathfinder.BlockPathTypes') return {};
        if (name === 'net.minecraft.core.BlockPos') return function (x, y, z) { this.x = x; this.y = y; this.z = z; };
        if (name === 'net.minecraft.world.phys.Vec3') return function (x, y, z) { return Host.vec3(x, y, z); };
        if (name === 'java.util.UUID') return { fromString: function (value) { return value; } };
        if (name === 'com.owlmaddie.events.KubeJSEventHelper') return {};
        if (name === 'net.minecraft.network.chat.Component') return { literal: function (value) { return value; } };
        throw new Error('Unmodelled Java class: ' + name);
    } };
    eval(String(Host.adventure()));
    eval(String(Host.routine()));
    for (var i = 0; i < loadedHandlers.length; i++) loadedHandlers[i]({ server: server });
}

function setup(outside) {
    warnings = [];
    var tags = {};
    var stored = {};
    var motion = Host.vec3(0, 0, 0);
    if (outside) stored.cchat_reimu_outer_mode = 'ADVENTURE';
    entity = {
        uuid: 'reimu-test', type: 'youkaishomecoming:shrine_maiden',
        x: 0, y: 64, z: 0,
        data: {},
        isLiving: function () { return true; }, isPassenger: function () { return false; },
        isAlive: function () { return true; }, isRemoved: function () { return false; }, isSpectator: function () { return false; },
        getX: function () { return this.x; }, getY: function () { return this.y; }, getZ: function () { return this.z; },
        getYRot: function () { return 0; }, getDeltaMovement: function () { return motion; },
        setDeltaMovement: function (value) { motion = value; }, setNoGravity: function () {}, isNoGravity: function () { return true; },
        setFlying: function () {}, isFlying: function () { return true; }, setYRot: function () {}, setYHeadRot: function () {}, setYBodyRot: function () {},
        getTarget: function () { return null; },
        setPathfindingMalus: function () {},
        tags: {
            contains: function (key) { return !!tags[key]; },
            add: function (key) { tags[key] = true; },
            remove: function (key) { delete tags[key]; }
        },
        persistentData: new (function () {
            this.contains = function (key) { return key === 'cchat_structure_home' ? !!outside : Object.prototype.hasOwnProperty.call(stored, key); };
            this.getString = function (key) { return stored[key] || ''; };
            this.putString = function (key, value) { stored[key] = value; };
            this.getCompound = function () { return {
                getString: function (key) { return key === 'name' ? 'shrine' : 'minecraft:overworld'; },
                getInt: function (key) { return key === 'x' ? 100 : key === 'y' ? 64 : 0; },
                getBoolean: function () { return false; }
            }; };
        })(),
        goalSelector: Host.selector(), navigation: Host.navigation(), moveControl: { setWantedPosition: function () {}, getOperation: function () { return 'WAIT'; } },
        getMoveControl: function () { return this.moveControl; }, getNavigation: function () { return this.navigation; },
        getGoalSelector: function () { return this.goalSelector; }
    };
    level = {
        dimension: 'minecraft:overworld', dayTime: function () { return 9000; },
        getEntities: function () { return Host.list(entity); },
        getBlock: function (pos) { return { id: pos.y < 64 ? 'minecraft:stone' : 'minecraft:air' }; }
    };
    entity.level = level;
    var player = { uuid: 'player-test', x: 10, y: 64, z: 0, level: level,
        getX: function () { return this.x; }, getY: function () { return this.y; }, getZ: function () { return this.z; }, getYRot: function () { return 0; },
        isAlive: function () { return true; }, isRemoved: function () { return false; }, isSpectator: function () { return false; } };
    level.getEntities = function () { return Host.list(entity, player); };
    server = {
        tickCount: 0, getAllLevels: function () { return Host.list(level); },
        getPlayerList: function () { return { getPlayers: function () { return Host.list(player); } }; }
    };
    loadScripts();
}

function tick(value) {
    server.tickCount = value;
    for (var i = 0; i < tickHandlers.length; i++) tickHandlers[i]({ server: server });
    assertThat(warnings.length === 0, 'unexpected callback warning: ' + warnings.join('; '));
}

function test(name, run) {
    try { run(); Host.print('SCENARIO PASS ' + name); }
    catch (error) { failures++; Host.print('SCENARIO FAIL ' + name + ': ' + error); }
}

test('stroll fallback yields to native idle without MOVE lock', function () {
    setup(false);
    entity.tags.add('cchat_reimu_resting');
    entity.tags.add('cchat_waiting');
    assertThat(global.reimuRoutine.triggerStroll(entity, server).success, 'native handoff failed');
    assertThat(!entity.tags.contains('cchat_reimu_resting') && !entity.tags.contains('cchat_waiting'), 'handoff retained occupied tags');
    for (var t = 20; t <= 400; t += 20) {
        tick(t);
        assertThat(!entity.goalSelector.isMoveDisabled(), 'native MOVE was disabled at tick ' + t);
    }
    assertThat(global.reimuRoutine.getStatus(entity).phase === 'idle', 'strolling outlived its deadline');
    assertThat(entity.navigation.calls === 0, 'idle fallback still drives script navigation');
});

test('rejected navigation must not report a started sweep or rest', function () {
    for (var action of ['triggerSweep', 'triggerRest']) {
        setup(false);
        entity.navigation.accepted = false;
        var result = global.reimuRoutine[action](entity, server);
        assertThat(!result.success, action + ': moveTo=false was reported as success');
        tick(20);
        assertThat(global.reimuRoutine.getStatus(entity).phase === 'idle', action + ': rejected path retained an active phase');
        assertThat(!entity.goalSelector.isMoveDisabled(), action + ': rejected path disabled native MOVE');
    }
});

test('short routine releases MOVE by timeout', function () {
    for (var action of ['triggerSweep', 'triggerRest']) {
        setup(false);
        var result = global.reimuRoutine[action](entity, server);
        assertThat(result.success, action + ': valid navigation rejected');
        tick(20);
        assertThat(entity.goalSelector.isMoveDisabled(), action + ': routine did not own MOVE');
        tick(600);
        assertThat(global.reimuRoutine.getStatus(entity).phase === 'idle', action + ': never timed out');
        assertThat(!entity.goalSelector.isMoveDisabled(), action + ': timeout did not release MOVE immediately');
    }
});

test('CChat navigation preempts an active routine without replacing its path', function () {
    for (var action of ['triggerSweep', 'triggerRest']) {
        setup(false);
        assertThat(global.reimuRoutine[action](entity, server).success, 'routine failed to start');
        tick(20);
        var before = entity.navigation.calls;
        CreatureChatEvents.isNavigating = function () { return true; };
        tick(40);
        assertThat(global.reimuRoutine.getStatus(entity).phase === 'idle', 'preempted routine stayed active');
        assertThat(entity.navigation.calls === before && !entity.navigation.stopped, 'routine replaced or stopped the new path');
        assertThat(!entity.goalSelector.isMoveDisabled(), 'routine retained MOVE lock after yielding');
    }
});

test('reload while shrine action owns MOVE restores idle control', function () {
    setup(false);
    for (var round = 0; round < 2; round++) {
        assertThat(global.reimuRoutine.triggerSweep(entity, server).success, 'could not start sweep');
        tick(20);
        assertThat(entity.goalSelector.isMoveDisabled(), 'test did not start from a locked selector');
        loadScripts();
        tick(40);
        assertThat(!entity.goalSelector.isMoveDisabled(), 'new script state left stale selector lock');
        assertThat(global.reimuRoutine.getStatus(entity).phase === 'idle', 'new round retained old task');
    }
});

test('adventure retains MOVE ownership across daily tick and two script reloads', function () {
    setup(true);
    for (var round = 0; round < 3; round++) {
        if (round) loadScripts();
        tick(10);
        assertThat(entity.navigation.calls > 0, 'adventure never submitted its follow point navigation');
        tick(20);
        assertThat(global.reimuMode.getStatus(entity, server).isFlying, 'adventure lost flying mode');
    }
});

if (failures) throw new Error(failures + ' movement scenarios failed');
