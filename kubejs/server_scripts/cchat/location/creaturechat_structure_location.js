// Keep Java classes local: KubeJS 6 has no globalThis, and its Java-backed
// global unwraps cached NativeJavaClass values into non-callable Class objects.
var CreatureChatEvents = (function() {
    try {
        return Java.loadClass('com.owlmaddie.events.KubeJSEventHelper');
    } catch (e) {
        return null;
    }
})();

// SPDX-FileCopyrightText: 2026 LiteMing
// SPDX-License-Identifier: AGPL-3.0-or-later
// KubeJS 6.1 / Forge 1.20.1 example.
// Put this file in kubejs/server_scripts/ to enable it.

// Structure discovery, home binding and a nightly go-home schedule for
// CreatureChat NPCs.  No LLM call is involved: places go through the public
// CreatureChatEvents location facade, movement through gotoPosition (no
// billing plan), and the panel buttons return their bubble text directly.
//
// Two separate concepts:
//   * DISCOVERY is generic.  Any AI NPC standing inside any structure listed
//     in STRUCTURES records that place.  No entity type is involved.
//   * HOME OWNERSHIP is not generic.  A fairy that wanders through the shrine
//     must not claim it, so a home is only bound when the NPC's entity type is
//     mapped to that structure in HOME_STRUCTURE_BY_TYPE -- on first entry --
//     or when a player sets it explicitly from the chat panel.
(function (globalThis) {
    // The displayName is intentionally the final player-facing text.  Add a
    // new entry here only after checking the structure id in the installed mod.
    var STRUCTURES = [
        { id: 'gensokyolegacy:cirno_nest', displayName: '琪露诺巢穴' },
        { id: 'gensokyolegacy:hakurei_shrine', displayName: '博丽神社' },
        { id: 'gensokyolegacy:youkai_nest', displayName: '妖怪巢穴' }
    ];

    // entity type -> the structure that entity may call home.  An unlisted
    // entity type never auto-binds; a player can still set its home by hand.
    var HOME_STRUCTURE_BY_TYPE = {
        'youkaishomecoming:cirno': 'gensokyolegacy:cirno_nest',
        'youkaishomecoming:rumia': 'gensokyolegacy:youkai_nest',
        'youkaishomecoming:shrine_maiden': 'gensokyolegacy:hakurei_shrine'
    };

    var SCAN_INTERVAL_TICKS = 100;
    var SCHEDULE_INTERVAL_TICKS = 100;
    // Cap the expensive structure lookups, not the cheap living prefilter: a
    // populated world holds far more than 256 entities, and capping the outer
    // loop used to let unrelated items exhaust the budget before any NPC was
    // reached.
    var MAX_NPCS_PER_SCAN = 64;

    // Vanilla day time, 0..23999.  Beds work from 12542; 13000 keeps the NPC
    // outdoors through dusk, and 23000 releases it just before sunrise.
    var NIGHT_START = 13000;
    var DAWN = 23000;

    // The home range is the structure's own bounding box plus this margin, so
    // a large shrine and a small nest are not judged by one fixed radius.
    // HOME_RADIUS is only the fallback for a home stored without bounds.
    var HOME_MARGIN = 8.0;
    var HOME_RADIUS = 24.0;

    var NAV_SPEED = 1.0;
    var NAV_ARRIVAL_RADIUS = 3.0;
    // Release the mob after a minute so a failed attempt retries instead of
    // pinning it; the poll below re-issues while it is still night.
    var NAV_TIMEOUT_TICKS = 1200;
    // Do not re-issue faster than this after an attempt ends (unreachable home).
    var NAV_RETRY_TICKS = 100;

    // Columns probed for the floor height, centre first then spreading out, for
    // when the exact centre of the footprint is a wall, a pillar or an altar.
    var FLOOR_PROBE_OFFSETS = [
        [0, 0],
        [3, 0], [-3, 0], [0, 3], [0, -3],
        [3, 3], [3, -3], [-3, 3], [-3, -3],
        [6, 0], [-6, 0], [0, 6], [0, -6]
    ];
    // How far above a candidate floor to look for a ceiling.  Anything higher
    // than this is not really "indoors".
    var CEILING_PROBE_HEIGHT = 16;

    var HOME_TAG = 'cchat_structure_home';
    var DISABLED_LOCATIONS_TAG = 'cchat_disabled_auto_locations';
    var DISABLED_HOME_TAG = 'cchat_disabled_auto_home';
    var SUB_SEPARATOR = '/';
    // Sub-location name for a hand-placed home point.  Setting a home by hand
    // creates a REAL place under this name rather than a hidden coordinate, so
    // the panel can show, rename and delete it like any other place.
    var HOME_SUB_LABEL = '归家点';
    var DINING_LOCATION_NAME = '博丽神社/餐桌';
    var LEGACY_DINING_LOCATION_NAME = '饭桌';
    var BEDROOM_LOCATION_NAME = '博丽神社/卧室';
    var DONATION_LOCATION_NAME = '博丽神社/赛钱箱';
    var KITCHEN_LOCATION_NAME = '博丽神社/厨房';
    var SHRINE_STRUCTURE_ID = 'gensokyolegacy:hakurei_shrine';
    var REIMU_ENTITY_ID = 'youkaishomecoming:shrine_maiden';
    // Dining discovery is deliberately local.  The shrine's full structure
    // box is large, while the table and chairs are clustered near the floor.
    var DINING_SCAN_RADIUS_NEAR = 16;
    var DINING_SCAN_RADIUS_WIDE = 32;
    var DINING_SCAN_VERTICAL = 10;

    var ResourceLocation = Java.loadClass('net.minecraft.resources.ResourceLocation');
    var Registries = Java.loadClass('net.minecraft.core.registries.Registries');
    var BlockPos = Java.loadClass('net.minecraft.core.BlockPos');
    var CompoundTag = Java.loadClass('net.minecraft.nbt.CompoundTag');

    var lastServerTick = -1;
    var currentServer = null;
    // npcId -> { entryId, displayName, dimension, anchor } for the structure the
    // NPC is standing in right now; drives the panel buttons' enabled state.
    var insideByNpc = {};
    // npcId -> { day, nextRetryTick }
    var nightState = {};
    // warn key -> true, so a persistent fault warns once instead of every scan.
    var warnedOnce = {};
    // dimension|structureId|box-corner -> floor Y, so the block scan below runs
    // once per structure instance rather than on every discovery tick.
    var floorCache = {};
    // bounded scan key -> { x, y, z, blockId, kind }
    var diningCache = {};
    var bedroomCache = {};
    var donationCache = {};
    var kitchenCache = {};
    // npc UUID -> structure-instance key already written to the public place facade
    var diningRecordedByNpc = {};
    var bedroomRecordedByNpc = {};
    var donationRecordedByNpc = {};
    var kitchenRecordedByNpc = {};
    // npc UUID -> the current shrine instance whose nearby blocks were scanned
    var diningStructureScanByNpc = {};
    // npc UUID -> true after the one-time wider initial scan
    var diningInitialScanByNpc = {};
    // npc UUID -> day/window key for the three meal-time refreshes
    var diningMealScanByNpc = {};

    function log(message) {
        console.info('[cchat-structure-location] ' + message);
    }

    function warning(message) {
        console.warn('[cchat-structure-location] ' + message);
    }

    function warnOnce(key, message) {
        if (warnedOnce[key]) return;
        warnedOnce[key] = true;
        warning(message);
    }

    function validConfig(entry) {
        return entry && String(entry.id || '').trim() !== ''
            && String(entry.displayName || '').trim() !== '';
    }

    function structureResourceId(entry) {
        return ResourceLocation.tryParse(String(entry.id));
    }

    function readBound(box, name) {
        if (box === null || box === undefined) return null;
        try {
            var member = box[name];
            if (typeof member === 'function') return Number(member.call(box));
            if (member !== null && member !== undefined) return Number(member);
        } catch (ignored) {
        }
        return null;
    }

    function integerAnchor(start) {
        if (start === null || start === undefined) return null;
        var valid = true;
        try {
            if (typeof start.isValid === 'function') valid = start.isValid();
            else if (start.isValid !== undefined) valid = !!start.isValid;
        } catch (ignored) {
            valid = false;
        }
        if (!valid) return null;

        var box = null;
        try {
            box = typeof start.getBoundingBox === 'function'
                ? start.getBoundingBox() : start.boundingBox;
        } catch (ignoredBox) {
            return null;
        }
        var minX = readBound(box, 'minX');
        var minY = readBound(box, 'minY');
        var minZ = readBound(box, 'minZ');
        var maxX = readBound(box, 'maxX');
        var maxY = readBound(box, 'maxY');
        var maxZ = readBound(box, 'maxZ');
        // isFinite(null) is true because Number(null) is 0, so an unreadable
        // bound would otherwise register a bogus 0,0,0 anchor.
        var bounds = [minX, minY, minZ, maxX, maxY, maxZ];
        for (var b = 0; b < bounds.length; b++) {
            if (bounds[b] === null || !isFinite(bounds[b])) {
                // A valid StructureStart with unreadable bounds means the
                // accessor shape changed; without this the NPC would silently
                // never register.
                warnOnce('anchor', 'cannot read the bounding box of a valid structure start');
                return null;
            }
        }
        // Centre of the footprint, at the base of the structure.  minX/minY/minZ
        // is the corner, which is where the NPC used to be sent.  Y stays at the
        // base because the vertical centre of a tall structure is mid-air.
        return {
            x: Math.floor((minX + maxX) / 2),
            y: Math.floor(minY),
            z: Math.floor((minZ + maxZ) / 2),
            hasBounds: true,
            minX: Math.floor(minX), minY: Math.floor(minY), minZ: Math.floor(minZ),
            maxX: Math.floor(maxX), maxY: Math.floor(maxY), maxZ: Math.floor(maxZ)
        };
    }

    // Whether a stored position falls inside this structure instance.  Used to
    // tell "the same structure, recorded under an older anchor convention" from
    // "a genuinely different second instance of the same structure type".
    function anchorContains(anchor, x, y, z) {
        return anchor.hasBounds === true
            && x >= anchor.minX && x <= anchor.maxX
            && y >= anchor.minY && y <= anchor.maxY
            && z >= anchor.minZ && z <= anchor.maxZ;
    }

    function passableAt(level, x, y, z) {
        var state = level.getBlock(x, y, z).getBlockState();
        return state.isAir() || !state.blocksMotion();
    }

    function standableAt(level, x, y, z) {
        return !passableAt(level, x, y - 1, z)
            && passableAt(level, x, y, z)
            && passableAt(level, x, y + 1, z);
    }

    // A standable spot with open sky above is a roof or a hillside, not a floor
    // inside the building.  The bounding-box centre of a shrine lands on the
    // roof, which is standable in every other respect, so this is what tells
    // the interior floor apart from the top of the roof.
    function hasCeiling(level, x, y, z, maxY) {
        var top = Math.min(maxY, y + CEILING_PROBE_HEIGHT);
        for (var probe = y + 2; probe <= top; probe++) {
            if (!passableAt(level, x, probe, z)) return true;
        }
        return false;
    }

    // Vertical search outward from the box centre in one column.
    function floorInColumn(level, x, z, centreY, minY, maxY, requireCeiling) {
        var span = Math.max(centreY - minY, maxY - centreY);
        for (var d = 0; d <= span; d++) {
            var up = centreY + d;
            if (up > minY && up < maxY && standableAt(level, x, up, z)
                    && (!requireCeiling || hasCeiling(level, x, up, z, maxY))) return up;
            var down = centreY - d;
            if (d > 0 && down > minY && down < maxY && standableAt(level, x, down, z)
                    && (!requireCeiling || hasCeiling(level, x, down, z, maxY))) return down;
        }
        return null;
    }

    // The bounding-box bottom is NOT the floor.  Terrain adaptation extends the
    // box down into the hill, so a shrine standing at y94 reports minY 80, and
    // scanning that column upward from the bottom stops at the first cave under
    // the hill -- which is why the NPC ended up facing underground.
    //
    // Spread outward from the computed centre instead: vertically first, then a
    // few columns around it for when the exact centre is a wall or an altar.
    // Only the height is taken from the probe; the anchor stays the footprint
    // centre.  Roofed spots are preferred, because the box centre of a tall
    // structure sits at roof level.
    function findFloorY(level, anchor) {
        var centreY = Math.floor((anchor.minY + anchor.maxY) / 2);
        try {
            // Indoors first; the second pass accepts open spots so roofless
            // structures such as a nest still resolve.
            for (var pass = 0; pass < 2; pass++) {
                for (var i = 0; i < FLOOR_PROBE_OFFSETS.length; i++) {
                    var x = anchor.x + FLOOR_PROBE_OFFSETS[i][0];
                    var z = anchor.z + FLOOR_PROBE_OFFSETS[i][1];
                    // Never force a chunk load: discovery is loaded-only by design.
                    if (typeof level.hasChunk === 'function'
                            && !level.hasChunk(x >> 4, z >> 4)) continue;
                    var y = floorInColumn(level, x, z, centreY,
                        anchor.minY, anchor.maxY, pass === 0);
                    if (y !== null) return y;
                }
            }
        } catch (error) {
            return null;
        }
        return null;
    }

    function withFloorY(level, entry, dimension, anchor) {
        var key = dimension + '|' + entry.id + '|'
            + anchor.minX + ',' + anchor.minY + ',' + anchor.minZ;
        var cached = floorCache[key];
        if (cached === undefined) {
            cached = findFloorY(level, anchor);
            if (cached === null) {
                warnOnce('floor-' + entry.id,
                    'cannot resolve a standable floor near the centre of ' + entry.id
                        + '; retrying while an NPC stays inside');
                return null;
            }
            floorCache[key] = cached;
        }
        anchor.y = cached;
        return anchor;
    }

    function getStructure(level, entry) {
        try {
            var registryAccess = level.registryAccess();
            var registry = registryAccess.registryOrThrow(Registries.STRUCTURE);
            var structure = registry.get(structureResourceId(entry));
            // registry.get returns null for an unknown id instead of throwing,
            // which would otherwise make a typo in STRUCTURES silently do nothing.
            if (structure === null) {
                warnOnce('missing-' + entry.id,
                    'structure ' + entry.id + ' is not registered in this world');
            }
            return structure;
        } catch (error) {
            warnOnce('resolve-' + entry.id, 'cannot resolve structure ' + entry.id + ': ' + error);
            return null;
        }
    }

    // getStructureAt has a single (BlockPos, Structure) signature, so Rhino has
    // nothing to disambiguate.  isInStructure and getStructureWithPieceAt are
    // both overloaded on the second parameter and raise an ambiguity error when
    // called from JavaScript.  getStructureAt returns the StructureStart whose
    // overall bounding box contains pos -- exactly "this NPC is inside the
    // structure" -- and carries the bounds, so one call replaces both.
    function findStructureAnchor(entity, entry) {
        var level = entity.level;
        var pos = null;
        try {
            pos = new BlockPos(Math.floor(entity.x), Math.floor(entity.y), Math.floor(entity.z));
        } catch (error) {
            return null;
        }

        var structure = getStructure(level, entry);
        if (structure === null) return null;
        try {
            var manager = typeof level.structureManager === 'function'
                ? level.structureManager()
                : (typeof level.getStructureManager === 'function'
                    ? level.getStructureManager() : null);
            if (manager === null) return null;
            var anchor = integerAnchor(manager.getStructureAt(pos, structure));
            if (anchor === null) return null;
            return withFloorY(level, entry, dimensionId(level), anchor);
        } catch (error) {
            warnOnce('lookup-' + entry.id,
                'structure lookup failed for ' + entry.id + ': ' + error);
            return null;
        }
    }

    function dimensionId(level) {
        try {
            if (typeof level.getDimension === 'function') return String(level.getDimension());
            return String(level.dimension);
        } catch (ignored) {
            return '';
        }
    }

    function diningBlockKind(blockId, block, level, x, y, z) {
        if (typeof global !== 'undefined' && global.cchatLocation) {
            if (global.cchatLocation.matchCategory(blockId, 'CHAIR')) return 'chair';
        }
        var id = String(blockId || '').toLowerCase();
        if (id.indexOf('canvas_rug') >= 0) return 'canvas_rug';
        if (id.indexOf('_mat') >= 0) return '';
        if (typeof global !== 'undefined' && global.cchatLocation
                && global.cchatLocation.matchCategory(blockId, 'TATAMI')) return 'tatami';
        // 优先级 1：chair 正式椅子/长凳/沙发/矮凳/坐垫
        if (id.indexOf('chair') >= 0 || id.indexOf('seat') >= 0 || id.indexOf('bench') >= 0
            || id.indexOf('stool') >= 0 || id.indexOf('cushion') >= 0 || id.indexOf('sofa') >= 0) {
            return 'chair';
        }
        // 优先级 3：完整榻榻米、蒲团；薄榻榻米席不作为完整方块入座
        if (id.indexOf('tatami') >= 0 || id.indexOf('futon') >= 0) {
            return 'tatami';
        }
        // 优先级 4：楼梯座椅（仅非倒置且上方通畅）
        if (id.indexOf('stairs') >= 0) {
            if (block && level && x !== undefined && y !== undefined && z !== undefined) {
                try {
                    if (block.properties && String(block.properties.half) === 'top') return '';
                    var above = level.getBlock(new BlockPos(x, y + 1, z));
                    var aboveId = String(above && above.id || '');
                    if (aboveId !== 'minecraft:air' && aboveId.indexOf('air') < 0) {
                        if (above.collisionShape && !above.collisionShape.isEmpty()) return '';
                    }
                    return 'stairs';
                } catch (e) {
                    return '';
                }
            }
            return 'stairs';
        }
        // 餐桌只作最后的目的地兜底，不是可入座家具
        if (id.indexOf('table') >= 0) {
            if (id.indexOf('crafting') < 0 && id.indexOf('enchanting') < 0 && id.indexOf('smithing') < 0
                && id.indexOf('cartography') < 0 && id.indexOf('fletching') < 0 && id.indexOf('loot_table') < 0) {
                return 'table';
            }
        }
        return '';
    }

    function diningPriority(kind) {
        if (kind === 'chair') return 1;
        if (kind === 'canvas_rug') return 2;
        if (kind === 'tatami') return 3;
        if (kind === 'stairs') return 4;
        if (kind === 'table') return 5;
        return 99;
    }

    function compareDiningCandidates(a, b, origin) {
        var priority = diningPriority(a.kind) - diningPriority(b.kind);
        if (priority !== 0) return priority;
        var adx = a.x - origin.x, ady = a.y - origin.y, adz = a.z - origin.z;
        var bdx = b.x - origin.x, bdy = b.y - origin.y, bdz = b.z - origin.z;
        return (adx * adx + ady * ady + adz * adz) - (bdx * bdx + bdy * bdy + bdz * bdz);
    }

    function isDiningFurnitureAt(level, x, y, z) {
        try {
            var block = level.getBlock(new BlockPos(x, y, z));
            return diningBlockKind(String(block && block.id || ''), block, level, x, y, z) !== '';
        } catch (ignored) {
            return false;
        }
    }

    function isBedroomFurnitureAt(level, x, y, z) {
        try {
            var block = level.getBlock(new BlockPos(x, y, z));
            return bedroomBlockKind(String(block && block.id || '')) !== '';
        } catch (ignored) {
            return false;
        }
    }

    function isKitchenTripletAt(level, x, y, z) {
        try {
            for (var dx = -5; dx <= 5; dx++) {
                for (var dy = -3; dy <= 3; dy++) {
                    for (var dz = -5; dz <= 5; dz++) {
                        var block = level.getBlock(new BlockPos(x + dx, y + dy, z + dz));
                        var id = String(block && block.id || '');
                        if (kitchenBlockKind(id) === 'pot' || kitchenBlockKind(id) === 'stove') {
                            return true;
                        }
                    }
                }
            }
            return false;
        } catch (ignored) {
            return false;
        }
    }

    // Search a fixed local box around a known shrine/NPC point.
    // chair → canvas rug → tatami → stairs；餐桌仅作为最后的目的地兜底
    // 且当有参考原点（如做完饭后的厨房锅炉）时，优先以厨房原点挑选最近的方块。
    function findDiningLocation(level, dimension, center, radius, scanKey, refOrigin) {
        if (!level || !center) return null;
        var r = Math.max(1, Math.floor(radius || DINING_SCAN_RADIUS_NEAR));
        var vertical = Math.max(1, Math.floor(DINING_SCAN_VERTICAL));
        var minX = Math.floor(center.x - r), maxX = Math.floor(center.x + r);
        var minY = Math.floor(center.y - vertical), maxY = Math.floor(center.y + vertical);
        var minZ = Math.floor(center.z - r), maxZ = Math.floor(center.z + r);
        var origin = refOrigin || center;
        var key = dimension + '|' + SHRINE_STRUCTURE_ID + '|' + String(scanKey || 'local')
            + '|' + minX + ',' + minY + ',' + minZ + '|' + maxX + ',' + maxY + ',' + maxZ
            + '|ref=' + Math.floor(origin.x) + ',' + Math.floor(origin.y) + ',' + Math.floor(origin.z);
        if (diningCache[key] !== undefined) {
            var cached = diningCache[key];
            if (!cached || isDiningFurnitureAt(level, cached.x, cached.y, cached.z)) {
                return cached;
            }
            delete diningCache[key];
        }

        var candidates = [];
        try {
            for (var x = minX; x <= maxX; x++) {
                for (var y = minY; y <= maxY; y++) {
                    for (var z = minZ; z <= maxZ; z++) {
                        if (typeof level.hasChunk === 'function'
                                && !level.hasChunk(x >> 4, z >> 4)) continue;
                        var block = level.getBlock(new BlockPos(x, y, z));
                        var id = '';
                        try { id = String(block.id || ''); } catch (ignoredId) {}
                        var kind = diningBlockKind(id, block, level, x, y, z);
                        if (kind === '') continue;
                        candidates.push({ x: x, y: y, z: z, blockId: id, kind: kind });
                    }
                }
            }
        } catch (error) {
            warnOnce('dining-scan-' + key, 'dining scan failed: ' + error);
            diningCache[key] = null;
            return null;
        }

        if (candidates.length === 0) {
            diningCache[key] = null;
            return null;
        }
        // chair → canvas rug → tatami → stairs；餐桌仅作为最后的目的地兜底
        // 同等最高优先级中，优先选择距离参考点（厨房锅炉/基准点）最近的方块！
        candidates.sort(function (a, b) {
            return compareDiningCandidates(a, b, origin);
        });
        diningCache[key] = candidates[0];
        log('found shrine dining furniture ' + candidates[0].blockId
            + ' at ' + candidates[0].x + ',' + candidates[0].y + ',' + candidates[0].z
            + ' (kind=' + candidates[0].kind + ', distToRef=' + Math.sqrt(Math.pow(candidates[0].x - origin.x, 2) + Math.pow(candidates[0].y - origin.y, 2) + Math.pow(candidates[0].z - origin.z, 2)).toFixed(1) + ')');
        return candidates[0];
    }

    function ensureReimuDiningLocation(entity, id, dimension, center, radius, scanKey) {
        if (autoLocationDisabled(entity, DINING_LOCATION_NAME)) return;
        if (entityType(entity) !== REIMU_ENTITY_ID || !center) return;
        var existing = null;
        var existingCandidate = null;
        try { existing = CreatureChatEvents.getLocation(id, DINING_LOCATION_NAME); } catch (e) {}

        // 保留有效旧地点参与比较；更高优先级或同类三维距离更近的候选可以替换旧兜底。
        if (existing !== null && existing !== undefined && existing.length >= 3) {
            var ex = Math.floor(Number(existing[0]));
            var ey = Math.floor(Number(existing[1]));
            var ez = Math.floor(Number(existing[2]));
            var existingDim = '';
            try { existingDim = String(CreatureChatEvents.getLocationDimension(id, DINING_LOCATION_NAME)); } catch (eD) {}
            if ((!existingDim || existingDim === dimension) && isDiningFurnitureAt(entity.level, ex, ey, ez)) {
                var existingKey = dimension + '|' + ex + ',' + ey + ',' + ez;
                diningRecordedByNpc[id] = existingKey;
                var block = entity.level.getBlock(new BlockPos(ex, ey, ez));
                existingCandidate = { x: ex, y: ey, z: ez,
                    kind: diningBlockKind(String(block.id || ''), block, entity.level, ex, ey, ez) };
            } else {
                try {
                    CreatureChatEvents.removeLocation(id, DINING_LOCATION_NAME);
                    delete diningRecordedByNpc[id];
                    log('dining furniture removed at ' + ex + ',' + ey + ',' + ez + '; auto-removed ' + DINING_LOCATION_NAME + ' for ' + id);
                } catch (e) {}
            }
        }

        // 每次按现有扫描时机比较候选，不再永久锁定旧楼梯兜底。
        // 参考基准点：优先以厨房做饭处（cchat_kitchen_pot_x/y/z 或 KITCHEN_LOCATION_NAME）为原点，这样餐桌和厨房最近才合理！
        var refOrigin = null;
        try {
            if (entity.persistentData && entity.persistentData.contains('cchat_kitchen_pot_x')) {
                refOrigin = {
                    x: entity.persistentData.getInt('cchat_kitchen_pot_x'),
                    y: entity.persistentData.getInt('cchat_kitchen_pot_y'),
                    z: entity.persistentData.getInt('cchat_kitchen_pot_z')
                };
            } else {
                var kLoc = CreatureChatEvents.getLocation(id, KITCHEN_LOCATION_NAME);
                if (kLoc && kLoc.length >= 3) {
                    refOrigin = { x: Number(kLoc[0]), y: Number(kLoc[1]), z: Number(kLoc[2]) };
                }
            }
        } catch (eK) {}
        if (!refOrigin) refOrigin = center;

        var dining = findDiningLocation(entity.level, dimension, center, radius, scanKey, refOrigin);
        if (dining === null) return;
        // A valid old fallback must not permanently hide better furniture.
        if (existingCandidate && compareDiningCandidates(dining, existingCandidate, refOrigin) >= 0) return;

        var key = dimension + '|' + dining.x + ',' + dining.y + ',' + dining.z;
        if (CreatureChatEvents.rememberLocation(
                id, DINING_LOCATION_NAME, dimension, dining.x, dining.y, dining.z)) {
            diningRecordedByNpc[id] = key;
            log('registered dynamic ' + DINING_LOCATION_NAME + ' for ' + id
                + ' at ' + dining.x + ',' + dining.y + ',' + dining.z);
        }
    }

    function bedroomBlockKind(blockId) {
        if (typeof global !== 'undefined' && globalThis.cchatLocation) {
            if (globalThis.cchatLocation.matchCategory(blockId, 'BED')) return 'bed';
            if (globalThis.cchatLocation.matchCategory(blockId, 'TATAMI')) return 'tatami';
        }
        var id = String(blockId || '').toLowerCase();
        // 优先级 1：原版床与东方被褥蒲团
        if (id.indexOf('_bed') >= 0 || id === 'minecraft:bed' || id.indexOf('futon') >= 0) return 'bed';
        // 优先级 2：榻榻米、席垫
        if (id.indexOf('tatami') >= 0 || id.indexOf('mat') >= 0) return 'tatami';
        return '';
    }

    function donationBlockKind(blockId) {
        if (typeof global !== 'undefined' && globalThis.cchatLocation) {
            if (globalThis.cchatLocation.matchCategory(blockId, 'DONATION')) return 'donation_box';
        }
        var id = String(blockId || '').toLowerCase();
        if (id === 'youkaishomecoming:donation_box' || id.indexOf('donation_box') >= 0) return 'donation_box';
        return '';
    }

    function findBedroomLocation(level, dimension, center, radius, scanKey) {
        if (!level || !center) return null;
        var r = Math.max(1, Math.floor(radius || DINING_SCAN_RADIUS_NEAR));
        var vertical = Math.max(1, Math.floor(DINING_SCAN_VERTICAL));
        var minX = Math.floor(center.x - r), maxX = Math.floor(center.x + r);
        var minY = Math.floor(center.y - vertical), maxY = Math.floor(center.y + vertical);
        var minZ = Math.floor(center.z - r), maxZ = Math.floor(center.z + r);
        var key = dimension + '|' + SHRINE_STRUCTURE_ID + '|bedroom|' + String(scanKey || 'local')
            + '|' + minX + ',' + minY + ',' + minZ + '|' + maxX + ',' + maxY + ',' + maxZ;
        if (bedroomCache[key] !== undefined) {
            var cachedBed = bedroomCache[key];
            if (!cachedBed || isBedroomFurnitureAt(level, cachedBed.x, cachedBed.y, cachedBed.z)) {
                return cachedBed;
            }
            delete bedroomCache[key];
        }

        var candidates = [];
        try {
            for (var x = minX; x <= maxX; x++) {
                for (var y = minY; y <= maxY; y++) {
                    for (var z = minZ; z <= maxZ; z++) {
                        if (typeof level.hasChunk === 'function'
                                && !level.hasChunk(x >> 4, z >> 4)) continue;
                        var block = level.getBlock(new BlockPos(x, y, z));
                        var id = '';
                        try { id = String(block.id || ''); } catch (ignoredId) {}
                        var kind = bedroomBlockKind(id);
                        if (kind === '') continue;
                        candidates.push({ x: x, y: y, z: z, blockId: id, kind: kind });
                    }
                }
            }
        } catch (error) {
            warnOnce('bedroom-scan-' + key, 'bedroom scan failed: ' + error);
            bedroomCache[key] = null;
            return null;
        }

        if (candidates.length === 0) {
            bedroomCache[key] = null;
            return null;
        }
        // Stay on the home's floor before comparing furniture kinds. A bed
        // upstairs must not displace a suitable tatami on the home floor.
        // Equally distant floors prefer the lower one; preserve bed priority
        // and horizontal proximity within the selected floor.
        candidates.sort(function (a, b) {
            var heightDifference = Math.abs(a.y - center.y) - Math.abs(b.y - center.y);
            if (heightDifference !== 0) return heightDifference;
            if (a.y !== b.y) return a.y - b.y;
            if (a.kind === 'bed' && b.kind !== 'bed') return -1;
            if (b.kind === 'bed' && a.kind !== 'bed') return 1;
            var adx = a.x - center.x, adz = a.z - center.z;
            var bdx = b.x - center.x, bdz = b.z - center.z;
            return (adx * adx + adz * adz) - (bdx * bdx + bdz * bdz);
        });
        bedroomCache[key] = candidates[0];
        log('found shrine bedroom furniture ' + candidates[0].blockId
            + ' at ' + candidates[0].x + ',' + candidates[0].y + ',' + candidates[0].z);
        return candidates[0];
    }

    function isDonationBoxAt(level, x, y, z) {
        try {
            var block = level.getBlock(new BlockPos(x, y, z));
            return donationBlockKind(String(block && block.id || '')) === 'donation_box';
        } catch (ignored) {
            return false;
        }
    }

    function donationStandClearOfBox(level, x, y, z) {
        // The donation box is a horizontal double block.  Keep a complete
        // empty cell around both halves so the mob's hitbox never scrapes its
        // custom 15/16-block collision shape.
        for (var dx = -1; dx <= 1; dx++) {
            for (var dy = -1; dy <= 1; dy++) {
                for (var dz = -1; dz <= 1; dz++) {
                    if (isDonationBoxAt(level, x + dx, y + dy, z + dz)) return false;
                }
            }
        }
        return true;
    }

    function donationFacingOffsets(level, boxX, boxY, boxZ) {
        var facing = '';
        try {
            var block = level.getBlock(new BlockPos(boxX, boxY, boxZ));
            if (block.properties && block.properties.facing) {
                facing = String(block.properties.facing);
            } else if (block.properties && block.properties.horizontal_facing) {
                facing = String(block.properties.horizontal_facing);
            }
        } catch (ignored) {}
        if (facing === 'south') return [[0, 1], [1, 0], [-1, 0], [0, -1]];
        if (facing === 'north') return [[0, -1], [1, 0], [-1, 0], [0, 1]];
        if (facing === 'east') return [[1, 0], [0, 1], [0, -1], [-1, 0]];
        if (facing === 'west') return [[-1, 0], [0, 1], [0, -1], [1, 0]];
        return [[0, 1], [0, -1], [1, 0], [-1, 0]];
    }

    function findDonationStandingSpot(level, boxX, boxY, boxZ) {
        var offsets = donationFacingOffsets(level, boxX, boxY, boxZ);
        // One whole empty block remains between Reimu and the box.  The
        // farther attempts handle the second half of the double block and
        // nearby shrine furniture without falling back to the box itself.
        for (var distance = 2; distance <= 5; distance++) {
            for (var i = 0; i < offsets.length; i++) {
                var dx = offsets[i][0] * distance;
                var dz = offsets[i][1] * distance;
                var candX = boxX + dx;
                var candZ = boxZ + dz;
                for (var dy = 0; dy >= -1; dy--) {
                    var candY = boxY + dy;
                    try {
                        if (!donationStandClearOfBox(level, candX, candY, candZ)) continue;
                        if (!standableAt(level, candX, candY, candZ)) continue;
                        return { x: candX, y: candY, z: candZ };
                    } catch (ignored) {}
                }
            }
        }
        return null;
    }

    function findDonationLocation(level, dimension, center, radius, scanKey) {
        if (!level || !center) return null;
        var r = Math.max(1, Math.floor(radius || DINING_SCAN_RADIUS_NEAR));
        var vertical = Math.max(1, Math.floor(DINING_SCAN_VERTICAL));
        var minX = Math.floor(center.x - r), maxX = Math.floor(center.x + r);
        var minY = Math.floor(center.y - vertical), maxY = Math.floor(center.y + vertical);
        var minZ = Math.floor(center.z - r), maxZ = Math.floor(center.z + r);
        var key = dimension + '|' + SHRINE_STRUCTURE_ID + '|donation|' + String(scanKey || 'local')
            + '|' + minX + ',' + minY + ',' + minZ + '|' + maxX + ',' + maxY + ',' + maxZ;
        if (donationCache[key] !== undefined) return donationCache[key];

        var candidates = [];
        try {
            for (var x = minX; x <= maxX; x++) {
                for (var y = minY; y <= maxY; y++) {
                    for (var z = minZ; z <= maxZ; z++) {
                        if (typeof level.hasChunk === 'function'
                                && !level.hasChunk(x >> 4, z >> 4)) continue;
                        var block = level.getBlock(new BlockPos(x, y, z));
                        var id = '';
                        try { id = String(block.id || ''); } catch (ignoredId) {}
                        var kind = donationBlockKind(id);
                        if (kind === '') continue;
                        candidates.push({ x: x, y: y, z: z, blockId: id, kind: kind });
                    }
                }
            }
        } catch (error) {
            warnOnce('donation-scan-' + key, 'donation scan failed: ' + error);
            donationCache[key] = null;
            return null;
        }

        if (candidates.length === 0) {
            donationCache[key] = null;
            return null;
        }
        candidates.sort(function (a, b) {
            var adx = a.x - center.x, adz = a.z - center.z;
            var bdx = b.x - center.x, bdz = b.z - center.z;
            return (adx * adx + adz * adz) - (bdx * bdx + bdz * bdz);
        });
        var box = candidates[0];
        // donation_box is placed as two adjacent horizontal blocks.  The
        // nearest half changes when the NPC moves from one side of the shrine
        // to the other, so collapse that pair to a deterministic anchor before
        // deriving the stand-off point.
        for (var c = 1; c < candidates.length; c++) {
            var sibling = candidates[c];
            if (sibling.y !== box.y
                    || Math.abs(sibling.x - box.x) + Math.abs(sibling.z - box.z) > 1) continue;
            if (sibling.x < box.x || (sibling.x === box.x && sibling.z < box.z)) {
                box = sibling;
            }
        }
        var stand = findDonationStandingSpot(level, box.x, box.y, box.z);
        if (stand === null) {
            warnOnce('donation-stand-' + key,
                'cannot resolve a safe stand-off spot near donation box at '
                    + box.x + ',' + box.y + ',' + box.z + '; skipping the location');
            donationCache[key] = null;
            return null;
        }
        var res = {
            x: stand.x,
            y: stand.y,
            z: stand.z,
            boxX: box.x,
            boxY: box.y,
            boxZ: box.z,
            blockId: box.blockId,
            kind: box.kind
        };
        donationCache[key] = res;
        log('found shrine donation box ' + box.blockId
            + ' at ' + box.x + ',' + box.y + ',' + box.z
            + ' (safe stand-off at ' + stand.x + ',' + stand.y + ',' + stand.z + ')');
        return res;
    }

    function ensureReimuBedroomLocation(entity, id, dimension, center, radius, scanKey) {
        if (autoLocationDisabled(entity, BEDROOM_LOCATION_NAME)) return;
        if (entityType(entity) !== REIMU_ENTITY_ID || !center) return;
        var existing = null;
        try { existing = CreatureChatEvents.getLocation(id, BEDROOM_LOCATION_NAME); } catch (e) {}

        // 核心契约：已有旧地点且该地点仍存在有效的床位方块（且在同一维度），直接保持，避免床位不断飘动！
        if (existing !== null && existing !== undefined && existing.length >= 3) {
            var ex = Math.floor(Number(existing[0]));
            var ey = Math.floor(Number(existing[1]));
            var ez = Math.floor(Number(existing[2]));
            var existingDim = '';
            try { existingDim = String(CreatureChatEvents.getLocationDimension(id, BEDROOM_LOCATION_NAME)); } catch (eD) {}
            if ((!existingDim || existingDim === dimension) && isBedroomFurnitureAt(entity.level, ex, ey, ez)) {
                var existingKey = dimension + '|' + ex + ',' + ey + ',' + ez;
                bedroomRecordedByNpc[id] = existingKey;
                return;
            } else {
                try {
                    CreatureChatEvents.removeLocation(id, BEDROOM_LOCATION_NAME);
                    delete bedroomRecordedByNpc[id];
                    log('bedroom furniture removed at ' + ex + ',' + ey + ',' + ez + '; auto-removed ' + BEDROOM_LOCATION_NAME + ' for ' + id);
                } catch (e) {}
            }
        }

        var bedroom = findBedroomLocation(entity.level, dimension, center, radius, scanKey);
        if (bedroom === null) return;

        var key = dimension + '|' + bedroom.x + ',' + bedroom.y + ',' + bedroom.z;
        if (CreatureChatEvents.rememberLocation(
                id, BEDROOM_LOCATION_NAME, dimension, bedroom.x, bedroom.y, bedroom.z)) {
            bedroomRecordedByNpc[id] = key;
            log('registered dynamic ' + BEDROOM_LOCATION_NAME + ' for ' + id
                + ' at ' + bedroom.x + ',' + bedroom.y + ',' + bedroom.z);
        }
    }

    function ensureReimuDonationLocation(entity, id, dimension, center, radius, scanKey) {
        if (autoLocationDisabled(entity, DONATION_LOCATION_NAME)) return;
        if (entityType(entity) !== REIMU_ENTITY_ID || !center) return;
        var donation = findDonationLocation(entity.level, dimension, center, radius, scanKey);
        if (donation === null) return;
        var key = dimension + '|' + String(scanKey || 'local');
        if (donationRecordedByNpc[id] === key) return;

        function sameLocation(value, expected) {
            return value !== null && value !== undefined && value.length >= 3
                && Math.abs(Number(value[0]) - Number(expected.x)) < 0.01
                && Math.abs(Number(value[1]) - Number(expected.y)) < 0.01
                && Math.abs(Number(value[2]) - Number(expected.z)) < 0.01;
        }

        function replaceLocation() {
            // rememberLocation is not a guaranteed overwrite across older
            // CreatureChat builds.  Remove first, then verify the public place
            // facade actually contains the safe point before caching success.
            try { CreatureChatEvents.removeLocation(id, DONATION_LOCATION_NAME); } catch (ignoredRemove) {}
            var remembered = false;
            try {
                remembered = !!CreatureChatEvents.rememberLocation(
                    id, DONATION_LOCATION_NAME, dimension, donation.x, donation.y, donation.z);
            } catch (ignoredRemember) {}
            if (!remembered) return false;
            try {
                return sameLocation(
                    CreatureChatEvents.getLocation(id, DONATION_LOCATION_NAME), donation);
            } catch (ignoredVerify) {
                return false;
            }
        }

        try {
            var existing = CreatureChatEvents.getLocation(id, DONATION_LOCATION_NAME);
            if (existing !== null && existing !== undefined && existing.length >= 3) {
                if (sameLocation(existing, donation)) {
                    donationRecordedByNpc[id] = key;
                    return;
                }
                // A scan can see a second donation box when its centre changes
                // (for example after the NPC walks across the shrine).  Keep
                // the first safe stand-off record; only repair an old record
                // that is actually on/against a box.
                if (donationStandClearOfBox(entity.level,
                        Math.floor(Number(existing[0])),
                        Math.floor(Number(existing[1])),
                        Math.floor(Number(existing[2]))) ) {
                    donationRecordedByNpc[id] = key;
                    return;
                }
                if (replaceLocation()) {
                    donationRecordedByNpc[id] = key;
                    log('migrated ' + DONATION_LOCATION_NAME + ' to safe stand-off spot for ' + id
                        + ' at ' + donation.x + ',' + donation.y + ',' + donation.z);
                }
                return;
            }
        } catch (ignoredExisting) {}
        if (replaceLocation()) {
            donationRecordedByNpc[id] = key;
            log('registered ' + DONATION_LOCATION_NAME + ' for ' + id
                + ' at ' + donation.x + ',' + donation.y + ',' + donation.z);
            if (typeof global !== 'undefined' && globalThis.shrineBarrier && typeof globalThis.shrineBarrier.register === 'function') {
                globalThis.shrineBarrier.register(dimension, donation.x, donation.y, donation.z, null, 'donation_box');
            }
        }
    }

    function findKitchenLocation(level, dimension, center, radius, scanKey) {
        if (!level || !center) return null;
        var key = dimension + '|' + String(scanKey || 'default');
        if (kitchenCache[key] !== undefined) {
            var cachedKit = kitchenCache[key];
            if (!cachedKit || isKitchenTripletAt(level, cachedKit.x, cachedKit.y, cachedKit.z)) {
                return cachedKit;
            }
            delete kitchenCache[key];
        }

        var r = radius || SCAN_RADIUS_FALLBACK;
        var minX = center.x - r, maxX = center.x + r;
        var minY = Math.max(level.getMinBuildHeight ? level.getMinBuildHeight() : -64, center.y - 12);
        var maxY = Math.min(level.getMaxBuildHeight ? level.getMaxBuildHeight() : 320, center.y + 16);
        var minZ = center.z - r, maxZ = center.z + r;

        var riceBags = [];
        var cookingPots = [];
        var stoves = [];

        try {
            for (var x = minX; x <= maxX; x++) {
                for (var y = minY; y <= maxY; y++) {
                    for (var z = minZ; z <= maxZ; z++) {
                        if (typeof level.hasChunk === 'function'
                                && !level.hasChunk(x >> 4, z >> 4)) continue;
                        var block = level.getBlock(new BlockPos(x, y, z));
                        var id = '';
                        try { id = String(block.id || ''); } catch (ignoredId) {}
                        if (id === 'farmersdelight:rice_bag' || id.indexOf('rice_bag') !== -1) {
                            riceBags.push({ x: x, y: y, z: z, id: id });
                        } else if (id === 'farmersdelight:cooking_pot' || id.indexOf('cooking_pot') !== -1) {
                            cookingPots.push({ x: x, y: y, z: z, id: id });
                        } else if (id === 'farmersdelight:stove' || id.indexOf('stove') !== -1) {
                            stoves.push({ x: x, y: y, z: z, id: id });
                        }
                    }
                }
            }
        } catch (error) {
            warnOnce('kitchen-scan-' + key, 'kitchen scan failed: ' + error);
            kitchenCache[key] = null;
            return null;
        }

        if (riceBags.length === 0 || cookingPots.length === 0 || stoves.length === 0) {
            kitchenCache[key] = null;
            return null;
        }

        // 寻找相互邻近的三元组（米袋、烹饪锅、炉灶）
        var bestTriplet = null;
        var bestDist = 999999;
        for (var i = 0; i < riceBags.length; i++) {
            var rb = riceBags[i];
            for (var j = 0; j < cookingPots.length; j++) {
                var cp = cookingPots[j];
                var d1 = Math.abs(rb.x - cp.x) + Math.abs(rb.y - cp.y) + Math.abs(rb.z - cp.z);
                if (d1 > 12) continue;
                for (var k = 0; k < stoves.length; k++) {
                    var st = stoves[k];
                    var d2 = Math.abs(cp.x - st.x) + Math.abs(cp.y - st.y) + Math.abs(cp.z - st.z);
                    if (d2 > 6) continue;
                    var totalDist = d1 + d2;
                    if (totalDist < bestDist) {
                        bestDist = totalDist;
                        bestTriplet = { riceBag: rb, pot: cp, stove: st };
                    }
                }
            }
        }

        if (!bestTriplet) {
            bestTriplet = { riceBag: riceBags[0], pot: cookingPots[0], stove: stoves[0] };
        }

        // 博丽神社/厨房判定：坐标相加后除3
        var cx = Math.floor((bestTriplet.riceBag.x + bestTriplet.pot.x + bestTriplet.stove.x) / 3);
        var cy = Math.floor((bestTriplet.riceBag.y + bestTriplet.pot.y + bestTriplet.stove.y) / 3);
        var cz = Math.floor((bestTriplet.riceBag.z + bestTriplet.pot.z + bestTriplet.stove.z) / 3);

        var result = {
            x: cx,
            y: cy,
            z: cz,
            pot: bestTriplet.pot,
            stove: bestTriplet.stove,
            riceBag: bestTriplet.riceBag
        };

        kitchenCache[key] = result;
        log('found shrine kitchen at ' + cx + ',' + cy + ',' + cz
            + ' (pot at ' + bestTriplet.pot.x + ',' + bestTriplet.pot.y + ',' + bestTriplet.pot.z + ')');
        return result;
    }

    function ensureReimuKitchenLocation(entity, id, dimension, center, radius, scanKey) {
        if (autoLocationDisabled(entity, KITCHEN_LOCATION_NAME)) return;
        if (entityType(entity) !== REIMU_ENTITY_ID || !center) return;
        var kitchen = findKitchenLocation(entity.level, dimension, center, radius, scanKey);
        var existing = null;
        try { existing = CreatureChatEvents.getLocation(id, KITCHEN_LOCATION_NAME); } catch (e) {}

        if (kitchen === null) {
            if (existing !== null && existing !== undefined && existing.length >= 3) {
                var ex = Math.floor(Number(existing[0]));
                var ey = Math.floor(Number(existing[1]));
                var ez = Math.floor(Number(existing[2]));
                if (!isKitchenTripletAt(entity.level, ex, ey, ez)) {
                    try {
                        CreatureChatEvents.removeLocation(id, KITCHEN_LOCATION_NAME);
                        delete kitchenRecordedByNpc[id];
                        log('kitchen furniture removed near ' + ex + ',' + ey + ',' + ez + '; auto-removed ' + KITCHEN_LOCATION_NAME + ' for ' + id);
                    } catch (e) {}
                }
            }
            return;
        }

        var key = dimension + '|' + kitchen.x + ',' + kitchen.y + ',' + kitchen.z;
        if (kitchenRecordedByNpc[id] === key) return;

        if (existing !== null && existing !== undefined && existing.length >= 3) {
            var same = Math.abs(Number(existing[0]) - kitchen.x) < 0.01
                    && Math.abs(Number(existing[1]) - kitchen.y) < 0.01
                    && Math.abs(Number(existing[2]) - kitchen.z) < 0.01;
            if (same) {
                kitchenRecordedByNpc[id] = key;
                return;
            }
            try { CreatureChatEvents.removeLocation(id, KITCHEN_LOCATION_NAME); } catch (e) {}
        }

        if (CreatureChatEvents.rememberLocation(
                id, KITCHEN_LOCATION_NAME, dimension, kitchen.x, kitchen.y, kitchen.z)) {
            kitchenRecordedByNpc[id] = key;
            try {
                if (entity.persistentData) {
                    entity.persistentData.putInt('cchat_kitchen_pot_x', kitchen.pot.x);
                    entity.persistentData.putInt('cchat_kitchen_pot_y', kitchen.pot.y);
                    entity.persistentData.putInt('cchat_kitchen_pot_z', kitchen.pot.z);
                    entity.persistentData.putInt('cchat_kitchen_stove_x', kitchen.stove.x);
                    entity.persistentData.putInt('cchat_kitchen_stove_y', kitchen.stove.y);
                    entity.persistentData.putInt('cchat_kitchen_stove_z', kitchen.stove.z);
                }
            } catch (ignoredNbt) {}
            log('registered dynamic ' + KITCHEN_LOCATION_NAME + ' for ' + id
                + ' at ' + kitchen.x + ',' + kitchen.y + ',' + kitchen.z);
        }
    }

    function ensureReimuKeyLocations(entity, id, dimension, center, radius, scanKey) {
        if (entityType(entity) !== REIMU_ENTITY_ID || !center) return;
        ensureReimuDiningLocation(entity, id, dimension, center, radius, scanKey);
        ensureReimuBedroomLocation(entity, id, dimension, center, radius, scanKey);
        ensureReimuDonationLocation(entity, id, dimension, center, radius, scanKey);
        ensureReimuKitchenLocation(entity, id, dimension, center, radius, scanKey);
    }


    function entityId(entity) {
        try {
            return String(entity.uuid);
        } catch (ignored) {
            return '';
        }
    }

    function entityType(entity) {
        try {
            return String(entity.type);
        } catch (ignored) {
            return '';
        }
    }

    function isReimuAdventureMode(entity) {
        if (entityType(entity) !== REIMU_ENTITY_ID) return false;
        try {
            return typeof global !== 'undefined' && globalThis.reimuMode
                && typeof globalThis.reimuMode.isAdventureMode === 'function'
                && !!globalThis.reimuMode.isAdventureMode(entity);
        } catch (ignored) {
            return false;
        }
    }

    // `entity.living` is the bean property; `entity.isLiving` resolves to the
    // method object in Rhino and is therefore always truthy.  This is only a
    // cheap prefilter so the UUID string below is not built for every dropped
    // item in the world.
    function isLivingCandidate(entity) {
        try {
            return entity.living === true;
        } catch (ignored) {
            return false;
        }
    }

    // Read-only active-persona predicate; a historical chat status is not identity.
    function isAiNpc(id) {
        if (id === '') return false;
        try {
            return typeof CreatureChatEvents.hasCharacterSheet === 'function'
                && CreatureChatEvents.hasCharacterSheet(id) === true;
        } catch (error) {
            return false;
        }
    }

    function findEntityById(id) {
        if (id === '') return null;
        var s = currentServer;
        if (!s) {
            try {
                if (typeof Utils !== 'undefined' && Java.loadClass('net.neoforged.neoforge.server.ServerLifecycleHooks').getCurrentServer()) s = Java.loadClass('net.neoforged.neoforge.server.ServerLifecycleHooks').getCurrentServer();
            } catch (eU) {}
        }
        if (!s) return null;
        try {
            var UUIDClass = Java.loadClass('java.util.UUID');
            var u = UUIDClass.fromString(id);
            for (var level of s.getAllLevels()) {
                var e = level.getEntity(u);
                if (e) return e;
            }
        } catch (eFast) {}
        try {
            var entities = s.getEntities();
            for (var i = 0; i < entities.size(); i++) {
                var entity = entities.get(i);
                if (entityId(entity) === id) return entity;
            }
        } catch (error) {
            warning('cannot resolve entity ' + id + ': ' + error);
        }
        return null;
    }

    // ---- persisted home -----------------------------------------------------
    // entity.persistentData rides along in the entity NBT, so the binding needs
    // no place-name marker and survives restarts without a side file.

    function readHome(entity) {
        try {
            var root = entity.persistentData;
            if (!root.contains(HOME_TAG)) return null;
            var tag = root.getCompound(HOME_TAG);
            var name = String(tag.getString('name'));
            if (!name || !String(tag.getString('dimension')) || !tag.contains('x') || !tag.contains('y') || !tag.contains('z')) return null;
            var home = {
                name: name,
                dimension: String(tag.getString('dimension')),
                x: tag.getInt('x'), y: tag.getInt('y'), z: tag.getInt('z'),
                hasBounds: tag.getBoolean('hasBounds'),
                minX: tag.getInt('minX'), minY: tag.getInt('minY'), minZ: tag.getInt('minZ'),
                maxX: tag.getInt('maxX'), maxY: tag.getInt('maxY'), maxZ: tag.getInt('maxZ'),
                structureId: String(tag.getString('structureId')),
                manual: tag.getBoolean('manual')
            };
            // The old overworld respawn fallback wrote this exact record even
            // in worlds without a shrine. A hand-set home at that site is valid.
            if (!home.manual && home.structureId === SHRINE_STRUCTURE_ID && home.name === '博丽神社/归家点'
                    && home.dimension === 'minecraft:overworld' && home.hasBounds
                    && home.x === -6889 && home.y === 95 && home.z === 5533
                    && home.minX === -6935 && home.minY === 75 && home.minZ === 5505
                    && home.maxX === -6855 && home.maxY === 120 && home.maxZ === 5565) return null;
            return home;
        } catch (error) {
            warnOnce('read-home', 'cannot read the stored home: ' + error);
            return null;
        }
    }

    function hasShrineHome(entity) {
        if (entityType(entity) !== REIMU_ENTITY_ID || !entity.persistentData || String(entity.persistentData.getString(DISABLED_HOME_TAG))) return false;
        var home = readHome(entity);
        return !!home && home.structureId === SHRINE_STRUCTURE_ID;
    }

    function writeHome(entity, name, dimension, anchor, structureId, manual) {
        try {
            var tag = new CompoundTag();
            tag.putString('name', String(name));
            tag.putString('dimension', String(dimension));
            tag.putString('structureId', String(structureId || ''));
            tag.putInt('x', anchor.x);
            tag.putInt('y', anchor.y);
            tag.putInt('z', anchor.z);
            var hasBounds = anchor.hasBounds === true;
            tag.putBoolean('hasBounds', hasBounds);
            if (hasBounds) {
                tag.putInt('minX', anchor.minX);
                tag.putInt('minY', anchor.minY);
                tag.putInt('minZ', anchor.minZ);
                tag.putInt('maxX', anchor.maxX);
                tag.putInt('maxY', anchor.maxY);
                tag.putInt('maxZ', anchor.maxZ);
            }
            tag.putBoolean('manual', manual === true);
            entity.persistentData.put(HOME_TAG, tag);
            return true;
        } catch (error) {
            warning('cannot store the home: ' + error);
            return false;
        }
    }

    // ---- place records ------------------------------------------------------

    function coordinateSuffix(anchor) {
        return '@' + anchor.x + ',' + anchor.y + ',' + anchor.z;
    }

    function namesForNpc(id) {
        var result = [];
        try {
            var names = CreatureChatEvents.getNamedLocations(id);
            if (names === null || names === undefined) return result;
            var iterator = names.iterator();
            while (iterator.hasNext()) result.push(String(iterator.next()));
        } catch (error) {
            warning('cannot read locations for ' + id + ': ' + error);
        }
        return result;
    }

    // Position stored under `name`, or null when it is absent or recorded in
    // another dimension.
    function storedPosition(id, name, dimension) {
        try {
            var position = CreatureChatEvents.getLocation(id, name);
            if (position === null || position.length < 3) return null;
            if (String(CreatureChatEvents.getLocationDimension(id, name)) !== dimension) return null;
            return {
                x: Math.floor(Number(position[0])),
                y: Math.floor(Number(position[1])),
                z: Math.floor(Number(position[2]))
            };
        } catch (error) {
            return null;
        }
    }

    function migratePlainName(id, displayName, names, dimension) {
        if (names.indexOf(displayName) < 0) return;
        var stored = storedPosition(id, displayName, dimension);
        if (stored === null) return;
        var migratedName = displayName + '@' + stored.x + ',' + stored.y + ',' + stored.z;
        try {
            if (migratedName !== displayName
                    && CreatureChatEvents.renameLocation(id, displayName, migratedName)) {
                log('migrated ' + displayName + ' -> ' + migratedName + ' for ' + id);
            }
        } catch (error) {
            warning('cannot migrate location ' + displayName + ' for ' + id + ': ' + error);
        }
    }

    // The same structure instance is already recorded, but at a different
    // anchor -- an older convention, e.g. the bounding-box corner rather than
    // the centre.  Rewrite it in place: upsert keys on the name, so this
    // updates the record instead of adding a second one.
    function realign(id, currentName, targetName, dimension, anchor) {
        var name = currentName;
        if (name !== targetName) {
            try {
                if (CreatureChatEvents.renameLocation(id, name, targetName)) name = targetName;
            } catch (error) {
                warning('cannot rename ' + name + ' for ' + id + ': ' + error);
            }
        }
        if (CreatureChatEvents.rememberLocation(
                id, name, dimension, anchor.x, anchor.y, anchor.z)) {
            log('realigned ' + name + ' to ' + anchor.x + ',' + anchor.y + ',' + anchor.z
                + ' for ' + id);
        }
        return name;
    }

    // Records the structure and returns the place name it ended up under, or
    // '' when nothing could be written.
    function rememberStructure(entity, id, dimension, entry, anchor) {
        if (id === '' || dimension === '') return '';

        var plainName = String(entry.displayName);
        var exactName = plainName + coordinateSuffix(anchor);
        if (autoLocationDisabled(entity, plainName) || autoLocationDisabled(entity, exactName)) return '';
        if (globalThis.cchatStructureRegions && anchor.hasBounds === true) {
            try { return globalThis.cchatStructureRegions.sync(entity, id, dimension, entry, anchor).entry_name; }
            catch (error) { warnOnce('region-' + error, 'structure region migration failed: ' + error); return ''; }
        }
        var names = namesForNpc(id);
        var hasPlain = false;
        var hasAnyCoordinateName = false;

        for (var i = 0; i < names.length; i++) {
            var name = names[i];
            var isPlain = name === plainName;
            var isCoordinate = name.indexOf(plainName + '@') === 0;
            if (!isPlain && !isCoordinate) continue;
            if (isPlain) hasPlain = true;
            if (isCoordinate) hasAnyCoordinateName = true;

            // Inside this instance's bounding box means it IS this instance,
            // however it was anchored when it was first recorded.
            var stored = storedPosition(id, name, dimension);
            if (stored === null || !anchorContains(anchor, stored.x, stored.y, stored.z)) continue;
            if (stored.x === anchor.x && stored.y === anchor.y && stored.z === anchor.z) return name;
            return realign(id, name, isPlain ? plainName : exactName, dimension, anchor);
        }

        // Keep the first instance readable.  Once a genuinely different anchor
        // is found, migrate the original plain name before adding the
        // coordinate name.
        if (!hasPlain && !hasAnyCoordinateName) {
            if (CreatureChatEvents.rememberLocation(
                    id, plainName, dimension, anchor.x, anchor.y, anchor.z)) {
                log('registered ' + plainName + ' for ' + id + ' in ' + dimension);
                return plainName;
            }
            return '';
        }

        if (hasPlain) migratePlainName(id, plainName, names, dimension);

        if (CreatureChatEvents.rememberLocation(
                id, exactName, dimension, anchor.x, anchor.y, anchor.z)) {
            log('registered ' + exactName + ' for ' + id + ' in ' + dimension);
            return exactName;
        }
        return '';
    }

    // ---- home binding -------------------------------------------------------

    // First entry wins, and only for the structure this entity type belongs to.
    // A home set by hand is never overwritten automatically; a home recovered
    // without bounds is upgraded once the NPC is actually seen inside.
    function maybeAutoBindHome(entity, id, entry, anchor, dimension, placeName) {
        if (String(entity.persistentData.getString(DISABLED_HOME_TAG))) return;
        if (placeName === '') return;
        if (HOME_STRUCTURE_BY_TYPE[entityType(entity)] !== entry.id) return;
        var home = readHome(entity);
        if (home !== null && home.manual === true) return;
        // Re-bind when the anchor itself moved (an older convention, e.g. the
        // box corner instead of the resolved floor centre), otherwise the home
        // would keep pointing underground after the anchor was corrected.
        if (home !== null && home.structureId === entry.id && home.hasBounds === true
                && home.x === anchor.x && home.y === anchor.y && home.z === anchor.z) return;
        if (writeHome(entity, placeName, dimension, anchor, entry.id, false)) {
            log('bound home ' + placeName + ' for ' + id + ' (' + entityType(entity) + ')');
        }
    }

    // A home recorded by an earlier version of this script exists only as a
    // place record.  Bind it without waiting for the NPC to walk back in; the
    // structure bounds stay unknown until it does, so the radius fallback
    // applies in the meantime.
    function recoverHomeFromPlaces(entity, id, dimension) {
        if (String(entity.persistentData.getString(DISABLED_HOME_TAG))) return;
        var eType = entityType(entity);
        var structureId = HOME_STRUCTURE_BY_TYPE[eType];
        if (!structureId) return;
        var displayName = '';
        for (var s = 0; s < STRUCTURES.length; s++) {
            if (STRUCTURES[s].id === structureId) {
                displayName = String(STRUCTURES[s].displayName);
                break;
            }
        }
        if (displayName === '') return;

        var names = namesForNpc(id);
        for (var i = 0; i < names.length; i++) {
            var name = names[i];
            if (name !== displayName && name !== displayName + '/入口'
                    && !(name.indexOf(displayName + '@') === 0 && /^@-?\d+,-?\d+,-?\d+(\/入口)?$/.test(name.substring(displayName.length)))) continue;
            var stored = storedPosition(id, name, dimension);
            if (stored === null) continue;
            if (writeHome(entity, name, dimension,
                    { x: stored.x, y: stored.y, z: stored.z, hasBounds: false },
                    structureId, false)) {
                log('recovered home ' + name + ' for ' + id + ' from an existing place');
            }
            return;
        }
    }

    // ---- night schedule -----------------------------------------------------

    function dayTimeOf(level) {
        try {
            return Number(level.getDayTime());
        } catch (ignored) {
            return -1;
        }
    }

    // The place record is the source of truth for where home is, so renaming
    // or moving it from the panel actually moves the NPC's destination.  The
    // copy in the entity NBT is only the fallback for a deleted place.
    function homePosition(id, home) {
        var stored = storedPosition(id, home.name, home.dimension);
        if (stored !== null) return stored;
        return { x: home.x, y: home.y, z: home.z };
    }

    // The structure's own bounding box is the range; a fixed radius is only the
    // fallback for a home stored without bounds.
    function isAwayFromHome(entity, home, position) {
        if (home.hasBounds === true) {
            return !(entity.x >= home.minX - HOME_MARGIN && entity.x <= home.maxX + HOME_MARGIN
                && entity.y >= home.minY - HOME_MARGIN && entity.y <= home.maxY + HOME_MARGIN
                && entity.z >= home.minZ - HOME_MARGIN && entity.z <= home.maxZ + HOME_MARGIN);
        }
        var dx = entity.x - (position.x + 0.5);
        var dy = entity.y - position.y;
        var dz = entity.z - (position.z + 0.5);
        return (dx * dx + dy * dy + dz * dz) > HOME_RADIUS * HOME_RADIUS;
    }

    // Arrival is left to GotoPositionGoal: with the anchor resolved to a real
    // standable floor the exact point is reachable, so the goal completes on
    // its own and removes itself, which is what hands the mob back to its
    // ordinary wander goals.  Sizing the radius to the footprint instead made
    // it "arrive" the moment it brushed the outer edge of the bounding box.
    function operationSucceeded(result) {
        if (result === null || result === undefined) return false;
        try {
            if (typeof result.isSuccess === 'function') return !!result.isSuccess();
        } catch (ignored) {
        }
        return !!result.success;
    }

    // Hands the mob back to its normal goals.  Without this the goal we issued
    // stays on the GoalSelector after the NPC is already home, suppressing the
    // wander goals while it stares at the target.
    function releaseNavigation(id, state) {
        if (state === null || state === undefined || state.navIssued !== true) return;
        state.navIssued = false;
        try {
            if (CreatureChatEvents.isNavigating(id)) {
                CreatureChatEvents.stopGoto(id);
                log('released ' + id + ' at home');
            }
        } catch (error) {
            warnOnce('stop-throw', 'cannot stop navigation for ' + id + ': ' + error);
        }
    }

    function sendHome(id, home, position, tick, state) {
        if (state && state.nextRetryTick > tick) return;
        try {
            if (CreatureChatEvents.isNavigating(id)) return;
            var result = CreatureChatEvents.gotoPosition(
                id, position.x + 0.5, position.y, position.z + 0.5,
                NAV_SPEED, NAV_ARRIVAL_RADIUS, NAV_TIMEOUT_TICKS);
            if (operationSucceeded(result)) {
                if (state) state.navIssued = true;
                log('sending ' + id + ' home to ' + home.name);
            } else if (result !== null && result !== undefined) {
                warnOnce('goto-' + result.code,
                    'cannot send ' + id + ' home: ' + result.code + ' ' + result.message);
            }
        } catch (error) {
            warnOnce('goto-throw', 'go-home failed for ' + id + ': ' + error);
        }
        if (state) state.nextRetryTick = tick + NAV_RETRY_TICKS;
    }

    // Sends the NPC home once at nightfall, then again whenever it drifts back
    // outside the home bounds, until dawn clears the per-night state.
    function runSchedule(entity, id, tick) {
        if (id === '') return;
        // Story task mode owns the actor between child FSMs and through rollback.
        // Forget stale scheduler bookkeeping without stopping the owner's navigation.
        var shared = typeof global !== 'undefined' ? global : globalThis;
        if ((shared.cchatStoryTaskLeases && shared.cchatStoryTaskLeases[id]) ||
                (shared.cchatDirectorRuntime && shared.cchatDirectorRuntime.owns && shared.cchatDirectorRuntime.owns(id)) ||
                (shared.cchatSingletonTransit && shared.cchatSingletonTransit.holds(id))) {
            delete nightState[id];
            return;
        }
        // Adventure mode owns Reimu's movement and eventual teleport home.
        // The generic night schedule must not start a competing goto task.
        if (entityType(entity) === REIMU_ENTITY_ID && (!hasShrineHome(entity) || isReimuAdventureMode(entity))) {
            releaseNavigation(id, nightState[id]);
            delete nightState[id];
            return;
        }
        var level = entity.level;
        var time = dayTimeOf(level);
        if (time < 0) return;

        var dayTime = time % 24000;
        if (dayTime < NIGHT_START || dayTime >= DAWN) {
            releaseNavigation(id, nightState[id]);
            delete nightState[id];
            return;
        }

        // 状态互斥防冲突: 若 NPC 处于就座/骑乘、等待或就座寻路中，尊重玩家意图，不强行发起夜间归家寻路
        var isRiding = (typeof entity.isPassenger === 'function' && entity.isPassenger()) || (entity.vehicle !== null && entity.vehicle !== undefined);
        var hasTags = entity.tags !== null && entity.tags !== undefined;
        var isWaiting = hasTags && entity.tags.contains('cchat_waiting');
        var isSeatingNav = hasTags && entity.tags.contains('cchat_seating_nav');
        if (isRiding || isWaiting || isSeatingNav) {
            releaseNavigation(id, nightState[id]);
            return;
        }

        var home = readHome(entity);
        if (home === null) return;
        if (home.dimension !== dimensionId(level)) return;

        var day = Math.floor(time / 24000);
        var state = nightState[id];
        if (!state || state.day !== day) {
            state = { day: day, nextRetryTick: -1, navIssued: false };
            nightState[id] = state;
        }

        // Inside the home bounds: leave any in-flight goal alone.  Cutting it
        // here is what made the NPC stop the moment it brushed the outer edge
        // of the bounding box and wander off outside; GotoPositionGoal ends
        // itself on arrival, which is the correct hand-back point.
        var position = homePosition(id, home);
        if (!isAwayFromHome(entity, home, position)) return;
        sendHome(id, home, position, tick, state);
    }

    // ---- scan ---------------------------------------------------------------

    function structureAnchorKey(dimension, anchor) {
        if (!anchor || anchor.hasBounds !== true) return dimension + '|unknown';
        return dimension + '|' + anchor.minX + ',' + anchor.minY + ',' + anchor.minZ
            + '|' + anchor.maxX + ',' + anchor.maxY + ',' + anchor.maxZ;
    }

    function diningHomeCenter(entity, dimension) {
        var home = readHome(entity);
        if (home !== null && home.structureId === SHRINE_STRUCTURE_ID
                && home.dimension === dimension && home.hasBounds === true) {
            return {
                x: home.x, y: home.y, z: home.z,
                key: 'home|' + home.minX + ',' + home.minY + ',' + home.minZ
                    + '|' + home.maxX + ',' + home.maxY + ',' + home.maxZ
            };
        }
        return {
            x: Number(entity.x), y: Number(entity.y), z: Number(entity.z),
            key: 'entity|' + Math.floor(Number(entity.x)) + ','
                + Math.floor(Number(entity.y)) + ',' + Math.floor(Number(entity.z))
        };
    }

    function mealDiscoveryWindow(level) {
        var time = -1;
        try { time = Number(level.getDayTime()); } catch (ignored) {}
        if (time < 0) return null;
        var local = time % 24000;
        var day = Math.floor(time / 24000);
        if (local >= 0 && local < 5000) return day + ':breakfast';
        if (local >= 6000 && local < 11000) return day + ':lunch';
        if (local >= 11500 && local < 17000) return day + ':dinner';
        return null;
    }

    function runInitialDiningDiscovery(entity, id, dimension) {
        if (diningInitialScanByNpc[id] || !hasShrineHome(entity)) return;
        diningInitialScanByNpc[id] = true;
        var center = diningHomeCenter(entity, dimension);
        ensureReimuKeyLocations(entity, id, dimension, center,
            DINING_SCAN_RADIUS_WIDE, 'spawn|' + center.key);
        log('initial dining scan for ' + id + ' radius=' + DINING_SCAN_RADIUS_WIDE);
    }

    function runMealDiningDiscovery(entity, id, dimension) {
        if (!hasShrineHome(entity)) return;
        var windowKey = mealDiscoveryWindow(entity.level);
        if (windowKey === null || diningMealScanByNpc[id] === windowKey) return;
        diningMealScanByNpc[id] = windowKey;
        var center = diningHomeCenter(entity, dimension);
        ensureReimuKeyLocations(entity, id, dimension, center,
            DINING_SCAN_RADIUS_WIDE, 'meal|' + windowKey + '|' + center.key);
        log('meal-time dining scan for ' + id + ' window=' + windowKey
            + ' radius=' + DINING_SCAN_RADIUS_WIDE);
    }

    function runDiscoveryFor(entity, id, dimension) {
        var found = null;
        var previousInside = insideByNpc[id];
        for (var s = 0; s < STRUCTURES.length; s++) {
            var entry = STRUCTURES[s];
            if (!validConfig(entry)) continue;
            var anchor = findStructureAnchor(entity, entry);
            if (anchor === null) continue;
            var placeName = rememberStructure(entity, id, dimension, entry, anchor);
            maybeAutoBindHome(entity, id, entry, anchor, dimension, placeName);
            if (entry.id === SHRINE_STRUCTURE_ID) {
                if (typeof global !== 'undefined' && globalThis.shrineBarrier && typeof globalThis.shrineBarrier.register === 'function') {
                    globalThis.shrineBarrier.register(dimension, anchor.x, anchor.y, anchor.z, anchor, 'shrine_structure');
                }
                var structureKey = structureAnchorKey(dimension, anchor);
                var enteringShrine = previousInside === undefined
                    || previousInside.entryId !== entry.id
                    || structureAnchorKey(previousInside.dimension, previousInside.anchor) !== structureKey;
                if (enteringShrine && diningStructureScanByNpc[id] !== structureKey && hasShrineHome(entity)) {
                    diningStructureScanByNpc[id] = structureKey;
                    ensureReimuKeyLocations(entity, id, dimension,
                        { x: entity.x, y: entity.y, z: entity.z },
                        DINING_SCAN_RADIUS_NEAR, 'inside|' + structureKey);
                    log('nearby dining scan for ' + id + ' radius=' + DINING_SCAN_RADIUS_NEAR);
                }
            }
            // Remember the first hit for the panel buttons; overlapping
            // structures are rare and the first is as good as any.
            if (found === null) {
                found = {
                    entryId: entry.id,
                    displayName: String(entry.displayName),
                    dimension: dimension,
                    anchor: anchor
                };
            }
        }
        if (found === null) {
            delete insideByNpc[id];
            delete diningStructureScanByNpc[id];
        }
        else insideByNpc[id] = found;
        if (readHome(entity) === null) recoverHomeFromPlaces(entity, id, dimension);
    }

    function scan(server, tick, runDiscovery, runScheduleStep) {
        var entities = server.getEntities();
        var handled = 0;
        for (var i = 0; i < entities.size() && handled < MAX_NPCS_PER_SCAN; i++) {
            var entity = entities.get(i);
            try {
                if (!isLivingCandidate(entity)) continue;
                var id = entityId(entity);
                if (!isAiNpc(id)) continue;
                handled++;
                if (runDiscovery) runDiscoveryFor(entity, id, dimensionId(entity.level));
                runInitialDiningDiscovery(entity, id, dimensionId(entity.level));
                if (runScheduleStep) runMealDiningDiscovery(entity, id, dimensionId(entity.level));
                if (runScheduleStep) runSchedule(entity, id, tick);
            } catch (error) {
                warnOnce('scan-' + error, 'entity scan failed: ' + error);
            }
        }
    }

    // ---- panel buttons ------------------------------------------------------
    // Manual override, because neither rule is safe to guess: a structure holds
    // several beds, and "which of the places I know is home" is a decision, not
    // something the world can be asked.

    function snapshotNpcId(json) {
        try {
            var parsed = JSON.parse(String(json));
            return String(parsed.npcId || '');
        } catch (error) {
            return '';
        }
    }

    function insideStructureFor(json) {
        var id = snapshotNpcId(json);
        return id === '' ? null : (insideByNpc[id] || null);
    }

    function alwaysAvailable() {
        return 'true';
    }

    function enabledWhenInsideStructure(json) {
        var id = snapshotNpcId(json);
        if (id === '') return 'false';
        var entity = findEntityById(id);
        return entity !== null ? 'true' : 'false';
    }

    function handleSetHome(json) {
        var id = snapshotNpcId(json);
        var entity = findEntityById(id);
        if (entity === null) return '我这会儿不在附近。';

        var inside = id === '' ? null : insideByNpc[id];
        var dim = dimensionId(entity.level);

        var anchor = null;
        var placeName = '';
        var entryId = '';

        if (inside !== null && inside !== undefined) {
            // NPC 身处已登记结构内：保留建筑边界包围盒限制活动范围
            var box = inside.anchor;
            anchor = {
                x: Math.floor(entity.x), y: Math.floor(entity.y), z: Math.floor(entity.z),
                hasBounds: box.hasBounds === true,
                minX: box.minX, minY: box.minY, minZ: box.minZ,
                maxX: box.maxX, maxY: box.maxY, maxZ: box.maxZ
            };
            placeName = inside.displayName + SUB_SEPARATOR + HOME_SUB_LABEL;
            entryId = inside.entryId;
        } else {
            // NPC 不在任何登记结构中（野外或自定义房屋）：以当前坐标创建自由家（无固定结构包围盒，半径活动）
            anchor = {
                x: Math.floor(entity.x), y: Math.floor(entity.y), z: Math.floor(entity.z),
                hasBounds: false
            };
            placeName = HOME_SUB_LABEL;
            entryId = '';
        }

        // Record it as a real place, not just a coordinate in the entity NBT.
        var remembered = false;
        try {
            remembered = CreatureChatEvents.rememberLocation(id, placeName, dim, anchor.x, anchor.y, anchor.z);
        } catch (eRem) {
            warning('CreatureChatEvents.rememberLocation error: ' + eRem);
        }
        if (!writeHome(entity, placeName, dim, anchor, entryId, true)) {
            return '记不住这里，出了点问题。';
        }
        log('home set by hand: ' + placeName + ' at ' + anchor.x + ',' + anchor.y + ',' + anchor.z
            + ' for ' + id);
        resumeAutoLocation(entity, placeName);
        entity.persistentData.remove(DISABLED_HOME_TAG);
        return '好，' + placeName + '就是我回家的地方了。';
    }

    function handleSetSubLocation(json) {
        var id = snapshotNpcId(json);
        if (id === '') return '出了点问题。';
        var label = '';
        try {
            label = String((JSON.parse(String(json)).input) || '').trim();
        } catch (error) {
            label = '';
        }
        if (label === '') return '要给这个地方起个名字。';

        var entity = findEntityById(id);
        if (entity === null) return '我这会儿不在附近。';
        var dimension = dimensionId(entity.level);
        if (dimension === '') return '出了点问题。';

        var inside = insideByNpc[id];
        var prefix = (inside === null || inside === undefined) ? '' : inside.displayName + SUB_SEPARATOR;
        var name = prefix + label;
        // The sub-location is the spot the NPC is standing on, not the
        // structure centre -- that is the point of marking a room by hand.
        var x = Math.floor(entity.x);
        var y = Math.floor(entity.y);
        var z = Math.floor(entity.z);
        if (!CreatureChatEvents.rememberLocation(id, name, dimension, x, y, z)) {
            return '记不住这里，出了点问题。';
        }
        log('sub-location ' + name + ' at ' + x + ',' + y + ',' + z + ' for ' + id);
        resumeAutoLocation(entity, name);
        return '记住了,这里是' + name + '。';
    }

    function registerPanelButton(id, label, handler, availability, enabledWhen,
            usageHint, disabledHint, placeholder) {
        try {
            var result = CreatureChatEvents.registerCustomInteraction(
                id, label, handler, availability, enabledWhen,
                usageHint, disabledHint, placeholder);
            if (!operationSucceeded(result)) {
                warning('cannot register panel button ' + id + ': '
                    + (result === null ? 'no result' : result.code + ' ' + result.message));
            }
        } catch (error) {
            warning('cannot register panel button ' + id + ': ' + error);
        }
    }

    registerPanelButton('cchat_structure:set_home', '设为家',
        handleSetHome, alwaysAvailable, enabledWhenInsideStructure,
        '把当前所在的建筑设为这个 NPC 的家',
        '需要这个 NPC 存在于附近', '');

    registerPanelButton('cchat_structure:set_sub_location', '设为次级地点',
        handleSetSubLocation, alwaysAvailable, null,
        '在当前站立位置记一个子地点,例如卧室', '', '例如:卧室');

    // ---- tick ---------------------------------------------------------------

    ServerEvents.tick(function (event) {
        currentServer = event.server;
        var tick = Number(event.server.getTickCount());
        if (tick < lastServerTick) {
            insideByNpc = {};
            nightState = {};
            warnedOnce = {};
            floorCache = {};
            diningCache = {};
            diningRecordedByNpc = {};
            diningStructureScanByNpc = {};
            diningInitialScanByNpc = {};
            diningMealScanByNpc = {};
        }
        lastServerTick = tick;

        var runDiscovery = tick % SCAN_INTERVAL_TICKS === 0;
        var runScheduleStep = tick % SCHEDULE_INTERVAL_TICKS === 0;
        if (!runDiscovery && !runScheduleStep) return;
        scan(event.server, tick, runDiscovery, runScheduleStep);
    });

    if (typeof EntityEvents !== 'undefined') {
        EntityEvents.spawned(function (event) {
            try {
                var entity = event.entity;
                if (!entity && typeof event.getEntity === 'function') entity = event.getEntity();
                if (!entity || !isLivingCandidate(entity)) return;
                var id = entityId(entity);
                if (!isAiNpc(id) || entityType(entity) !== REIMU_ENTITY_ID) return;
                runInitialDiningDiscovery(entity, id, dimensionId(entity.level));
            } catch (error) {
                warnOnce('spawn-dining', 'initial dining scan on spawn failed: ' + error);
            }
        });
    }

    // The place registry remains authoritative. Persist only the user's opt-out
    // from this script's auto-discovery, not a second set of place coordinates.
    function autoLocationDisabled(entity, name) {
        return entity.persistentData.getCompound(DISABLED_LOCATIONS_TAG).contains(String(name).trim().toLowerCase());
    }

    function disabledAutoLocations(entity) {
        var result = [];
        var keys = entity.persistentData.getCompound(DISABLED_LOCATIONS_TAG).getAllKeys().iterator();
        while (keys.hasNext()) result.push(String(keys.next()));
        return result.sort();
    }

    function pauseAutoLocation(entity, name) {
        name = String(name).trim().toLowerCase();
        var root = entity.persistentData;
        var disabled = root.getCompound(DISABLED_LOCATIONS_TAG);
        disabled.putBoolean(name, true);
        root.put(DISABLED_LOCATIONS_TAG, disabled);
        var id = entityId(entity);
        if (root.contains(HOME_TAG) && String(root.getCompound(HOME_TAG).getString('name')).trim().toLowerCase() === name) {
            root.putString(DISABLED_HOME_TAG, name);
            root.remove(HOME_TAG);
            releaseNavigation(id, nightState[id]);
            delete nightState[id];
        }
        if (name === KITCHEN_LOCATION_NAME) {
            root.remove('cchat_kitchen_pot_x');
            root.remove('cchat_kitchen_pot_y');
            root.remove('cchat_kitchen_pot_z');
        }
    }

    function resumeAutoLocation(entity, name) {
        name = String(name).trim().toLowerCase();
        var root = entity.persistentData;
        var disabled = root.getCompound(DISABLED_LOCATIONS_TAG);
        disabled.remove(name);
        root.put(DISABLED_LOCATIONS_TAG, disabled);
        if (String(root.getString(DISABLED_HOME_TAG)) === name) root.remove(DISABLED_HOME_TAG);
        var id = entityId(entity);
        delete diningRecordedByNpc[id];
        delete bedroomRecordedByNpc[id];
        delete donationRecordedByNpc[id];
        delete kitchenRecordedByNpc[id];
        delete diningInitialScanByNpc[id];
        delete diningMealScanByNpc[id];
    }

    if (typeof global !== 'undefined') {
        globalThis.reimuLocationHelper = {
            getHome: readHome,
            hasShrineHome: hasShrineHome,
            getDisabledAutoLocations: disabledAutoLocations,
            pauseAutoLocation: pauseAutoLocation,
            resumeAutoLocation: resumeAutoLocation,
            isBedroomFurnitureAt: isBedroomFurnitureAt,
            isDiningFurnitureAt: isDiningFurnitureAt,
            refreshDiningLocation: function(entity) {
                if (!entity) return null;
                var id = entityId(entity);
                var dim = dimensionId(entity.level);
                var center = diningHomeCenter(entity, dim);
                diningCache = {};
                delete diningRecordedByNpc[id];
                try { CreatureChatEvents.removeLocation(id, DINING_LOCATION_NAME); } catch (e) {}
                ensureReimuDiningLocation(entity, id, dim, center, DINING_SCAN_RADIUS_WIDE, 'rebind|' + Date.now());
                try {
                    var loc = CreatureChatEvents.getLocation(id, DINING_LOCATION_NAME);
                    if (loc && loc.length >= 3) return { x: loc[0], y: loc[1], z: loc[2] };
                } catch (e2) {}
                return null;
            },
            refreshBedroomLocation: function(entity) {
                if (!entity) return null;
                var id = entityId(entity);
                var dim = dimensionId(entity.level);
                var center = diningHomeCenter(entity, dim);
                // Clear bedroom cache for this region to force re-scan
                bedroomCache = {};
                delete bedroomRecordedByNpc[id];
                try { CreatureChatEvents.removeLocation(id, BEDROOM_LOCATION_NAME); } catch (e) {}
                ensureReimuBedroomLocation(entity, id, dim, center, DINING_SCAN_RADIUS_WIDE, 'rebind|' + Date.now());
                try {
                    var loc = CreatureChatEvents.getLocation(id, BEDROOM_LOCATION_NAME);
                    if (loc && loc.length >= 3) return { x: loc[0], y: loc[1], z: loc[2] };
                } catch (e2) {}
                return null;
            }
        };
    }

    log('loaded; structures=' + STRUCTURES.length
        + ', homeTypes=' + Object.keys(HOME_STRUCTURE_BY_TYPE).length
        + ', night=' + NIGHT_START + '..' + DAWN);
})(typeof global !== 'undefined' ? global : globalThis);
