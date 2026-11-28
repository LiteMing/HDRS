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
            for (var level of server.getAllLevels()) {
                var entity = level.getEntity(uuid);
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
                return { status: 'fallback', reason: 'ACTOR_UNAVAILABLE' };
            }

            var level = actor.level;
            var entityType = params.entity_type || 'youkaishomecoming:rumia';
            // The entity type is authoring data; no story or actor name branches.
            var rumia = null;
            var playerUuid = context.bindings && context.bindings.observer_uuid;
            var player = findEntity(playerUuid);
            if (!player || typeof player.getGameProfile !== 'function' || String(player.level.dimension) !== String(level.dimension)) {
                return { status: 'fallback', reason: 'BATTLE_PLAYER_BINDING_REQUIRED' };
            }
            try {
                rumia = level.createEntity(entityType);
            } catch (createErr) {
                return { status: 'fallback', reason: 'BOSS_CREATION_FAILED:' + String(createErr) };
            }

            if (!rumia) {
                return { status: 'fallback', reason: 'BOSS_SPAWN_FAILED' };
            }

            var rad = (actor.yaw || 0) * Math.PI / 180.0;
            var dist = Number(params.spawn_distance || 5.0);
            var sx = actor.x - Math.sin(rad) * dist;
            var sz = actor.z + Math.cos(rad) * dist;
            var sy = actor.y;

            rumia.setPos(sx, sy, sz);
            rumia.tags.add('cchat_scene_battle');
            rumia.spawn();

            state.boss_uuid = String(rumia.uuid || (rumia.getUuid ? rumia.getUuid() : ''));
            state.boss_entity = rumia;
            state.level_dimension = String(level.dimension);

            // 设定仇恨目标
            if (player && rumia.setTarget) {
                try { rumia.setTarget(player); } catch (targetErr) {
                    return { status: 'fallback', reason: 'BOSS_TARGET_REJECTED:' + String(targetErr) };
                }
            }

            state.phase = 'battling';
            return { status: 'running' };
        },

        tick: function (context, params, state) {
            if (state.phase !== 'battling' || !state.boss_uuid) {
                return { status: 'fallback', reason: 'INVALID_BATTLE_STATE' };
            }

            var boss = findEntity(state.boss_uuid), observed = boss || state.boss_entity;
            var isDefeated = false;

            if (observed && observed.health <= 0) {
                isDefeated = true;
            } else if (boss && boss.hasEffect && boss.hasEffect('youkaishomecoming:beaten')) {
                isDefeated = true;
            }

            if (isDefeated) {
                state.defeated = true;
                return { status: 'success', reason: 'BOSS_DEFEATED' };
            }
            if (!boss || !boss.isAlive()) return { status: 'fallback', reason: 'BOSS_UNAVAILABLE' };

            var elapsed = context.now ? (context.now() - state.start_tick) : 0;
            if (params.timeout_ticks && elapsed >= params.timeout_ticks) {
                return { status: 'fallback', reason: 'BOSS_TIMEOUT' };
            }

            return { status: 'running' };
        },

        cleanup: function (context, params, state, reason) {
            if (state && !state.defeated && state.boss_uuid) {
                var boss = findEntity(state.boss_uuid) || state.boss_entity;
                if (boss && boss.isAlive()) {
                    boss.discard();
                    if (typeof boss.isRemoved === 'function' && !boss.isRemoved()) throw Error('BOSS_CLEANUP_UNCONFIRMED');
                }
            }
        }
    };

    if (root.cchatCapabilities.get(descriptor.id)) {
        root.cchatCapabilities.replaceExecutor(descriptor, executor);
    } else {
        root.cchatCapabilities.register(descriptor, executor);
    }
})(typeof global !== 'undefined' ? global : globalThis);
