// priority: 80
/**
 * creaturechat_reimu_shrine_barrier.js
 * 
 * 博丽神社破魔圣域结界 (Hakurei Shrine Sanctuary Barrier)
 * 
 * 功能机制：
 * 拦截对象：原版及其他模组沿用原有敌对判定；YH 仅拦截 youkaishomecoming:small_fairy，
 * 其他 youkaishomecoming 实体可自由生成和进入，也不受仇恨清除、驱逐、斥力及结界伤害影响。
 * 玩家通过 /summon 或刷怪蛋生成受限生物时，仅向操作玩家提示结界阻止了生成。
 * 1. 刷怪抑制 (Spawn Prevention)：
 *    在博丽神社范围（以赛钱箱/灵梦家为中心半径 36 格，或神社结构边界 + 8 格外延）内，
 *    彻底拦截并取消敌对怪物（僵尸、骷髅、苦力怕、蜘蛛、女巫、掠夺者等）的自然生成。
 * 
 * 2. 仿苦力怕避猫驱赶与结界排斥 (Cat-and-Creeper Style Avoidance & Repel)：
 *    对在神社外围森林生成后游荡靠近神社的敌对怪物：
 *    - 感应区：清除其针对灵梦或室内目标的仇恨，赋予其远离神社核心的逃跑寻路（以 1.25x 移速向外侧撤离）。
 *    - 核心圣域（近门/走廊/榻榻米）：结界施加强效向外弹开冲量与破魔微粒，杜绝怪物破门或闯入灵梦休息室。
 *
 * 3. 潮涌破魔扣血 (Conduit-like Damage)：
 *    每 2 秒 (40 tick) 对侵入神社结界内的敌对怪物造成 4 点破魔魔法伤害并附带附魔微粒效果。
 */

