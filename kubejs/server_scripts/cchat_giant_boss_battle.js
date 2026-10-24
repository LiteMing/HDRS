// priority: 105
// SPDX-License-Identifier: AGPL-3.0-or-later

(function (root) {
    if (!root.cchatCapabilities) return;

    var descriptor = {
        id: 'cchat_boss_battle',
        name: '首领生成与战斗',
        version: 1,
        execution: {
            contexts: ['fsm', 'scene', 'story'],
            actor: 'required',
            resources: ['body']
        },
        parameters: [
            { id: 'entity_type', name: '首领实体类型', type: 'string', default: 'youkaishomecoming:rumia' },
            { id: 'timeout_ticks', name: '超时时间(tick)', type: 'integer', default: 12000, min: 200, max: 72000 },
            { id: 'spawn_distance', name: '生成距离', type: 'number', default: 5.0, min: 1.0, max: 32.0 }
        ]
    };

    function getServer() {
        if (typeof Utils !== 'undefined' && Utils.server) return Utils.server;
        return null;
    }

    function findEntity(uuidStr) {
        var server = getServer();
        if (!server || !uuidStr) return null;
        try {
            var uuid = java.util.UUID.fromString(String(uuidStr));
            var levels = server.getAllLevels();
            for (var i = 0; i < levels.length; i++) {
                var entity = levels[i].getEntity(uuid);
                if (entity) return entity;
            }
        } catch (e) {}
        return null;
    }

    var executor = {
        start: function (context, params, state) {
            state.phase = 'spawning';
            state.start_tick = context.now ? context.now() : 0;
            var actor = context.actor;
            if (!actor && context.bindings && context.bindings.actor_uuid) {
                actor = findEntity(context.bindings.actor_uuid);
            }
            if (!actor) {
                return { complete: true, outcome: 'fallback', reason: 'ACTOR_UNAVAILABLE' };
            }

            var level = actor.level;
            var entityType = params.entity_type || 'youkaishomecoming:rumia';
            var rumia = null;
            try {
                rumia = level.createEntity(entityType);
            } catch (createErr) {
                return { complete: true, outcome: 'fallback', reason: 'BOSS_CREATION_FAILED:' + String(createErr) };
            }

            if (!rumia) {
                return { complete: true, outcome: 'fallback', reason: 'BOSS_SPAWN_FAILED' };
            }

            var rad = (actor.yaw || 0) * Math.PI / 180.0;
            var dist = Number(params.spawn_distance || 5.0);
            var sx = actor.x - Math.sin(rad) * dist;
            var sz = actor.z + Math.cos(rad) * dist;
            var sy = actor.y;

            rumia.setPos(sx, sy, sz);
            rumia.tags.add('cchat_giant_boss');
            rumia.tags.add('cchat_scene_battle');
            rumia.spawn();

            state.boss_uuid = String(rumia.uuid || (rumia.getUuid ? rumia.getUuid() : ''));
            state.level_dimension = String(level.dimension);

            // 设定仇恨目标
            var player = null;
            if (context.bindings && context.bindings.player_uuid) {
                player = findEntity(context.bindings.player_uuid);
            }
            if (!player && level.players && level.players.length > 0) {
                player = level.players[0];
            }
            if (player && rumia.setTarget) {
                try { rumia.setTarget(player); } catch (targetErr) {}
            }

            if (level.server) {
                level.server.tell(Component.gold('[剧情] 巨物调查的黑幕现身了！露米娅向你们发起了袭击！'));
            }

            state.phase = 'battling';
            return { complete: false };
        },

        tick: function (context, params, state) {
            if (state.phase !== 'battling' || !state.boss_uuid) {
                return { complete: true, outcome: 'fallback', reason: 'INVALID_BATTLE_STATE' };
            }

            var boss = findEntity(state.boss_uuid);
            var isDefeated = false;

            if (!boss) {
                isDefeated = true;
            } else if (!boss.isAlive() || boss.health <= 0) {
                isDefeated = true;
            } else if (boss.hasEffect && boss.hasEffect('youkaishomecoming:beaten')) {
                isDefeated = true;
            }

            if (isDefeated) {
                var server = getServer();
                if (server) {
                    server.tell(Component.green('[剧情] 露米娅被击败了！战斗结束。'));
                }
                return { complete: true, outcome: 'success', reason: 'BOSS_DEFEATED' };
            }

            var elapsed = context.now ? (context.now() - state.start_tick) : 0;
            if (params.timeout_ticks && elapsed >= params.timeout_ticks) {
                return { complete: true, outcome: 'fallback', reason: 'BOSS_TIMEOUT' };
            }

            return { complete: false };
        },

        cleanup: function (context, params, state, reason) {
            if (reason !== 'BOSS_DEFEATED' && state && state.boss_uuid) {
                var boss = findEntity(state.boss_uuid);
                if (boss && boss.isAlive()) {
                    try { boss.discard(); } catch (e) {}
                }
            }
        }
    };

    if (root.cchatCapabilities.get(descriptor.id)) {
        var existing = root.cchatCapabilities.get(descriptor.id);
        existing.executor = executor;
        existing.implemented = true;
    } else {
        root.cchatCapabilities.register(descriptor, executor);
    }
})(typeof global !== 'undefined' ? global : globalThis);
