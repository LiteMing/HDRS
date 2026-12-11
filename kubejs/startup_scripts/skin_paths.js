// Shared by authoritative bandage wraps and the live preview. Close picks follow adjacent PMX faces.
// Long spans and models with sample-only data use tangent-plane links between skin samples.
;(function () {
    var REACH = 0.45, SLAB = 0.15, BEND = 0.35
    function key(x, y, z) { return x + ',' + y + ',' + z }

    // {flat, n, links: per sample [neighbour, length, ...], island: per sample component id}
    function graph(flat, meshes, material) {
        var g = {flat: flat, n: Math.floor(flat.length / 7), mesh: null}
        if (meshes) for (var i = 0; i < meshes.length; i++) {
            if (meshes[i].material === (material || '') && meshes[i].cells) { g.mesh = meshes[i]; break }
        }
        if (!g.mesh) linkSamples(g)
        return g
    }
    function linkSamples(g) {
        var flat = g.flat, n = g.n, grid = Object.create(null), links = new Array(n), island = new Array(n)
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
        g.links = links
        g.island = island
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
        if (!g.links) linkSamples(g)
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

    function sub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]] }
    function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2] }
    function mix(a, b, t) { return [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1]), a[2] + t * (b[2] - a[2])] }
    function unit(v) { var l = Math.sqrt(dot(v, v)) || 1; return [v[0] / l, v[1] / l, v[2] / l] }
    function vertex(mesh, face, corner) {
        var k = mesh.faces[face + corner] * 3
        return [mesh.vertices[k], mesh.vertices[k + 1], mesh.vertices[k + 2]]
    }
    function faceNormal(mesh, f) {
        var a = vertex(mesh,f,0), u = sub(vertex(mesh,f,1),a), v = sub(vertex(mesh,f,2),a)
        return unit([u[1]*v[2]-u[2]*v[1], u[2]*v[0]-u[0]*v[2], u[0]*v[1]-u[1]*v[0]])
    }
    function faceAt(mesh, p) {
        var cell = mesh.cells[key(Math.floor(p[0]),Math.floor(p[1]),Math.floor(p[2]))] || []
        var best = -1, least = 0.015 * 0.015
        for (var i = 0; i < cell.length + mesh.largeFaces.length; i++) {
            var f = i < cell.length ? cell[i] : mesh.largeFaces[i-cell.length]
            var a = vertex(mesh,f,0), u = sub(vertex(mesh,f,1),a), v = sub(vertex(mesh,f,2),a), w = sub(p,a)
            var uu = dot(u,u), vv = dot(v,v), uv = dot(u,v), wu = dot(w,u), wv = dot(w,v)
            var det = uu*vv - uv*uv
            if (det <= 1e-16) continue
            var s = (vv*wu - uv*wv)/det, t = (uu*wv - uv*wu)/det
            if (s < -1e-5 || t < -1e-5 || s+t > 1.00001) continue
            var x = w[0]-s*u[0]-t*v[0], y = w[1]-s*u[1]-t*v[1], z = w[2]-s*u[2]-t*v[2]
            var depth = x*x + y*y + z*z
            if (depth < least) { best = f; least = depth }
        }
        return best
    }
    // Minimise |left-crossing| + |crossing-right| on one shared edge by unfolding its two faces.
    function crossing(edge, left, right) {
        var u = sub(left,edge.a), v = sub(right,edge.a), l = dot(u,edge.dir), r = dot(v,edge.dir)
        var h = Math.sqrt(Math.max(0,dot(u,u)-l*l)), j = Math.sqrt(Math.max(0,dot(v,v)-r*r))
        var d = h+j > 1e-9 ? (l*j+r*h)/(h+j) : (l+r)*0.5
        return mix(edge.a,edge.b,Math.max(0,Math.min(1,d/edge.length)))
    }
    // Short picks use the actual PMX face corridor. Each crossing stays on a shared geometric edge,
    // including UV seams. A path around a toe gap must pass through connected faces.
    function meshTrace(g, from, to, limit) {
        var mesh = g.mesh, delta = sub(to,from), chord = Math.sqrt(dot(delta,delta))
        if (!mesh || chord > 1.5) return undefined
        var start = faceAt(mesh,from), end = faceAt(mesh,to)
        if (start < 0 || end < 0) return undefined
        var incoming = Object.create(null), queue = [start], head = 0
        incoming[start] = -1
        while (incoming[end] === undefined && head < queue.length) {
            var f = queue[head++]
            for (var i = 0; i < 3; i++) {
                var next = mesh.faces[f+3+i]
                if (next < 0 || incoming[next] !== undefined) continue
                var a = vertex(mesh,f,(i+1)%3), b = vertex(mesh,f,(i+2)%3), edge = sub(b,a)
                var t = Math.max(0,Math.min(1,dot(sub(from,a),edge)/dot(edge,edge)))
                var closest = sub(mix(a,b,t),from)
                // Limit the search for close picks to their neighbourhood.
                if (dot(closest,closest) > (chord+1.5)*(chord+1.5)) continue
                incoming[next] = f+i
                queue.push(next)
            }
        }
        if (incoming[end] === undefined) return null
        var edges = [], normals = [faceNormal(mesh,end)]
        for (var face = end; face !== start;) {
            var slot = incoming[face], side = slot % 6
            face = slot-side
            var ea = vertex(mesh,face,(side+1)%3), eb = vertex(mesh,face,(side+2)%3), dir = sub(eb,ea)
            edges.push({a:ea,b:eb,dir:unit(dir),length:Math.sqrt(dot(dir,dir))})
            normals.push(faceNormal(mesh,face))
        }
        edges.reverse(); normals.reverse()
        var points = [from], pointNormals = [normals[0]]
        for (var e = 0; e < edges.length; e++) {
            points.push(crossing(edges[e],from,to))
            pointNormals.push(unit(mix(normals[e],normals[e+1],0.5)))
        }
        points.push(to); pointNormals.push(normals[normals.length-1])
        for (var pass = 0; pass < 8; pass++) {
            var change = 0
            for (var step = 0; step < edges.length; step++) {
                var k = pass % 2 ? edges.length-step-1 : step
                var p = crossing(edges[k],points[k],points[k+2]), diff = sub(p,points[k+1])
                change = Math.max(change,dot(diff,diff))
                points[k+1] = p
            }
            if (change < 1e-10) break
        }
        var out = from.slice(), ns = pointNormals[0].slice(), total = 0
        for (var n = 1; n < points.length; n++) {
            var diff = sub(points[n],points[n-1]), length = Math.sqrt(dot(diff,diff))
            if (length < 1e-8) continue
            var fraction = Math.min(1,(limit-total)/length)
            out.push.apply(out,mix(points[n-1],points[n],fraction))
            ns.push.apply(ns,unit(mix(pointNormals[n-1],pointNormals[n],fraction)))
            total += length*fraction
            if (total >= limit) break
        }
        return total > 1e-3 ? {points:out,normals:ns,length:total} : null
    }

    /**
     * The band from `from` (whose field this is) to `to` along the skin: {points, normals (flat x, y, z), length}
     * up to maxLength long. chainBands splits a dense face corridor to fit the renderer's point limit.
     */
    function trace(g, fieldFrom, from, to, maxLength) {
        var limit = isFinite(maxLength) && maxLength > 0 ? maxLength : Infinity
        var local = meshTrace(g,from,to,limit)
        if (local !== undefined) return local
        if (!fieldFrom) {
            var anchor = nearest(g,from)
            if (!anchor) return null
            if (!g.lastField || g.lastField.start !== anchor.index) g.lastField = field(g,anchor.index)
            fieldFrom = g.lastField
        }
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

    // What a wound decal draws, sampled as surface_canvas.glsl mmdDecalPreset draws it: points in the decal's scaled
    // local space (delta = local offset / radius) with the shader's coverage there as weight. Cuts are a thin wavy line
    // across their x radius, not the whole ellipse; burns, bruises and punctures are round with their own falloff.
    function smooth(e0, e1, x) { var t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t) }
    var STYLE = {cut: 1, bruise: 2, burn: 3, puncture: 4}, RADIAL = Object.create(null)
    function radialSamples(style) {
        if (RADIAL[style]) return RADIAL[style]
        var reachOf = style === 3 ? 1.15 : style === 4 ? 0.92 : 1.0, out = [], count = 64, golden = 2.399963229728653
        for (var i = 0; i < count; i++) {
            var r = Math.sqrt((i + 0.5) / count) * reachOf, a = i * golden, w
            if (style === 3) w = Math.max(1 - smooth(0.45, 0.9, r), smooth(0.7, 0.9, r) * (1 - smooth(0.9, 1.15, r)) * 0.72)
            else if (style === 4) w = Math.max(1 - smooth(0.24, 0.55, r), smooth(0.4, 0.62, r) * (1 - smooth(0.62, 0.92, r)) * 0.65)
            else w = 1 - smooth(0.45, 1, r)
            if (w > 0.01) out.push(r * Math.cos(a), r * Math.sin(a), w)
        }
        return (RADIAL[style] = out)
    }
    function cutSamples(seed) {
        var angle = cutAngle(seed), cos = Math.cos(angle), sin = Math.sin(angle), out = []
        for (var i = 0; i < 18; i++) {
            var x = -1 + (i + 0.5) / 9, span = 1 - x * x, taper = 0.09 - 0.06 * Math.abs(x)
            var mid = 0.12 * Math.sin(x * 3.6 + seed), width = taper + 0.18
            for (var k = 0; k < 6; k++) {
                var off = -width + (k + 0.5) * width / 3, line = Math.abs(off)
                var core = 1 - smooth(taper * 0.55, taper + 0.02, line)
                var rim = (1 - smooth(taper + 0.015, taper + 0.18, line)) * (1 - core)
                var w = Math.max(core, rim * 0.35) * span, y = mid + off
                // The shader turns delta by +angle into line space; back from line space by -angle.
                if (w > 0.01) out.push(x * cos + y * sin, -x * sin + y * cos, w)
            }
        }
        return out
    }
    function bandBox(band) {
        if (band.box) return band.box
        var p = band.points, w = Math.max(band.halfWidth, 0.12), box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]
        for (var i = 0; i + 2 < p.length; i += 3) for (var a = 0; a < 3; a++) {
            box[a] = Math.min(box[a], p[i + a] - w)
            box[a + 3] = Math.max(box[a + 3], p[i + a] + w)
        }
        band.box = box
        return box
    }
    // Whether a strip draws at p, as surface_canvas.glsl mmdDecalStrip decides: within its half width across the skin
    // (the distance along the band's normal not counted), on the layer it lies on. Bands without normals: plain distance.
    function bandCovers(band, p) {
        var pts = band.points, nrm = band.normals, hw = band.halfWidth
        if (!nrm || nrm.length !== pts.length) return distanceTo(pts, p) <= hw
        var slab = Math.max(hw, 0.12)
        for (var i = 0; i + 5 < pts.length; i += 3) {
            var ax = pts[i], ay = pts[i + 1], az = pts[i + 2], bx = pts[i + 3] - ax, by = pts[i + 4] - ay, bz = pts[i + 5] - az
            var l2 = bx * bx + by * by + bz * bz
            if (l2 < 1e-10) continue
            var t = Math.max(0, Math.min(1, ((p[0] - ax) * bx + (p[1] - ay) * by + (p[2] - az) * bz) / l2))
            var nx = nrm[i] * (1 - t) + nrm[i + 3] * t, ny = nrm[i + 1] * (1 - t) + nrm[i + 4] * t, nz = nrm[i + 2] * (1 - t) + nrm[i + 5] * t
            var nl = Math.sqrt(nx * nx + ny * ny + nz * nz)
            if (nl < 1e-3) continue
            var dx = p[0] - ax - bx * t, dy = p[1] - ay - by * t, dz = p[2] - az - bz * t
            var depth = (dx * nx + dy * ny + dz * nz) / nl
            if (Math.abs(depth) > slab) continue
            if (dx * dx + dy * dy + dz * dz - depth * depth < hw * hw) return true
        }
        return false
    }
    /**
     * The share of a wound decal's drawn area that strips cover, weighted as the shader draws it. shape: {center, normal
     * (or null), radii: [rx, ry] as drawn, kind: cut | bruise | burn | puncture, seed: the decal seed}; bands: [{points,
     * normals (flat, optional), halfWidth}]. Returns {fraction 0-1, touched: indices of the bands covering any of it}.
     * With shape.skin (flat skin samples, 7 per sample) each sample moves along the normal onto the skin, where the
     * shader draws it (on an arm the ends of a long cut lie well behind the tangent plane), takes the shader's depth
     * fade over shape.depth (the decal's z radius), and counts for nothing where no skin lies under it (past the
     * arm's silhouette the decal draws nothing). Without skin, samples lie on the tangent plane.
     */
    function coverage(shape, bands) {
        var c = shape.center, rx = shape.radii[0], ry = shape.radii[1], reachOf = Math.max(rx, ry) * 1.15
        var near = [], touched = []
        for (var i = 0; i < bands.length; i++) {
            var box = bandBox(bands[i])
            if (c[0] + reachOf < box[0] || c[0] - reachOf > box[3] || c[1] + reachOf < box[1] || c[1] - reachOf > box[4] ||
                    c[2] + reachOf < box[2] || c[2] - reachOf > box[5]) continue
            near.push(i)
        }
        if (!near.length) return {fraction: 0, touched: touched}
        var seed = ((Number(shape.seed) || 0) % 524288 + 524288) % 524288
        var samples = STYLE[shape.kind] === 1 ? cutSamples(seed) : radialSamples(STYLE[shape.kind] || 2)
        var frame = decalFrame(shape.normal), total = 0, hit = 0, used = Object.create(null)
        var under = shape.normal && shape.skin ? skinUnder(shape, reachOf) : null
        for (var k = 0; k + 2 < samples.length; k += 3) {
            var u = samples[k] * rx, v = samples[k + 1] * ry, w = samples[k + 2]
            var p = [c[0] + frame.t[0] * u + frame.b[0] * v, c[1] + frame.t[1] * u + frame.b[1] * v, c[2] + frame.t[2] * u + frame.b[2] * v]
            if (under) {
                var s = under(p)
                if (s === null) continue
                p = [p[0] + shape.normal[0] * s.depth, p[1] + shape.normal[1] * s.depth, p[2] + shape.normal[2] * s.depth]
                w *= s.fade
                if (w <= 0.01) continue
            }
            total += w
            var covered = false
            for (var j = 0; j < near.length; j++) {
                if (!bandCovers(bands[near[j]], p)) continue
                covered = true
                used[near[j]] = true
            }
            if (covered) hit += w
        }
        Object.keys(used).forEach(function (index) { touched.push(Number(index)) })
        return {fraction: total > 0 ? hit / total : 0, touched: touched}
    }

    // For a wound with skin: p (on its tangent plane) -> {depth along the normal to the skin under it, fade} or null
    // when no skin lies under p. Skin samples facing the wound's side within reach; of those beside the line through p
    // along the normal, the layer nearest the plane (the far side of a limb is not where the decal shows).
    var UNDER = 0.3
    function skinUnder(shape, reachOf) {
        var c = shape.center, n = shape.normal, f = shape.skin, rz = Number(shape.depth), near = [], range = reachOf + 0.6
        for (var i = 0; i + 6 < f.length; i += 7) {
            var dx = f[i] - c[0], dy = f[i + 1] - c[1], dz = f[i + 2] - c[2]
            if (dx * dx + dy * dy + dz * dz > range * range) continue
            if (f[i + 3] * n[0] + f[i + 4] * n[1] + f[i + 5] * n[2] < 0.1) continue
            near.push(dx, dy, dz, dx * n[0] + dy * n[1] + dz * n[2])
        }
        return function (p) {
            var px = p[0] - c[0], py = p[1] - c[1], pz = p[2] - c[2], best = Infinity
            var lats = []
            for (var j = 0; j < near.length; j += 4) {
                var s = near[j + 3], ex = near[j] - n[0] * s - px, ey = near[j + 1] - n[1] * s - py, ez = near[j + 2] - n[2] * s - pz
                var lat = Math.sqrt(ex * ex + ey * ey + ez * ez)
                if (lat >= UNDER) continue
                lats.push(lat, s)
                if (Math.abs(s) < Math.abs(best)) best = s
            }
            if (best === Infinity) return null
            var sum = 0, weight = 0
            for (var q = 0; q < lats.length; q += 2) {
                if (Math.abs(lats[q + 1] - best) > 0.2) continue
                var wq = UNDER - lats[q]
                sum += lats[q + 1] * wq; weight += wq
            }
            var depth = weight > 0 ? sum / weight : best, fade = 1
            if (rz > 0) fade = 1 - smooth(0.55, 1, (depth / rz) * (depth / rz))
            return {depth: depth, fade: fade}
        }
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
    /**
     * A band (flat points and normals) parted where a wound at `at` cuts it: the stretch within `gap` of it goes, the
     * rest stays as pieces of 2-32 points (pieces shorter than 0.08 are dropped). Returns null when the band does not
     * come within `gap`, else the pieces (possibly none).
     */
    function cutBand(points, normals, at, gap) {
        var dense = [], n = points.length / 3, cut = false, g2 = gap * gap
        function pushPoint(x, y, z, nx, ny, nz) {
            var dx = x - at[0], dy = y - at[1], dz = z - at[2], inside = dx * dx + dy * dy + dz * dz < g2
            if (inside) cut = true
            var l = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1
            dense.push({p: [x, y, z], n: [nx / l, ny / l, nz / l], inside: inside})
        }
        for (var i = 0; i < n; i++) {
            if (i === 0) { pushPoint(points[0], points[1], points[2], normals[0], normals[1], normals[2]); continue }
            var a = (i - 1) * 3, b = i * 3
            var len = Math.sqrt((points[b] - points[a]) * (points[b] - points[a]) + (points[b + 1] - points[a + 1]) * (points[b + 1] - points[a + 1]) +
                (points[b + 2] - points[a + 2]) * (points[b + 2] - points[a + 2]))
            var steps = Math.max(1, Math.ceil(len / 0.05))
            for (var s = 1; s <= steps; s++) {
                var t = s / steps
                pushPoint(points[a] + (points[b] - points[a]) * t, points[a + 1] + (points[b + 1] - points[a + 1]) * t,
                    points[a + 2] + (points[b + 2] - points[a + 2]) * t,
                    normals[a] + (normals[b] - normals[a]) * t, normals[a + 1] + (normals[b + 1] - normals[a + 1]) * t,
                    normals[a + 2] + (normals[b + 2] - normals[a + 2]) * t)
            }
        }
        if (!cut) return null
        var pieces = [], run = []
        function close() {
            if (run.length >= 2) {
                if (arc(run.map(function (q) { return q.p })) >= 0.08) {
                    var count = Math.min(32, run.length), outPoints = [], outNormals = []
                    for (var k = 0; k < count; k++) {
                        var q = run[Math.round(k * (run.length - 1) / (count - 1))]
                        outPoints.push(q.p[0], q.p[1], q.p[2])
                        outNormals.push(q.n[0], q.n[1], q.n[2])
                    }
                    pieces.push({points: outPoints, normals: outNormals})
                }
            }
            run = []
        }
        dense.forEach(function (q) { if (q.inside) close(); else run.push(q) })
        close()
        return pieces
    }

    global.restSkinPath = {version: 7, cutBand: cutBand, graph: graph, nearest: nearest, field: field, trace: trace, distanceTo: distanceTo,
        decalFrame: decalFrame, coverage: coverage, cutAngle: cutAngle, chainBands: chainBands,
        bandageStrip: bandageStrip, reach: REACH}
})()
