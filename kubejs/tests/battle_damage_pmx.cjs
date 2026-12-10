const fs = require('node:fs');

// Read the indexed vertices, skin weights, materials, bones and morphs from PMX 2.0/2.1.
function readPmx(file) {
    const data = fs.readFileSync(file);
    let at = 0;
    const u8 = () => data.readUInt8(at++);
    const i32 = () => { const n = data.readInt32LE(at); at += 4; return n; };
    const f32 = () => { const n = data.readFloatLE(at); at += 4; return n; };
    const vec = () => [f32(), f32(), f32()];
    const index = (size, signed = true) => {
        const n = signed ? data.readIntLE(at, size) : data.readUIntLE(at, size);
        at += size;
        return n;
    };
    if (data.toString('ascii', 0, 4) !== 'PMX ') throw new Error('Invalid PMX signature');
    at = 4;
    const version = f32();
    if (version < 2 || version > 2.11) throw new Error('Unsupported PMX version ' + version);
    const header = u8();
    const [encoding, uv, vertex, texture, material, bone, morph, rigidBody] = data.subarray(at, at + header);
    at += header;
    const str = () => {
        const length = i32();
        const value = data.toString(encoding === 0 ? 'utf16le' : 'utf8', at, at + length);
        at += length;
        return value;
    };
    for (let i = 0; i < 4; i++) str();
    const vertices = Array.from({length: i32()}, () => {
        const position = vec();
        const normal = vec();
        at += 8 + 16 * uv;
        const kind = u8();
        const count = [1, 2, 4, 2, 4][kind];
        if (!count) throw new Error('Unsupported PMX skin weight ' + kind);
        const indices = Array.from({length: count}, () => index(bone));
        let weights = [1];
        if (count === 2) { const primary = f32(); weights = [primary, 1 - primary]; }
        if (count === 4) weights = [f32(), f32(), f32(), f32()];
        if (kind === 3) at += 36;
        at += 4;
        return {position, normal, indices, weights};
    });
    const faces = Array.from({length: i32()}, () => index(vertex, false));
    for (let i = i32(); i > 0; i--) str();
    let start = 0;
    const materials = Array.from({length: i32()}, () => {
        const name = str(); str();
        at += 65 + 2 * texture + 1;
        const sharedToon = u8();
        at += sharedToon === 0 ? texture : 1;
        str();
        const end = start + i32();
        const triangles = faces.slice(start, end);
        const ids = new Set(triangles);
        start = end;
        return {name, ids, triangles};
    });
    if (start !== faces.length) throw new Error('PMX material index counts do not match faces');
    const bones = Array.from({length: i32()}, () => {
        const name = str(); str();
        const position = vec();
        const parent = index(bone);
        at += 4;
        const flags = index(2, false);
        at += flags & 1 ? bone : 12;
        if (flags & 0x300) at += bone + 4;
        if (flags & 0x400) at += 12;
        if (flags & 0x800) at += 24;
        if (flags & 0x2000) at += 4;
        if (flags & 0x20) {
            at += bone + 8;
            for (let i = i32(); i > 0; i--) {
                at += bone;
                if (u8()) at += 24;
            }
        }
        return {name, position, parent};
    });
    const morphMaterials = new Map(), uvMorphVertexIds = new Map();
    const morphs = Array.from({length: i32()}, () => {
        const name = str(); str();
        u8();
        const kind = u8();
        const count = i32();
        const size = [morph + 4, vertex + 12, bone + 28, vertex + 16, vertex + 16, vertex + 16,
            vertex + 16, vertex + 16, material + 113, morph + 4, rigidBody + 25][kind];
        if (!size) throw new Error('Unsupported PMX morph type ' + kind);
        if (kind === 3) {
            uvMorphVertexIds.set(name, Array.from({length: count}, () => {
                const id = index(vertex, false);
                at += 16;
                return id;
            }));
        } else if (kind === 8) {
            morphMaterials.set(name, Array.from({length: count}, () => {
                const id = index(material);
                at += 113;
                return id;
            }));
        } else {
            at += count * size;
        }
        return name;
    });
    // Display frames, then rigid bodies: a bone carrying a physics body (mode 1 or 2) swings freely.
    let physicsBones = new Set();
    try {
        for (let frames = i32(); frames > 0; frames--) {
            str(); str(); u8();
            for (let items = i32(); items > 0; items--) { const kind = u8(); at += kind === 0 ? bone : morph; }
        }
        for (let bodies = i32(); bodies > 0; bodies--) {
            str(); str();
            const owner = index(bone);
            at += 1 + 2 + 1 + 36 + 20;
            const mode = u8();
            if (mode !== 0 && owner >= 0) physicsBones.add(owner);
        }
    } catch (truncated) { physicsBones = new Set(); }
    return {vertices, materials, bones, morphs, morphMaterials, uvMorphVertexIds, physicsBones};
}

function renderPosition(vertex) {
    const [x, y, z] = vertex.position;
    // MmdSkin's PMX loader flips Z before raycasting and uploading rest positions.
    return [x, y, -z];
}

function measure(pmx, names) {
    const ids = new Set();
    const triangles = [];
    for (const name of new Set(names)) {
        const matches = pmx.materials.filter(material => material.name === name);
        if (matches.length === 0) throw new Error(`Missing PMX material ${name}`);
        for (const match of matches) {
            for (const id of match.ids) ids.add(id);
            for (const id of match.triangles) triangles.push(id);
        }
    }
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    const weights = new Map();
    for (const id of ids) {
        const vertex = pmx.vertices[id];
        renderPosition(vertex).forEach((v, axis) => { min[axis] = Math.min(min[axis], v); max[axis] = Math.max(max[axis], v); });
        vertex.indices.forEach((bone, i) => {
            if (bone >= 0 && vertex.weights[i] > 0) weights.set(bone, (weights.get(bone) || 0) + vertex.weights[i]);
        });
    }
    return {
        restBounds: {min, max},
        fallbackCenter: min.map((v, axis) => (v + max[axis]) / 2),
        fallbackSections: sections(pmx, triangles, min[1], max[1]),
        weightedBones: [...weights].sort((a, b) => b[1] - a[1]).map(([bone]) => pmx.bones[bone].name),
        vertexCount: ids.size
    };
}

// Measure the mesh clipped to 1.5-unit slabs, including triangles straddling a boundary.
function sections(pmx, triangles, bottom, top) {
    const result = [];
    for (let low = bottom; low < top; low += 1.5) {
        const high = Math.min(top, low + 1.5);
        const box = [Infinity, low, Infinity, -Infinity, high, -Infinity];
        const include = (x, z) => {
            box[0] = Math.min(box[0], x); box[2] = Math.min(box[2], z);
            box[3] = Math.max(box[3], x); box[5] = Math.max(box[5], z);
        };
        for (let i = 0; i < triangles.length; i += 3) {
            const points = triangles.slice(i, i + 3).map(id => renderPosition(pmx.vertices[id]));
            for (let k = 0; k < 3; k++) {
                const [x, y, z] = points[k];
                const [a, b, c] = points[(k + 1) % 3];
                if (y >= low && y <= high) include(x, z);
                for (const edge of [low, high]) {
                    if (Math.min(y, b) < edge && edge < Math.max(y, b)) {
                        const t = (edge - y) / (b - y);
                        include(x + (a - x) * t, z + (c - z) * t);
                    }
                }
            }
        }
        if (Number.isFinite(box[0])) result.push(box.map(v => +v.toFixed(5)));
    }
    return result;
}

module.exports = {readPmx, measure};