(function () {
    'use strict';

    var BARRIER_TAG = 'cchat_shrine_barrier';
    var DONATION_LOCATION_NAME = '博丽神社/赛钱箱';
    var HOME_LOCATION_NAME = '博丽神社/灵梦小憩';
    var REIMU_ENTITY_ID = 'youkaishomecoming:shrine_maiden';

    var SANCTUARY_SPAWN_RADIUS = 36.0;
    var SANCTUARY_FLEE_RADIUS = 32.0;
    var SANCTUARY_PUSH_RADIUS = 18.0;
    var SANCTUARY_DAMAGE_INTERVAL_TICKS = 40; // 每 2 秒 (40 tick) 结算一次
    var SANCTUARY_DAMAGE_AMOUNT = 4.0;         // 每次造成 4 点 (2颗心) 类似潮涌核心的破魔伤害

    // 内存中的结界核心注册表：key -> { dimension, x, y, z, bounds, lastSeenTick }
    var activeBarriers = {};
    var pendingPlayerSpawns = [];

    function log(msg) {
        console.info('[ShrineBarrier] ' + msg);
    }

    /**
     * 注册或刷新一个神社结界锚点
     */
    function registerBarrier(dimension, x, y, z, bounds, source) {
        var dimStr = String(dimension || 'minecraft:overworld');
        var s = String(source || 'dynamic');
        var key = dimStr + '|' + s + '|' + Math.floor(x / 16) + '|' + Math.floor(z / 16);
        activeBarriers[key] = {
            dimension: dimStr,
            x: Number(x),
            y: Number(y),
            z: Number(z),
            bounds: bounds || null,
            radius: SANCTUARY_SPAWN_RADIUS,
            source: s,
            lastSeenTime: Date.now()
        };
    }

    // 参数来自原整合包脚本；统一保留一份默认锚点，编辑后不被巡检旧副本覆盖。
    var DEFAULT_BARRIER = {
        dimension: 'minecraft:overworld',
        x: -6889,
        y: 95,
        z: 5533,
        bounds: {
            x: -6889, y: 95, z: 5533,
            hasBounds: true,
            minX: -6935, minY: 75, minZ: 5505,
            maxX: -6855, maxY: 120, maxZ: 5565
        },
        source: 'hakurei_shrine_default'
    };
    function registerDefaultBarrier() {
        var barrier = JSON.parse(JSON.stringify(DEFAULT_BARRIER));
        barrier.radius = SANCTUARY_SPAWN_RADIUS;
        barrier.lastSeenTime = Date.now();
        activeBarriers['minecraft:overworld|hakurei_shrine'] = barrier;
    }
    registerDefaultBarrier();

    /**
     * 类似潮涌核心的伤害结算，施加破魔/魔法伤害
     */
    function applyConduitBarrierDamage(entity, amount) {
        if (!entity || !entity.isAlive()) return;

        // 1. 优先使用 level.damageSources().magic()
        try {
            var lvl = entity.level;
            if (lvl && typeof lvl.damageSources === 'function') {
                var ds = lvl.damageSources().magic();
                if (ds && typeof entity.hurt === 'function') {
                    entity.hurt(ds, amount);
                    return;
                }
            }
        } catch (e1) {}

        // 2. 尝试 entity.damageSources().magic()
        try {
            if (typeof entity.damageSources === 'function') {
                var ds2 = entity.damageSources().magic();
                if (ds2 && typeof entity.hurt === 'function') {
                    entity.hurt(ds2, amount);
                    return;
                }
            }
        } catch (e2) {}

        // 3. 尝试 attack
        try {
            if (typeof entity.attack === 'function') {
                entity.attack(amount);
                return;
            }
        } catch (e3) {}

        // 4. 底层生命值扣除兜底
        try {
            var hp = entity.health !== undefined ? entity.health : (entity.getHealth ? entity.getHealth() : 0);
            if (hp > 0) {
                var newHp = Math.max(0, hp - amount);
                if (typeof entity.setHealth === 'function') entity.setHealth(newHp);
                else entity.health = newHp;
                entity.hurtMarked = true;
            }
        } catch (e4) {}
    }

    /**
     * 判断实体是否为敌对怪物（普通怪物、袭击者、未驯服且带攻击性的敌对生物）
     * YH 命名空间仅将 small_fairy 视为结界拦截对象，其余实体一律放行。
     * 严格排除：玩家、博丽灵梦、女仆、友好东方角色、已驯服宠物
     */
    function isHostileMonster(entity) {
        if (!entity || !entity.isAlive()) return false;
        if (entity.isPlayer && entity.isPlayer()) return false;

        var typeStr = '';
        try {
            typeStr = String(entity.type ? (entity.type.id || entity.type) : '');
        } catch (e) {}

        // YH 只拦小妖精；生成拦截与周期驱逐共用此判定。
        if (typeStr.indexOf('youkaishomecoming:') === 0) {
            return typeStr === 'youkaishomecoming:small_fairy';
        }

        // 排除灵梦、魔理沙及各类女仆NPC
        if (typeStr.indexOf('shrine_maiden') !== -1 ||
            typeStr.indexOf('kirisame_marisa') !== -1 ||
            typeStr.indexOf('touhou_little_maid') !== -1 ||
            typeStr.indexOf('maid') !== -1 ||
            typeStr.indexOf('youkaishomecoming:reimu') !== -1) {
            return false;
        }

        // 排除已驯服宠物
        try {
            if (entity.isTame && entity.isTame()) return false;
        } catch (eTame) {}

        // 1. 判断是否为敌对怪物分类
        var isMonster = false;
        try {
            if (entity.monster === true || (typeof entity.isMonster === 'function' && entity.isMonster())) {
                isMonster = true;
            }
        } catch (eM) {}

        if (!isMonster && entity.type) {
            try {
                var cat = String(entity.type.category ? (entity.type.category.name ? entity.type.category.name : entity.type.category) : '').toLowerCase();
                if (cat === 'monster') isMonster = true;
            } catch (eCat) {}
        }

        if (!isMonster) {
            try {
                var EnemyClass = Java.loadClass('net.minecraft.world.entity.monster.Enemy');
                if (EnemyClass && EnemyClass.isInstance(entity)) isMonster = true;
            } catch (eEnemy) {}
        }

        if (!isMonster) {
            try {
                var MonsterClass = Java.loadClass('net.minecraft.world.entity.monster.Monster');
                if (MonsterClass && MonsterClass.isInstance(entity)) isMonster = true;
            } catch (eMon) {}
        }

        // 2. Raiders (掠夺者、卫道士、女巫等袭击者)
        if (!isMonster) {
            try {
                var RaiderClass = Java.loadClass('net.minecraft.world.entity.raid.Raider');
                if (RaiderClass && RaiderClass.isInstance(entity)) isMonster = true;
            } catch (eRaid) {}
        }

        // 3. 特殊生物：中立生物若未激怒，不视为入侵怪物（如末影人、铁傀儡、猪灵）
        if (typeStr.indexOf('enderman') !== -1 || typeStr.indexOf('iron_golem') !== -1 || typeStr.indexOf('piglin') !== -1) {
            var isAngry = false;
            try {
                if (typeof entity.isAngry === 'function') isAngry = entity.isAngry();
                else if (entity.getTarget && entity.getTarget() != null) isAngry = true;
                else if (entity.target != null) isAngry = true;
            } catch (eAng) {}
            if (!isAngry) return false;
        }

        return isMonster;
    }

    /**
     * 判断坐标点是否处于指定的结界保护区内
     */
    function isInsideBarrier(barrier, x, y, z, customRadius) {
        if (!barrier) return false;
        
        // 优先使用结构精准包围盒（如果有）
        if (barrier.bounds && barrier.bounds.hasBounds) {
            var pad = 8.0;
            return x >= barrier.bounds.minX - pad && x <= barrier.bounds.maxX + pad &&
                z >= barrier.bounds.minZ - pad && z <= barrier.bounds.maxZ + pad &&
                y >= barrier.bounds.minY - 4.0 && y <= barrier.bounds.maxY + 12.0;
        }

        // 圆柱形距离判定
        var r = customRadius != null ? customRadius : barrier.radius;
        if (r == null) r = SANCTUARY_SPAWN_RADIUS;
        var dx = x - barrier.x;
        var dz = z - barrier.z;
        if (dx * dx + dz * dz <= r * r) {
            // 高度范围限制在中心点上下 24 格内
            if (Math.abs(y - barrier.y) <= 24.0) {
                return true;
            }
        }
        return false;
    }

    /**
     * 判断指定维度与坐标是否落在任何一个已注册的神社结界内
     */
    function isPositionProtected(dimension, x, y, z, customRadius) {
        var dimStr = String(dimension || '');
        for (var key in activeBarriers) {
            var b = activeBarriers[key];
            if (!b) continue;
            if (b.dimension === dimStr && isInsideBarrier(b, x, y, z, customRadius)) {
                return b;
            }
        }
        return null;
    }

    // 记录当 tick 的玩家生成意图；实际生成被结界取消时才提示，不预判或额外创建实体。
    function rememberPlayerSpawn(player, level, typeId, reason) {
        if (!player || !player.isPlayer() || !level) return;
        pendingPlayerSpawns = pendingPlayerSpawns.filter(function (intent) {
            return intent.tick === Number(intent.level.getTime());
        });
        pendingPlayerSpawns.push({
            player: player,
            level: level,
            tick: Number(level.getTime()),
            typeId: String(typeId),
            reason: reason
        });
        if (pendingPlayerSpawns.length > 64) pendingPlayerSpawns.shift();
    }

    ServerEvents.command(function (event) {
        var input = String(event.input || '');
        var match = /^\s*\/?(?:minecraft:)?summon\s+([a-z0-9_.-]+(?::[a-z0-9_./-]+)?)(?:\s|$)/.exec(input);
        if (!match) return;
        try {
            var source = event.parseResults.getContext().getSource();
            var typeId = match[1].indexOf(':') < 0 ? 'minecraft:' + match[1] : match[1];
            rememberPlayerSpawn(source.getEntity(), source.getLevel(), typeId, 'COMMAND');
        } catch (err) {
            console.warn('[ShrineBarrier] Summon intent check failed: ' + err);
        }
    });

    function rememberSpawnEgg(event) {
        try {
            var stack = event.item;
            if (!stack) return;
            var SpawnEggItem = Java.loadClass('net.minecraft.world.item.SpawnEggItem');
            var egg = stack.getItem();
            if (!(egg instanceof SpawnEggItem)) return;
            // getType 会读取 EntityTag.id，不能只按刷怪蛋物品名猜测生成类型。
            var eggType = egg.getType(stack.getNbt());
            var registry = Java.loadClass('net.minecraft.core.registries.BuiltInRegistries').ENTITY_TYPE;
            rememberPlayerSpawn(event.player, event.level || event.player.level, registry.getKey(eggType), 'SPAWN_EGG');
        } catch (err) {
            console.warn('[ShrineBarrier] Spawn egg intent check failed: ' + err);
        }
    }
    BlockEvents.rightClicked(rememberSpawnEgg);
    ItemEvents.rightClicked(rememberSpawnEgg);
    ItemEvents.entityInteracted(rememberSpawnEgg);

    function notifyBlockedPlayerSpawn(entity, level) {
        if (!pendingPlayerSpawns.length) return;
        var typeId = String(entity.type ? (entity.type.id || entity.type) : '');
        var tick = Number(level.getTime());
        var reason = entity.getSpawnType ? entity.getSpawnType() : null;
        if (reason != null && String(reason) !== 'COMMAND' && String(reason) !== 'SPAWN_EGG') return;
        // 交互和生成在服务端同步执行；优先匹配最近的同维度、同 tick、同实体类型操作。
        for (var i = pendingPlayerSpawns.length - 1; i >= 0; i--) {
            var intent = pendingPlayerSpawns[i];
            if (intent.tick !== tick || String(intent.level.dimension) !== String(level.dimension) || intent.typeId !== typeId) continue;
            if (reason != null && intent.reason !== String(reason)) continue;
            pendingPlayerSpawns.splice(i, 1);
            intent.player.tell('§c博丽神社结界阻止了该生物的生成。');
            return;
        }
    }

    /**
     * 1. 刷怪生成拦截 (EntityEvents.spawned)
     * 在博丽神社圣域范围内，从源头上阻止敌对怪物的生成
     */
    EntityEvents.spawned(function (event) {
        var barrier = null;
        try {
            var entity = event.entity;
            if (!entity) return;
            var level = event.level || entity.level;
            if (!level) return;

            // 仅对敌对怪物进行拦截
            if (!isHostileMonster(entity)) return;

            var dim = String(level.dimension ? (level.dimension.location ? level.dimension.location() : level.dimension) : '');
            barrier = isPositionProtected(dim, entity.x, entity.y, entity.z, SANCTUARY_SPAWN_RADIUS);
        } catch (err) {
            console.warn('[ShrineBarrier] Spawn check failed: ' + err);
            return;
        }
        // KubeJS cancel() throws EventExit. Let the event bus receive it.
        if (barrier) {
            try {
                notifyBlockedPlayerSpawn(event.entity, event.level || event.entity.level);
            } catch (errNotify) {
                console.warn('[ShrineBarrier] Blocked spawn notification failed: ' + errNotify);
            }
            event.cancel();
        }
    });

    /**
     * 2. 周期巡检与驱逐逻辑 (ServerEvents.tick)
     * 每 10 tick (0.5秒) 运行一次：
     * A. 扫描并同步当前世界中的灵梦位置与神社塞钱箱，动态维持结界核心。
     * B. 对从结界外走入感应区的怪物执行仿猫避苦力怕逃跑 AI 与核心圣域物理排斥及破魔扣血。
     */
    ServerEvents.tick(function (event) {
        if (event.server.tickCount % 10 !== 0) return;
        pendingPlayerSpawns = pendingPlayerSpawns.filter(function (intent) {
            return intent.tick === Number(intent.level.getTime());
        });

        var server = event.server;
        var LivingEntityClass = null;
        var AABBClass = null;
        var Vec3Class = null;
        try {
            LivingEntityClass = Java.loadClass('net.minecraft.world.entity.LivingEntity');
            AABBClass = Java.loadClass('net.minecraft.world.phys.AABB');
            Vec3Class = Java.loadClass('net.minecraft.world.phys.Vec3');
        } catch (eLoad) {
            console.error('[ShrineBarrier] Failed loading Minecraft classes: ' + eLoad);
            return;
        }

        try {
            // Rebuild NPC-derived anchors from this scan; movement must not leave a permanent trail.
            Object.keys(activeBarriers).forEach(function (key) {
                if (['reimu_home_structure', 'donation_box', 'reimu_shrine_mode'].indexOf(activeBarriers[key].source) >= 0) delete activeBarriers[key];
            });
            // 确保博丽神社默认锚点始终存在
            if (!activeBarriers['minecraft:overworld|hakurei_shrine']) {
                registerDefaultBarrier();
            }

            var levels = server.getAllLevels();
            var it = levels.iterator();
            while (it.hasNext()) {
                var level = it.next();
                var dim = String(level.dimension ? (level.dimension.location ? level.dimension.location() : level.dimension) : '');

                // A. 动态同步灵梦 Shrine 锚点
                var allEntities = null;
                try {
                    allEntities = level.getEntities();
                } catch (eEnts) {}

                if (allEntities) {
                    var eSize = (typeof allEntities.size === 'function') ? allEntities.size() : allEntities.length;
                    for (var ei = 0; ei < eSize; ei++) {
                        var npc = (typeof allEntities.get === 'function') ? allEntities.get(ei) : allEntities[ei];
                        if (!npc || !npc.isAlive()) continue;
                        var typeStr = String(npc.type ? (npc.type.id || npc.type) : '');
                        if (typeStr.indexOf('shrine_maiden') === -1) continue;

                        // 检查灵梦是否拥有神社主结构绑定
                        var home = null;
                        try {
                            var homeStr = npc.persistentData ? npc.persistentData.getString('cchat_home_structure') : '';
                            if (homeStr) home = JSON.parse(homeStr);
                        } catch (eH) {}

                        if (home && home.hasBounds) {
                            registerBarrier(dim, home.x, home.y, home.z, home, 'reimu_home_structure');
                        } else {
                            var donationLoc = null;
                            try {
                                if (typeof CreatureChatEvents !== 'undefined' && CreatureChatEvents.getLocation) {
                                    var loc = CreatureChatEvents.getLocation(String(npc.uuid), DONATION_LOCATION_NAME);
                                    if (loc && loc.length >= 3) donationLoc = { x: loc[0], y: loc[1], z: loc[2] };
                                }
                            } catch (eD) {}

                            if (donationLoc) {
                                registerBarrier(dim, donationLoc.x, donationLoc.y, donationLoc.z, null, 'donation_box');
                            } else {
                                var isShrine = true;
                                if (typeof global !== 'undefined' && global.reimuMode && typeof global.reimuMode.isShrineMode === 'function') {
                                    isShrine = global.reimuMode.isShrineMode(npc);
                                }
                                if (isShrine) {
                                    registerBarrier(dim, npc.x, npc.y, npc.z, null, 'reimu_shrine_mode');
                                }
                            }
                        }
                    }
                }

                // B. 针对该维度所有激活的结界，扫描周围侵入的怪物并实施驱逐
                for (var bKey in activeBarriers) {
                    var barrier = activeBarriers[bKey];
                    if (!barrier || barrier.dimension !== dim) continue;

                    var box = null;
                    if (barrier.bounds && barrier.bounds.hasBounds) {
                        var pad = 16.0;
                        box = new AABBClass(
                            barrier.bounds.minX - pad, barrier.bounds.minY - 6.0, barrier.bounds.minZ - pad,
                            barrier.bounds.maxX + pad, barrier.bounds.maxY + 14.0, barrier.bounds.maxZ + pad
                        );
                    } else {
                        var r = SANCTUARY_FLEE_RADIUS;
                        box = new AABBClass(
                            barrier.x - r, barrier.y - 12.0, barrier.z - r,
                            barrier.x + r, barrier.y + 16.0, barrier.z + r
                        );
                    }

                    var candidates = null;
                    try {
                        candidates = level.getEntitiesOfClass(LivingEntityClass, box);
                    } catch (eGet1) {
                        try {
                            candidates = level.getEntities(null, box);
                        } catch (eGet2) {}
                    }
                    if (!candidates) continue;

                    var cLen = (typeof candidates.size === 'function') ? candidates.size() : candidates.length;
                    for (var ci = 0; ci < cLen; ci++) {
                        var entity = (typeof candidates.get === 'function') ? candidates.get(ci) : candidates[ci];
                        if (!entity || !entity.isAlive() || !isHostileMonster(entity)) continue;
                        // The query box is only a broad-phase scan, not the protected area.
                        if (!isInsideBarrier(barrier, entity.x, entity.y, entity.z, SANCTUARY_FLEE_RADIUS)) continue;

                        var dx = entity.x - barrier.x;
                        var dz = entity.z - barrier.z;
                        var dist = Math.hypot(dx, dz);
                        if (dist <= 0.001) {
                            dx = 1.0;
                            dz = 0.0;
                            dist = 1.0;
                        }

                        // 朝外方向归一化向量
                        var nx = dx / dist;
                        var nz = dz / dist;

                        // 1. 仇恨清除：若怪物正把灵梦或室内目标视为目标，清除其仇恨
                        try {
                            var tgt = entity.getTarget ? entity.getTarget() : entity.target;
                            if (tgt) {
                                var tType = String(tgt.type ? (tgt.type.id || tgt.type) : '');
                                if (tgt.isPlayer && tgt.isPlayer()) {
                                    // 若目标玩家也在结界内，强行剥离仇恨
                                    if (isInsideBarrier(barrier, tgt.x, tgt.y, tgt.z, SANCTUARY_SPAWN_RADIUS)) {
                                        if (entity.setTarget) entity.setTarget(null);
                                    }
                                } else if (tType.indexOf('shrine_maiden') !== -1 || isInsideBarrier(barrier, tgt.x, tgt.y, tgt.z, SANCTUARY_SPAWN_RADIUS)) {
                                    if (entity.setTarget) entity.setTarget(null);
                                }
                            }
                        } catch (eTgt) {}

                        // 2. 仿苦力怕避猫机制：寻路朝结界外逃离 (Flee)
                        try {
                            var nav = entity.navigation || (entity.getNavigation ? entity.getNavigation() : null);
                            if (nav && typeof nav.moveTo === 'function') {
                                var fleeDist = 16.0;
                                var targetX = entity.x + nx * fleeDist;
                                var targetZ = entity.z + nz * fleeDist;
                                nav.moveTo(targetX, entity.y, targetZ, 1.25);
                            }
                        } catch (eNav) {}

                        // 3. 核心圣域斥力反弹 (Pushback) - 处于核心圣域或内部时强效向外弹开
                        var inCore = (dist < SANCTUARY_PUSH_RADIUS) || isInsideBarrier(barrier, entity.x, entity.y, entity.z, SANCTUARY_PUSH_RADIUS);
                        if (inCore) {
                            try {
                                var pushPower = Math.min(0.75, 0.40 + Math.max(0, (SANCTUARY_PUSH_RADIUS - dist)) * 0.02);
                                if (Vec3Class) {
                                    entity.setDeltaMovement(new Vec3Class(nx * pushPower, 0.15, nz * pushPower));
                                } else if (typeof entity.setDeltaMovement === 'function') {
                                    entity.setDeltaMovement(nx * pushPower, 0.15, nz * pushPower);
                                }
                                entity.hurtMarked = true;
                                entity.hasImpulse = true;

                                // 施放破魔排斥粒子
                                try {
                                    server.runCommandSilent(
                                        'particle wax_off ' +
                                        entity.x.toFixed(2) + ' ' + (entity.y + 0.8).toFixed(2) + ' ' + entity.z.toFixed(2) +
                                        ' 0.25 0.3 0.25 0.02 5'
                                    );
                                } catch (ePart) {}
                            } catch (ePush) {}
                        }

                        // 4. 类似潮涌核心对溺尸的缓慢破魔扣血 (Conduit-like gradual purification damage)
                        // 每 40 tick (2 秒) 对侵入结界范围内的敌对生物造成 4 点魔法破魔伤害
                        if (event.server.tickCount % SANCTUARY_DAMAGE_INTERVAL_TICKS === 0) {
                            applyConduitBarrierDamage(entity, SANCTUARY_DAMAGE_AMOUNT);
                            try {
                                server.runCommandSilent(
                                    'particle enchant ' +
                                    entity.x.toFixed(2) + ' ' + (entity.y + 1.0).toFixed(2) + ' ' + entity.z.toFixed(2) +
                                    ' 0.3 0.4 0.3 0.08 6'
                                );
                            } catch (eDmgPart) {}
                        }
                    }
                }
            }
        } catch (eMain) {
            console.error('[ShrineBarrier] Error in tick loop: ' + eMain);
        }
    });

    // 导出结界接口供其它脚本与调试调用
    if (typeof global !== 'undefined') {
        global.shrineBarrier = {
            isProtected: function (dim, x, y, z, customRadius) {
                return !!isPositionProtected(dim, x, y, z, customRadius);
            },
            register: registerBarrier,
            getBarriers: function () {
                return activeBarriers;
            },
            isHostile: isHostileMonster
        };
    }

    log('博丽神社圣域结界系统已加载（已激活：刷怪拦截 + 仿避猫驱逐与圣域斥力 + 潮涌破魔扣血）。');
})();
