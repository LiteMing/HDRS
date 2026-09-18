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
(function () {
    // The displayName is intentionally the final player-facing text.  Add a
    // new entry here only after checking the structure id in the installed mod.
    var STRUCTURES = [
        { id: 'youkaishomecoming:cirno_nest', displayName: '琪露诺巢穴' },
        { id: 'youkaishomecoming:hakurei_shrine', displayName: '博丽神社' },
        { id: 'youkaishomecoming:youkai_nest', displayName: '妖怪巢穴' }
    ];

    // entity type -> the structure that entity may call home.  An unlisted
    // entity type never auto-binds; a player can still set its home by hand.
    var HOME_STRUCTURE_BY_TYPE = {
        'youkaishomecoming:cirno': 'youkaishomecoming:cirno_nest',
        'youkaishomecoming:rumia': 'youkaishomecoming:youkai_nest',
        'youkaishomecoming:shrine_maiden': 'youkaishomecoming:hakurei_shrine'
    };

    var SCAN_INTERVAL_TICKS = 20;
    var SCHEDULE_INTERVAL_TICKS = 40;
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
    var SUB_SEPARATOR = '/';
    // Sub-location name for a hand-placed home point.  Setting a home by hand
    // creates a REAL place under this name rather than a hidden coordinate, so
    // the panel can show, rename and delete it like any other place.
    var HOME_SUB_LABEL = '归家点';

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
        return new ResourceLocation(String(entry.id));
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

    // Entity-type agnostic NPC test: an entity is in scope once CreatureChat
    // holds chat data for it.  This is also what makes the write durable --
    // ChatDataManager.loadChatData purges status-NONE entries, so a place
    // recorded against a plain mob would be orphaned on the next world load.
    function isAiNpc(id) {
        if (id === '') return false;
        try {
            var status = String(CreatureChatEvents.getEntityChatStatus(id));
            return status !== '' && status !== 'NONE';
        } catch (error) {
            return false;
        }
    }

    function findEntityById(id) {
        if (currentServer === null || id === '') return null;
        try {
            var entities = currentServer.getEntities();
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
            if (name === '') return null;
            return {
                name: name,
                dimension: String(tag.getString('dimension')),
                x: tag.getInt('x'), y: tag.getInt('y'), z: tag.getInt('z'),
                hasBounds: tag.getBoolean('hasBounds'),
                minX: tag.getInt('minX'), minY: tag.getInt('minY'), minZ: tag.getInt('minZ'),
                maxX: tag.getInt('maxX'), maxY: tag.getInt('maxY'), maxZ: tag.getInt('maxZ'),
                structureId: String(tag.getString('structureId')),
                manual: tag.getBoolean('manual')
            };
        } catch (error) {
            warnOnce('read-home', 'cannot read the stored home: ' + error);
            return null;
        }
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
    function rememberStructure(id, dimension, entry, anchor) {
        if (id === '' || dimension === '') return '';

        var plainName = String(entry.displayName);
        var exactName = plainName + coordinateSuffix(anchor);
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
        var structureId = HOME_STRUCTURE_BY_TYPE[entityType(entity)];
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
            if (name !== displayName && name.indexOf(displayName + '@') !== 0) continue;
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

    function runDiscoveryFor(entity, id, dimension) {
        var found = null;
        for (var s = 0; s < STRUCTURES.length; s++) {
            var entry = STRUCTURES[s];
            if (!validConfig(entry)) continue;
            var anchor = findStructureAnchor(entity, entry);
            if (anchor === null) continue;
            var placeName = rememberStructure(id, dimension, entry, anchor);
            maybeAutoBindHome(entity, id, entry, anchor, dimension, placeName);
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
        if (found === null) delete insideByNpc[id];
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
        return insideStructureFor(json) === null ? 'false' : 'true';
    }

    function handleSetHome(json) {
        var id = snapshotNpcId(json);
        var inside = id === '' ? null : insideByNpc[id];
        if (inside === null || inside === undefined) return '我现在不在任何已登记的建筑里。';
        var entity = findEntityById(id);
        if (entity === null) return '我这会儿不在附近。';

        // Where the NPC is actually standing, not the computed anchor: this is
        // the authoritative override for when the floor probe picks the wrong
        // storey, so it has to be a spot the NPC is provably able to occupy.
        // The structure bounds still define the roaming range.
        var box = inside.anchor;
        var anchor = {
            x: Math.floor(entity.x), y: Math.floor(entity.y), z: Math.floor(entity.z),
            hasBounds: box.hasBounds === true,
            minX: box.minX, minY: box.minY, minZ: box.minZ,
            maxX: box.maxX, maxY: box.maxY, maxZ: box.maxZ
        };

        // Record it as a real place, not just a coordinate in the entity NBT.
        // Otherwise the point the NPC actually walks to is invisible to the
        // place system -- unlistable, unrenameable, undeletable.
        var placeName = inside.displayName + SUB_SEPARATOR + HOME_SUB_LABEL;
        if (!CreatureChatEvents.rememberLocation(
                id, placeName, inside.dimension, anchor.x, anchor.y, anchor.z)) {
            return '记不住这里，出了点问题。';
        }
        if (!writeHome(entity, placeName, inside.dimension, anchor, inside.entryId, true)) {
            return '记不住这里，出了点问题。';
        }
        log('home set by hand: ' + placeName + ' at ' + anchor.x + ',' + anchor.y + ',' + anchor.z
            + ' for ' + id);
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
        '需要这个 NPC 正站在已登记的建筑里', '');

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
        }
        lastServerTick = tick;

        var runDiscovery = tick % SCAN_INTERVAL_TICKS === 0;
        var runScheduleStep = tick % SCHEDULE_INTERVAL_TICKS === 0;
        if (!runDiscovery && !runScheduleStep) return;
        scan(event.server, tick, runDiscovery, runScheduleStep);
    });

    log('loaded; structures=' + STRUCTURES.length
        + ', homeTypes=' + Object.keys(HOME_STRUCTURE_BY_TYPE).length
        + ', night=' + NIGHT_START + '..' + DAWN);
})();
