// Shortest paths over a model's skin samples (battle_damage_surface.json "skin": x, y, z, nx, ny, nz, _ per
// sample), shared by the server (authoritative bandage wraps) and the client (their live preview), so both draw
// the same band. Samples link within REACH when each lies near the other's tangent plane: a limb resting against
// the torso, or skin across a clothed gap, stays apart. Plain arrays only (KubeJS Rhino).
;(function () {
    var REACH = 0.45, SLAB = 0.15, BEND = 0.35
    function key(x, y, z) { return x + ',' + y + ',' + z }

    // {flat, n, links: per sample [neighbour, length, ...], island: per sample component id}
    function graph(flat) {
        var n = Math.floor(flat.length / 7), grid = Object.create(null), links = new Array(n), island = new Array(n)
        var i, j, k, a
        for (i = 0; i < n; i++) {
            links[i] = []
            var cell = key(Math.floor(flat[i * 7] / REACH), Math.floor(flat[i * 7 + 1] / REACH), Math.floor(flat[i * 7 + 2] / REACH))
            ;(grid[cell] || (grid[cell] = [])).push(i)
        }
        for (i = 0; i < n; i++) {
            var cx = Math.floor(flat[i * 7] / REACH), cy = Math.floor(flat[i * 7 + 1] / REACH), cz = Math.floor(flat[i * 7 + 2] / REACH)
            for (var dx = -1; dx <= 1; dx++) for (var dy = -1; dy <= 1; dy++) for (var dz = -1; dz <= 1; dz++) {
                var list = grid[key(cx + dx, cy + dy, cz + dz)]
                if (!list) continue
                for (k = 0; k < list.length; k++) {
                    j = list[k]
                    if (j <= i) continue
                    var vx = flat[j * 7] - flat[i * 7], vy = flat[j * 7 + 1] - flat[i * 7 + 1], vz = flat[j * 7 + 2] - flat[i * 7 + 2]
                    var length = Math.sqrt(vx * vx + vy * vy + vz * vz)
                    if (length >= REACH) continue
                    var offI = Math.abs(vx * flat[i * 7 + 3] + vy * flat[i * 7 + 4] + vz * flat[i * 7 + 5])
                    var offJ = Math.abs(vx * flat[j * 7 + 3] + vy * flat[j * 7 + 4] + vz * flat[j * 7 + 5])
                    var facing = flat[i * 7 + 3] * flat[j * 7 + 3] + flat[i * 7 + 4] * flat[j * 7 + 4] + flat[i * 7 + 5] * flat[j * 7 + 5]
                    if (offI > SLAB + BEND * length || offJ > SLAB + BEND * length || facing < 0) continue
                    links[i].push(j, length)
                    links[j].push(i, length)
                }
            }
        }
        var count = 0, stack = []
        for (i = 0; i < n; i++) {
            if (island[i] !== undefined) continue
            island[i] = count
            stack.push(i)
            while (stack.length) {
                var at = stack.pop(), out = links[at]
                for (a = 0; a < out.length; a += 2) if (island[out[a]] === undefined) { island[out[a]] = count; stack.push(out[a]) }
            }
            count++
        }
        return {flat: flat, n: n, links: links, island: island}
    }

    function nearest(g, p) {
        var best = -1, least = Infinity, f = g.flat
        for (var i = 0; i < g.n; i++) {
            var dx = f[i * 7] - p[0], dy = f[i * 7 + 1] - p[1], dz = f[i * 7 + 2] - p[2], d = dx * dx + dy * dy + dz * dz
            if (d < least) { least = d; best = i }
        }
        return best < 0 ? null : {index: best, distance: Math.sqrt(least)}
    }

    // Distances and predecessors from one sample to every sample of its island (binary-heap Dijkstra).
    function field(g, start) {
        var dist = new Array(g.n), prev = new Array(g.n), heap = [], i
        for (i = 0; i < g.n; i++) { dist[i] = Infinity; prev[i] = -1 }
        dist[start] = 0
        heap.push(0, start)
        while (heap.length) {
            var d = heap[0], u = heap[1], lastD = heap[heap.length - 2], lastU = heap[heap.length - 1]
            heap.length -= 2
            if (heap.length) {
                var at = 0, size = heap.length / 2
                while (true) {
                    var child = at * 2 + 1
                    if (child >= size) break
                    if (child + 1 < size && heap[(child + 1) * 2] < heap[child * 2]) child++
                    if (heap[child * 2] >= lastD) break
                    heap[at * 2] = heap[child * 2]; heap[at * 2 + 1] = heap[child * 2 + 1]
                    at = child
                }
                heap[at * 2] = lastD; heap[at * 2 + 1] = lastU
            }
            if (d > dist[u]) continue
            var out = g.links[u]
            for (i = 0; i < out.length; i += 2) {
                var v = out[i], next = d + out[i + 1]
                if (next >= dist[v]) continue
                dist[v] = next
                prev[v] = u
                var pos = heap.length / 2
                heap.push(next, v)
                while (pos > 0) {
                    var parent = (pos - 1) >> 1
                    if (heap[parent * 2] <= next) break
                    heap[pos * 2] = heap[parent * 2]; heap[pos * 2 + 1] = heap[parent * 2 + 1]
                    pos = parent
                }
                heap[pos * 2] = next; heap[pos * 2 + 1] = v
            }
        }
        return {start: start, dist: dist, prev: prev}
    }

    // p moved onto the tangent plane of its nearest sample, with that sample's normal.
    function onSkin(g, p) {
        var hit = nearest(g, p), f = g.flat, k = hit.index * 7
        var n = [f[k + 3], f[k + 4], f[k + 5]], length = Math.sqrt(n[0] * n[0] + n[1] * n[1] + n[2] * n[2]) || 1
        n = [n[0] / length, n[1] / length, n[2] / length]
        var off = (p[0] - f[k]) * n[0] + (p[1] - f[k + 1]) * n[1] + (p[2] - f[k + 2]) * n[2]
        return {point: [p[0] - n[0] * off, p[1] - n[1] * off, p[2] - n[2] * off], normal: n}
    }

    function arc(points) {
        var total = 0
        for (var i = 1; i < points.length; i++) {
            var dx = points[i][0] - points[i - 1][0], dy = points[i][1] - points[i - 1][1], dz = points[i][2] - points[i - 1][2]
            total += Math.sqrt(dx * dx + dy * dy + dz * dz)
        }
        return total
    }

    // Points every `step` along the polyline (both ends kept), at most `limit` long.
    function resample(points, count, limit) {
        var total = Math.min(arc(points), limit), out = [points[0].slice()], walked = 0, seg = 1, segStart = 0
        var segLength = 0
        for (var s = 1; s < count; s++) {
            var want = total * s / (count - 1)
            while (seg < points.length) {
                var ax = points[seg - 1], bx = points[seg]
                segLength = Math.sqrt((bx[0] - ax[0]) * (bx[0] - ax[0]) + (bx[1] - ax[1]) * (bx[1] - ax[1]) + (bx[2] - ax[2]) * (bx[2] - ax[2]))
                if (segStart + segLength >= want - 1e-9 || seg === points.length - 1) break
                segStart += segLength
                seg++
            }
            var a = points[seg - 1], b = points[seg], t = segLength > 1e-9 ? Math.max(0, Math.min(1, (want - segStart) / segLength)) : 1
            out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t])
            walked = want
        }
        return out
    }

    /**
     * The band from `from` (whose field this is) to `to` along the skin: {points, normals (flat x, y, z), length}
     * with 2-32 points, smoothed onto the skin, at most maxLength long; null when the two points lie on separate
     * skin islands.
     */
    function trace(g, fieldFrom, from, to, maxLength) {
        var end = nearest(g, to)
        if (!end || g.island[end.index] !== g.island[fieldFrom.start] || !isFinite(fieldFrom.dist[end.index])) return null
        var chain = [], at = end.index, f = g.flat
        while (at >= 0) { chain.push(at); at = fieldFrom.prev[at] }
        chain.reverse()
        var start = onSkin(g, from).point, finish = onSkin(g, to).point, raw = [start]
        for (var i = 0; i < chain.length; i++) {
            var p = [f[chain[i] * 7], f[chain[i] * 7 + 1], f[chain[i] * 7 + 2]]
            // Sample points close to an end would fold the band back on itself.
            var toStart = Math.sqrt((p[0] - start[0]) * (p[0] - start[0]) + (p[1] - start[1]) * (p[1] - start[1]) + (p[2] - start[2]) * (p[2] - start[2]))
            var toEnd = Math.sqrt((p[0] - finish[0]) * (p[0] - finish[0]) + (p[1] - finish[1]) * (p[1] - finish[1]) + (p[2] - finish[2]) * (p[2] - finish[2]))
            if (toStart > 0.15 && toEnd > 0.15) raw.push(p)
        }
        raw.push(finish)
        var limit = isFinite(maxLength) && maxLength > 0 ? maxLength : Infinity
        var length = Math.min(arc(raw), limit)
        if (!(length > 1e-3)) return null
        var count = Math.max(2, Math.min(32, Math.ceil(length / 0.3) + 1))
        var points = resample(raw, count, limit)
        // Two passes of Laplacian smoothing, each followed by a step back onto the skin; ends stay put.
        for (var pass = 0; pass < 2; pass++) {
            var smooth = points.map(function (q) { return q.slice() })
            for (var m = 1; m + 1 < points.length; m++)
                for (var axis = 0; axis < 3; axis++)
                    smooth[m][axis] = points[m][axis] * 0.5 + (points[m - 1][axis] + points[m + 1][axis]) * 0.25
            for (var q = 1; q + 1 < smooth.length; q++) smooth[q] = onSkin(g, smooth[q]).point
            points = smooth
        }
        var flatPoints = [], normals = []
        points.forEach(function (point) {
            var placed = onSkin(g, point)
            flatPoints.push(point[0], point[1], point[2])
            normals.push(placed.normal[0], placed.normal[1], placed.normal[2])
        })
        return {points: flatPoints, normals: normals, length: arc(points)}
    }

    // Shortest distance from p to the polyline (flat points), and the arc length there.
    function distanceTo(points, p) {
        var best = Infinity
        for (var i = 0; i + 5 < points.length; i += 3) {
            var ax = points[i], ay = points[i + 1], az = points[i + 2]
            var bx = points[i + 3] - ax, by = points[i + 4] - ay, bz = points[i + 5] - az
            var l2 = bx * bx + by * by + bz * bz
            var t = l2 > 1e-12 ? Math.max(0, Math.min(1, ((p[0] - ax) * bx + (p[1] - ay) * by + (p[2] - az) * bz) / l2)) : 0
            var dx = p[0] - (ax + bx * t), dy = p[1] - (ay + by * t), dz = p[2] - (az + bz * t)
            best = Math.min(best, Math.sqrt(dx * dx + dy * dy + dz * dz))
        }
        return best
    }

    // The MmdSkin strip decal (style 6) of a bandage band, from battle_damage.json wounds.bandage; the server's
    // wraps and the client's preview both use it. bandage.fillGaps (rest units squared, 0 = off) asks MmdSkin 0.9.59+
    // to cover the small patches of skin the wraps enclose but miss (between toes, on the side of the instep) in the
    // wraps' look; older MmdSkin ignores it.
    function bandageStrip(bandage, material, band, halfWidth, seed, opacity) {
        var decal = {material: material, style: 6, points: band.points, pointNormals: band.normals, halfWidth: halfWidth,
            rgb: (Number(bandage.rgb) & 0xffffff) || 0xffffff, opacity: opacity, seed: (seed * 7919) | 0,
            relief: isFinite(Number(bandage.relief)) && bandage.relief !== null ? Math.max(0, Math.min(4, Number(bandage.relief))) : 1}
        if (typeof bandage.texture === 'string' && bandage.texture) {
            decal.texture = bandage.texture
            decal.uv = Array.isArray(bandage.uv) && bandage.uv.length === 4 ? bandage.uv : [0, 0, 1, 1]
        }
        var fill = Number(bandage.fillGaps)
        if (bandage.fillGaps !== null && isFinite(fill) && fill > 0) decal.fillGaps = Math.min(4, fill)
        return decal
    }

    global.restSkinPath = {graph: graph, nearest: nearest, field: field, trace: trace, distanceTo: distanceTo,
        bandageStrip: bandageStrip, reach: REACH}
})()
