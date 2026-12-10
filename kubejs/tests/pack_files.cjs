// SPDX-License-Identifier: AGPL-3.0-or-later
// Pack files as the game sees them: a model config read through kubejs/startup_scripts/model_sidecars.js also
// holds the models whose data lives in their own folder (rest.model_data.json, listed in the local, git-ignored
// kubejs/config/model_sidecars.local.json). Tests read configs through here, so a model moved out of the pack
// (tools/export_model_sidecars.cjs --remove) keeps its cases on a machine that has the model.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '../..');
const raw = file => fs.readFileSync(path.join(root, file), 'utf8');
let lib = null;
const cache = new Map();

function sidecars() {
    if (lib) return lib;
    const context = {global: {}, console, JsonIO: {readString: file => fs.existsSync(path.join(root, file)) ? raw(file) : null}};
    const file = path.join(root, 'kubejs/startup_scripts/model_sidecars.js');
    vm.runInNewContext(fs.readFileSync(file, 'utf8'), context, {filename: file});
    lib = context.global.restModelSidecars;
    return lib;
}

// read('config/battle_damage.json') -> text, like fs.readFileSync of kubejs/<file>, with sidecar models merged.
function read(file) {
    const relative = String(file).replace(/^kubejs\//, '');
    const text = fs.readFileSync(path.join(root, 'kubejs', relative), 'utf8');
    const name = path.basename(relative);
    if (!/^config\/[^/]+\.json$/.test(relative.replace(/\\/g, '/'))) return text;
    if (cache.has(relative)) return cache.get(relative);
    const s = sidecars();
    let out = text;
    if (s.models().length) {
        const merged = JSON.parse(JSON.stringify(s.merge(name, JSON.parse(text))));
        const json = JSON.stringify(merged);
        if (json !== JSON.stringify(JSON.parse(text))) out = json;
    }
    cache.set(relative, out);
    return out;
}
const readJson = file => JSON.parse(read(file));

module.exports = {read, readJson, root};
