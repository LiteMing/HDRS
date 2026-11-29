const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../server_scripts/training/creaturechat_reimu_training.js'), 'utf8');
const dimension = 'dynamicstage:stg_stage';
const list = items => ({
    size: () => items.length, get: index => items[index],
    isEmpty: () => items.length === 0, clear: () => { items.length = 0; }
});

function nativeStage(id, instance, origin, observer) {
    return {
        stageId: () => id, instanceId: () => instance, observer: () => !!observer,
        stageOrigin: () => origin,
        boundary: () => ({ bounds: start => ({ contains: x => x >= start && x < start + 32 }) })
    };
}

function setup() {
    const commands = [], tasks = [], players = [], entities = [], hooks = {}, global = {};
    let time = 0;
    const level = { dimension, getEntities: () => list(entities), getEntity: uuid => entities.find(e => e.getUuid() === uuid) };
    const server = {
        getPlayers: () => list(players), getTickCount: () => time,
        runCommandSilent: command => commands.push(command), scheduleInTicks: (delay, run) => tasks.push(run)
    };
    vm.runInNewContext(source, {
        global,
        Java: { loadClass: name => {
            if (name.endsWith('StageSessionManager')) {
                return {
                    get: player => {
                        if (player.lookupFails) throw Error('stage lookup failed');
                        return { orElse: fallback => player.nativeStage || fallback };
                    },
                    isEditing: player => !!player.editing
                };
            }
            return { fromString: id => id, literal: value => value };
        } },
        ServerEvents: { loaded: run => run({ server }), tick: run => { hooks.tick = run; }, commandRegistry: () => {} },
        PlayerEvents: { loggedIn: () => {}, loggedOut: run => { hooks.logout = run; } },
        EntityEvents: { drops: run => { hooks.drops = run; }, death: run => { hooks.death = run; } },
        Item: { of: id => ({ id, hoverName: { getString: () => id } }) }
    });

    function entity(id, type, x) {
        const tags = new Map();
        return {
            level, x, y: 70, z: 0, type, getUuid: () => id,
            getX: () => x, getY: () => 70, getZ: () => 0,
            isAlive: () => true, isDeadOrDying: () => false, getHealth: () => 20,
            getName: () => ({ getString: () => id }),
            distanceToSqr: other => (other.x - x) ** 2,
            distanceToEntitySqr: other => (other.x - x) ** 2,
            persistentData: {
                contains: key => tags.has(key), getString: key => tags.get(key) || '',
                getBoolean: key => !!tags.get(key), getInt: key => tags.get(key) || 0,
                putBoolean: (key, value) => tags.set(key, value),
                putInt: (key, value) => tags.set(key, value),
                putString: (key, value) => tags.set(key, value)
            }
        };
    }

    return {
        commands, tasks, hooks, global,
        player(id, stage, x) {
            const player = entity(id, 'minecraft:player', x);
            Object.assign(player, {
                nativeStage: stage, messages: [], items: [],
                sendSystemMessage: message => player.messages.push(message),
                give: stack => player.items.push(stack), getEffect: () => null
            });
            players.push(player);
            return player;
        },
        boss(id, x) {
            const boss = entity(id, 'youkaishomecoming:kochiya_sanae', x);
            boss.setTarget = player => { boss.target = player; };
            entities.push(boss);
            return boss;
        },
        tick(count) {
            for (let i = 0; i < (count || 1); i++) {
                time += 5;
                hooks.tick({ server });
            }
        },
        drops(entity) {
            const items = [{ getItem: () => ({ id: 'drop', isEmpty: () => false }) }];
            hooks.drops({ entity, getDrops: () => list(items) });
            return items.length;
        }
    };
}

test('a shared dimension or stale NBT cannot start early training', () => {
    const game = setup();
    const stages = [
        null, nativeStage('cirno', 'ice', 0), nativeStage('reimu_training_10', 'unknown', 0),
        nativeStage('reimu_training_1', 'observer', 0, true)
    ];
    stages.forEach((stage, i) => {
        const player = game.player('p' + i, stage, 16);
        player.persistentData.putString('dstage_current_stage', 'reimu_training_1');
        player.persistentData.putString('cchat_training_stage_target', 'reimu_training_1');
    });
    game.player('editor', nativeStage('reimu_training_1', 'training-a', 0), 16).editing = true;
    game.player('failed', nativeStage('reimu_training_1', 'training-b', 0), 16).lookupFails = true;
    game.tick(210);
    assert.deepEqual(game.commands, []);
    assert.deepEqual(game.tasks, []);
});

test('victory, deaths and drops stay in the matching training instance', () => {
    const game = setup();
    const a = game.player('a', nativeStage('reimu_training_1', 'first', 0), 30);
    const b = game.player('b', nativeStage('reimu_training_1', 'second', 40), 41);
    const bossA = game.boss('boss-a', 8), bossB = game.boss('boss-b', 40);
    const foreign = game.boss('other-stage', 38);
    game.tick(20);
    assert.equal(bossA.target, a);
    assert.equal(bossB.target, b);
    assert.equal(foreign.target, undefined);

    game.global.onBossDefeated(a, bossB);
    game.hooks.death({ entity: foreign });
    a.persistentData.putBoolean('cchat_live_boss_defeated', true);
    a.persistentData.putInt('cchat_live_graze', 100);
    game.tick();
    assert.equal(game.tasks.length, 0);
    assert.equal(game.drops(foreign), 1);
    assert.equal(game.drops(bossB), 0);
    assert.equal(a.items.length, 0);
    assert.equal(b.items.length, 1);

    for (let i = 0; i < 100; i++) game.global.onDanmakuGraze(b);
    game.hooks.death({ entity: bossB });
    game.tick();
    assert.equal(game.tasks.length, 1);
    assert.equal(b.persistentData.getBoolean('cchat_danmaku_s3_stage1'), true);
    assert.equal(b.persistentData.getBoolean('cchat_danmaku_s2_stage1'), true);
    assert.equal(a.messages.some(message => String(message).includes('·结算')), false);
    assert.equal(a.persistentData.getBoolean('cchat_danmaku_s2_stage1'), false);

    game.tick(178);
    assert.equal(a.persistentData.getBoolean('cchat_danmaku_s1_stage1'), true);
    assert.equal(a.persistentData.getBoolean('cchat_danmaku_s2_stage1'), false);
    assert.equal(a.persistentData.getBoolean('cchat_danmaku_s3_stage1'), false);
    assert.equal(game.tasks.length, 2);
    game.tasks[0]();
    assert.equal(game.commands[game.commands.length - 1], 'execute as b run dstage exit');
});

test('changing instances abandons the old run and guards delayed exit', () => {
    const game = setup();
    const player = game.player('p', nativeStage('reimu_training_1', 'old', 0), 16);
    const boss = game.boss('boss', 8);
    game.tick(20);
    game.global.onBossDefeated(player, boss);
    game.tick();
    assert.equal(game.tasks.length, 1);
    const messageCount = player.messages.length;

    player.nativeStage = nativeStage('cirno', 'next', 100);
    game.tasks[0]();
    game.tick();
    assert.equal(game.commands.some(command => command.endsWith('dstage exit')), false);
    assert.equal(player.messages.length, messageCount);
    assert.equal(game.drops(boss), 1);

    player.nativeStage = nativeStage('reimu_training_1', 'new', 200);
    game.tick();
    assert.equal(game.commands.filter(command => command.startsWith('bossbar add ')).length, 2);
});
