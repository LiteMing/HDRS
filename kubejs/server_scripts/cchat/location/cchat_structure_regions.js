// priority: 110
// SPDX-License-Identifier: AGPL-3.0-or-later
// StructureStart's generated, rotated, assembled block box is authoritative.
(function (root) {
    function box(anchor) {
        if (!anchor || anchor.hasBounds !== true) throw new Error('STRUCTURE_BOUNDS_UNAVAILABLE');
        var values = [anchor.minX, anchor.minY, anchor.minZ, anchor.maxX, anchor.maxY, anchor.maxZ];
        if (values.some(function (v) { return !Number.isInteger(v); }) || anchor.minX > anchor.maxX || anchor.minY > anchor.maxY || anchor.minZ > anchor.maxZ)
            throw new Error('INVALID_STRUCTURE_BOUNDS');
        return { minX: anchor.minX, minY: anchor.minY, minZ: anchor.minZ, maxX: anchor.maxX + 1, maxY: anchor.maxY + 1, maxZ: anchor.maxZ + 1 };
    }
    function contains(b, x, y, z) { return x >= b.minX && x < b.maxX && y >= b.minY && y < b.maxY && z >= b.minZ && z < b.maxZ; }
    function regionId(structureId, dimension, anchor) {
        var b = box(anchor);
        return 'cchat:structure_region/' + dimension.replace(':', '/') + '/' + structureId.replace(':', '/') + '/' +
            [b.minX, b.minY, b.minZ].map(function (v) { return v < 0 ? 'n' + Math.abs(v) : String(v); }).join('_');
    }
    function sync(api, entity, npcId, dimension, entry, anchor) {
        var b = box(anchor), id = regionId(entry.id, dimension, anchor), region = api.get(id);
        if (region && (!region.isRegion() || String(region.sourceRef()) !== entry.id)) throw new Error('STRUCTURE_REGION_ID_CONFLICT');
        var known = api.known(npcId), base = String(entry.displayName);
        function ownedPoint(p) { return p.isPosition() && String(p.dimension()) === dimension
            && String(p.ownerNpcId()) === npcId && !String(p.ownerPlayerId()) && (!String(p.regionId()) || String(p.regionId()) === id); }
        var roots = known.filter(function (p) {
            var name = String(p.name());
            return ownedPoint(p) && (name === base || name.indexOf(base + '@') === 0 && name.indexOf('/') < 0)
                && contains(b, p.x(), p.y(), p.z());
        });
        var regionName = region ? String(region.name()) : base;
        if (!region && api.all().some(function (p) { return p.isRegion() && String(p.name()) === base && String(p.placeIdString()) !== id; }))
            regionName = base + '@' + anchor.x + ',' + anchor.y + ',' + anchor.z;
        if (!region) { region = api.makeRegion(id, regionName, dimension, b, entry.id); api.upsert(region); }
        else {
            var previous = region.bounds();
            if (['minX', 'minY', 'minZ', 'maxX', 'maxY', 'maxZ'].some(function (key) { return Number(previous[key]()) !== b[key]; })) {
                region.setBounds(api.makeBounds(b)); api.upsert(region);
            }
        }
        if (!known.some(function (p) { return String(p.placeIdString()) === id; })) api.grant(id, npcId);
        var entryName = '';
        roots.forEach(function (point) {
            var oldName = String(point.name()), name = oldName + '/入口';
            if (known.some(function (p) { return p.isPosition() && String(p.name()) === name && String(p.placeIdString()) !== String(point.placeIdString()); }))
                throw new Error('STRUCTURE_ENTRY_NAME_CONFLICT:' + name);
            api.parent(String(point.placeIdString()), id); api.rename(String(point.placeIdString()), name);
            var home = entity.persistentData.getCompound('cchat_structure_home');
            if (String(home.getString('name')) === oldName && String(home.getString('dimension')) === dimension
                && contains(b, home.getInt('x'), home.getInt('y'), home.getInt('z'))) home.putString('name', name);
            if (!entryName) entryName = name;
        });
        known = api.known(npcId);
        known.forEach(function (point) {
            var name = String(point.name());
            if (!ownedPoint(point) || name.indexOf(base + '/') !== 0 && name.indexOf(base + '@') !== 0
                || !contains(b, point.x(), point.y(), point.z())) return;
            api.parent(String(point.placeIdString()), id);
            if (!entryName && name.endsWith('/入口')) entryName = name;
        });
        if (!entryName && contains(b, anchor.x, anchor.y, anchor.z)) {
            entryName = regionName + '/入口';
            if (known.some(function (p) { return p.isPosition() && String(p.name()) === entryName; })) throw new Error('STRUCTURE_ENTRY_NAME_CONFLICT:' + entryName);
            api.remember(npcId, entryName, dimension, anchor.x, anchor.y, anchor.z);
            var point = api.known(npcId).filter(function (p) { return ownedPoint(p) && String(p.name()) === entryName; })[0];
            if (!point) throw new Error('STRUCTURE_ENTRY_NOT_SAVED');
            api.parent(String(point.placeIdString()), id);
        }
        return { region_id: id, entry_name: entryName };
    }
    root.CchatStructureRegionContract = { box: box, contains: contains, regionId: regionId, sync: sync };
    if (typeof Java === 'undefined') return;
    var api, C, Place, Id, Bounds, Scope, Visibility;
    function result(r) { if (!r.isSuccess()) throw new Error(String(r.getCode()) + ':' + String(r.getMessage())); }
    function list(values) { var out = []; for (var value of values) out.push(value); return out; }
    function bounds(b) { return new Bounds(b.minX, b.minY, b.minZ, b.maxX, b.maxY, b.maxZ); }
    try {
        C = Java.loadClass('com.owlmaddie.events.KubeJSEventHelper');
        if (typeof C.upsertPlace !== 'function' || typeof C.setPlaceRegion !== 'function') return;
        Place = Java.loadClass('com.owlmaddie.place.PlaceRecord'); Id = Java.loadClass('com.owlmaddie.place.PlaceId');
        Bounds = Java.loadClass('com.owlmaddie.place.RegionBounds'); Scope = Java.loadClass('com.owlmaddie.place.PlaceScope'); Visibility = Java.loadClass('com.owlmaddie.place.PlaceVisibility');
        api = { get: function (id) { return C.getPlaceForAuthoring(id); }, all: function () { return list(C.listPlacesForAuthoring()); },
            known: function (npc) { return list(C.getKnownPlaces(npc, '')); }, makeBounds: bounds,
            makeRegion: function (id, name, dim, b, ref) { return Place.region(Id.parse(id), name, dim, bounds(b), Scope.WORLD_PUBLIC, Visibility.WORLD, '', '', 'kubejs_structure', ref); },
            upsert: function (p) { result(C.upsertPlace(p)); }, grant: function (id, npc) { result(C.grantPlaceToNpc(id, npc)); },
            parent: function (id, parent) { var p = C.getPlaceForAuthoring(id); if (String(p.regionId()) !== parent) result(C.setPlaceRegion(id, parent)); },
            rename: function (id, name) { result(C.renamePlace(id, name)); },
            remember: function (npc, name, dim, x, y, z) { if (!C.rememberLocation(npc, name, dim, x, y, z)) throw new Error('STRUCTURE_ENTRY_WRITE_FAILED'); } };
    } catch (unavailable) { console.warn('[cchat regions] adapter unavailable: ' + unavailable); return; }
    root.cchatStructureRegions = { sync: function (entity, npc, dimension, entry, anchor) { return sync(api, entity, npc, dimension, entry, anchor); } };
})(typeof global !== 'undefined' ? global : globalThis);
