'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const read = file => JSON.parse(fs.readFileSync(path.join(root, 'kubejs/config', file), 'utf8'));
const config = read('battle_damage.json');
const source = read('battle_damage_surface.json');
const target = path.join(root, 'kubejs/config/battle_damage_erosion.json');
const norm = (a, b) => Math.hypot(a[0]-b[0], a[1]-b[1], a[2]-b[2]);
const random = id => ((Math.imul(id + 123, 1664525) ^ Math.imul(id + 191, 69069)) >>> 12) / 1048575;

function arrival(points, graph, candidates, component, gap, domain) {
    const count = points.length;
    const values = new Float64Array(count).fill(Infinity);
    const visited = new Uint8Array(count);
    const seeds = [];
    for (const candidate of candidates) {
        if (seeds.every(previous => norm(points[previous], points[candidate]) >= gap)) seeds.push(candidate);
        if (seeds.length === 4) break;
    }
    if (!seeds.length) throw new Error('Missing ignition points');
    seeds.forEach((index, i) => { values[index] = i * 0.17; });
    let far = 0;
    for (;;) {
        let at = -1, best = Infinity;
        for (let i = 0; i < count; i++) {
            if (!visited[i] && graph.piece[i] === component && values[i] < best) { at = i; best = values[i]; }
        }
        if (at < 0) break;
        visited[at] = 1;
        far = Math.max(far, best);
        for (const next of graph.links[at]) {
            const distance = best + norm(points[at], points[next]) * (0.88 + 0.24 * random(at + next));
            if (distance < values[next]) values[next] = distance;
        }
    }
    if (!(far > 0)) throw new Error('Empty ignition component');
    // Tiny unconnected panels on the same garment burn late. Separate soles stay independent.
    return points.map((_, i) => Number.isFinite(values[i]) ? Math.round(208 * values[i] / far) : domain ? 211 : 255);
}

function build(model, part, rule, bounds) {
    const raw = model.parts[part], graph = model.connectivity[part];
    const points = Array.from({length:raw.length/7}, (_, i) => raw.slice(i*7, i*7+3));
    const members = graph.seeded.map(() => []);
    graph.piece.forEach((component, i) => members[component].push(i));
    const major = members.map((list,i) => i).sort((a,b) => members[b].length - members[a].length);
    const bottom = (component, height) => {
        const low = Math.min(...members[component].map(i => points[i][1]));
        return members[component].filter(i => points[i][1] < low + height);
    };
    const mean = indices => [0,1,2].map(axis => +(indices.reduce((sum,i) => sum + points[i][axis],0) / indices.length).toFixed(4));
    const channels = [];
    if (rule.contact === 'floor') {
        const feet = major.slice(0,2).map(i => ({component:i,candidates:bottom(i,0.22)}));
        feet.sort((a,b) => mean(a.candidates)[0]-mean(b.candidates)[0]);
        for (const {component,candidates} of feet) {
            const contacts = [mean(candidates), ...candidates.filter((_,i) => i % Math.max(1, Math.ceil(candidates.length/6)) === 0)
                .slice(0,6).map(i => points[i])];
            candidates.sort((a,b) => random(a)-random(b));
            channels.push({contacts, values:arrival(points,graph,candidates,component,0.42,false)});
        }
    } else {
        const component = major[0], lower = bottom(component,1.5);
        // Each directional source has several separate points near the hem. The rest of the skirt
        // follows the connected path even if a fold lies very close to another panel in space.
        for (let channel = 0; channel < 4; channel++) {
            const angle = channel * Math.PI/2;
            const rank = i => (points[i][0]*Math.cos(angle)+points[i][2]*Math.sin(angle)) /
                Math.max(0.01,Math.hypot(points[i][0],points[i][2]));
            const candidates = lower.filter(i => rank(i) >= 0.72);
            const near = candidates.slice().sort((a,b) => points[a][1]-points[b][1]).slice(0,28);
            const contacts = [mean(near), ...near.filter((_,i) => i % 5 === 0).map(i => points[i])];
            candidates.sort((a,b) => random(a+channel*3000)-random(b+channel*3000));
            channels.push({contacts,values:arrival(points,graph,candidates,component,1.0,true)});
        }
    }
    const step = rule.cell;
    const origin = bounds.min.map(value => +(Math.floor((value-step)/step)*step).toFixed(4));
    const size = bounds.max.map((value,axis) => Math.ceil((value-origin[axis])/step)+2);
    const texels = Buffer.alloc(size[0]*size[1]*size[2]*4,255);
    for (let z=0, at=0; z<size[2]; z++) {
        for (let y=0; y<size[1]; y++) for (let x=0; x<size[0]; x++,at+=4) {
            const gx=origin[0]+x*step, gy=origin[1]+y*step, gz=origin[2]+z*step;
            let nearest = 0, best = Infinity;
            for (let i=0; i<points.length; i++) {
                const p=points[i], dx=gx-p[0], dy=gy-p[1], dz=gz-p[2];
                const squared=dx*dx+dy*dy+dz*dz;
                if (squared<best) {best=squared; nearest=i;}
            }
            for (let channel=0; channel<channels.length; channel++) texels[at+channel]=channels[channel].values[nearest];
        }
    }
    const id = crypto.createHash('sha256').update(texels).update(JSON.stringify([origin,size,step])).digest('hex').slice(0,16);
    console.log(part, size.join('x'), 'channels=' + channels.length, 'bytes=' + texels.length);
    const stride = Math.max(1,Math.ceil(points.length / 600));
    const coverage = channels.map(row => row.values.filter((_, i) => i % stride === 0));
    return {id,origin,size,step,contacts:channels.map(row=>row.contacts),coverage,arrival:texels.toString('base64')};
}

const out = {models:{}};
for (const [name, rules] of Object.entries(config.erosion.models)) {
    const model = source.models[name], defs = config.models[name].parts;
    out.models[name] = Object.fromEntries(Object.entries(rules).map(([id,rule]) =>
        [id,build(model,id,rule,defs[id].restBounds)]));
}
fs.writeFileSync(target, JSON.stringify(out) + '\n');
