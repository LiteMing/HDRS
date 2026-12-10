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

    // MmdSkin's decal frame for a surface normal: t along the horizontal tangent, b towards up on the surface
    // (surface_canvas.glsl mmdDecalLocal). Without a normal, the rest xy plane.
    function decalFrame(n) {
        if (!n) return {t: [1, 0, 0], b: [0, 1, 0]}
        var t = [n[2], 0, -n[0]]
        if (t[0] * t[0] + t[2] * t[2] < 0.09) t = [1 - n[0] * n[0], -n[1] * n[0], -n[2] * n[0]]
        var length = Math.sqrt(t[0] * t[0] + t[1] * t[1] + t[2] * t[2])
        t = [t[0] / length, t[1] / length, t[2] / length]
        return {t: t, b: [n[1] * t[2] - n[2] * t[1], n[2] * t[0] - n[0] * t[2], n[0] * t[1] - n[1] * t[0]]}
    }

    // A cut decal's in-plane turn from its seed (surface_canvas_stamp DECAL_CUT: fract(seed * 0.173)).
    function cutAngle(seed) { var t = seed * 0.173; return (t - Math.floor(t) - 0.5) * 0.95 }

    // 48 points spread evenly over the unit disk (sunflower), so each stands for the same share of a wound's area.
    var DISK = (function () {
        var out = [], count = 48, golden = 2.399963229728653
        for (var i = 0; i < count; i++) {
            var r = Math.sqrt((i + 0.5) / count), a = i * golden
            out.push(r * Math.cos(a), r * Math.sin(a))
        }
        return out
    })()
    function bandBox(band) {
        if (band.box) return band.box
        var p = band.points, w = band.halfWidth, box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]
        for (var i = 0; i + 2 < p.length; i += 3) for (var a = 0; a < 3; a++) {
            box[a] = Math.min(box[a], p[i + a] - w)
            box[a + 3] = Math.max(box[a + 3], p[i + a] + w)
        }
        band.box = box
        return box
    }
    /**
     * The share of a wound's drawn area that bands cover. shape: {center, normal (or null), radii: [rx, ry] as drawn,
     * angle: in-plane rotation (cuts)}; bands: [{points (flat), halfWidth}]. Returns {fraction 0-1, touched: indices
     * of the bands that cover any of it}. The area is sampled on the wound's tangent plane.
     */
    function coverage(shape, bands) {
        var c = shape.center, rx = shape.radii[0], ry = shape.radii[1], reachOf = Math.max(rx, ry)
        var near = [], touched = []
        for (var i = 0; i < bands.length; i++) {
            var box = bandBox(bands[i])
            if (c[0] + reachOf < box[0] || c[0] - reachOf > box[3] || c[1] + reachOf < box[1] || c[1] - reachOf > box[4] ||
                    c[2] + reachOf < box[2] || c[2] - reachOf > box[5]) continue
            near.push(i)
        }
        if (!near.length) return {fraction: 0, touched: touched}
        var frame = decalFrame(shape.normal), cos = Math.cos(shape.angle || 0), sin = Math.sin(shape.angle || 0)
        var hits = 0, used = Object.create(null)
        for (var k = 0; k < DISK.length; k += 2) {
            var x = DISK[k] * rx, y = DISK[k + 1] * ry, u = x * cos + y * sin, v = -x * sin + y * cos
            var p = [c[0] + frame.t[0] * u + frame.b[0] * v, c[1] + frame.t[1] * u + frame.b[1] * v, c[2] + frame.t[2] * u + frame.b[2] * v]
            var covered = false
            for (var j = 0; j < near.length; j++) {
                var band = bands[near[j]]
                if (distanceTo(band.points, p) > band.halfWidth) continue
                covered = true
                used[near[j]] = true
            }
            if (covered) hits++
        }
        Object.keys(used).forEach(function (index) { touched.push(Number(index)) })
        return {fraction: hits / (DISK.length / 2), touched: touched}
    }

    // Length of a flat polyline.
    function flatLength(p) {
        var total = 0
        for (var i = 3; i + 2 < p.length; i += 3)
            total += Math.sqrt((p[i] - p[i - 3]) * (p[i] - p[i - 3]) + (p[i + 1] - p[i - 2]) * (p[i + 1] - p[i - 2]) + (p[i + 2] - p[i - 1]) * (p[i + 2] - p[i - 1]))
        return total
    }
    /**
     * A bandage chain (traced segments between its connection points, each from trace) as strip bands of at most 32
     * points: the segments joined end to end, cut into strips that share their boundary point, so a long chain draws as
     * one continuous band. The server lays these and the client previews them, so both match.
     */
    function chainBands(segments) {
        var points = [], normals = []
        segments.forEach(function (segment, index) {
            for (var k = index === 0 ? 0 : 3; k < segment.points.length; k++) {
                points.push(segment.points[k])
                normals.push(segment.normals[k])
            }
        })
        var count = points.length / 3, bands = [], from = 0
        while (from < count - 1) {
            var to = Math.min(count - 1, from + 31), slice = points.slice(from * 3, (to + 1) * 3)
            bands.push({points: slice, normals: normals.slice(from * 3, (to + 1) * 3), length: flatLength(slice)})
            from = to
        }
        return bands
    }

    // Bumped whenever the scripts that use this need something new: /reload does not rerun startup scripts, so they
    // check it and stop with a clear message instead of failing every tick (fix: /kubejs reload startup_scripts).
    global.restSkinPath = {version: 3, graph: graph, nearest: nearest, field: field, trace: trace, distanceTo: distanceTo,
        decalFrame: decalFrame, coverage: coverage, cutAngle: cutAngle, chainBands: chainBands,
        bandageStrip: bandageStrip, reach: REACH}
})()
