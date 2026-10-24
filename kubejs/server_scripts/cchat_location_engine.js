// priority: 108
// SPDX-License-Identifier: AGPL-3.0-or-later
// Generic, bounded form of scanNearBlock / resolveSafeStandPos. The host owns
// Minecraft block access; neither NPC identities nor block IDs live here.
(function (root) {
    function createSearch(origin, params) {
        if (!origin || ![origin.x, origin.y, origin.z].every(Number.isFinite) || !origin.dimension)
            throw new Error('Invalid search origin');
        if (!/^[a-z0-9_.-]+:[a-z0-9_./-]+$/.test(params.block_id || '')) throw new Error('Invalid block ResourceLocation');
        if (!Number.isInteger(params.radius) || params.radius < 1 || params.radius > 32 ||
            !Number.isInteger(params.min_y) || !Number.isInteger(params.max_y) ||
            params.min_y < -32 || params.max_y > 32 || params.min_y > params.max_y)
            throw new Error('Invalid bounded block search');
        var x = Math.floor(origin.x), y = Math.floor(origin.y), z = Math.floor(origin.z);
        return { origin: origin, block_id: params.block_id, minX: x - params.radius, maxX: x + params.radius,
            minY: y + params.min_y, maxY: y + params.max_y, minZ: z - params.radius, maxZ: z + params.radius,
            x: x - params.radius, y: y + params.min_y, z: z - params.radius,
            checked: 0, matched: 0, unavailable: 0, unsafe: 0, done: false, best: null, bestDistance: Infinity };
    }
    function advance(search, readBlock, standPosition) {
        // Execution budget, not a role balance value. No synchronous whole-cube scan.
        for (var n = 0; n < 512 && !search.done; n++) {
            var block = { x: search.x, y: search.y, z: search.z, dimension: search.origin.dimension };
            var id = readBlock(block);
            if (id == null) search.unavailable++;
            if (id === search.block_id) {
                search.matched++;
                var stand = standPosition(block);
                if (stand) {
                    var distance = Math.pow(stand.x - search.origin.x, 2) + Math.pow(stand.y - search.origin.y, 2) + Math.pow(stand.z - search.origin.z, 2);
                    if (distance < search.bestDistance) {
                        search.bestDistance = distance;
                        search.best = { x: stand.x, y: stand.y, z: stand.z, dimension: block.dimension,
                            block_id: search.block_id, block: { x: block.x, y: block.y, z: block.z } };
                    }
                } else search.unsafe++;
            }
            search.checked++;
            if (++search.z > search.maxZ) {
                search.z = search.minZ;
                if (++search.y > search.maxY) { search.y = search.minY; if (++search.x > search.maxX) search.done = true; }
            }
        }
        return { done: search.done, checked: search.checked, matched: search.matched, unavailable: search.unavailable, unsafe: search.unsafe,
            position: search.done ? search.best : null };
    }
    root.CchatLocationEngine = { createSearch: createSearch, advance: advance };
})(typeof global !== 'undefined' ? global : globalThis);
