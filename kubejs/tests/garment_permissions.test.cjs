// SPDX-License-Identifier: AGPL-3.0-or-later
// body_contact_sleeve_permissions.js: garment permissions resolved from garment semantics, no model names.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {test} = require('node:test');
const {read, readJson, root} = require('./pack_files.cjs');

const reimu = '博麗霊夢 ver3.00 · 触摸与战损';
const file = path.join(root, 'kubejs/server_scripts/body_contact_sleeve_permissions.js');

function host(modelConfig) {
    const calls = [], handlers = {}, registered = {};
    const context = {
        global: {}, console,
        JsonIO: {readString: p => fs.existsSync(path.join(root, p)) ? (p.startsWith('kubejs/') ? read(p) : fs.readFileSync(path.join(root, p), 'utf8')) : null},
        Java: {loadClass(name) {
            if (name.endsWith('BodyManipulationApi')) return {
                setAltAllowed: (...a) => { calls.push(['alt', ...a.slice(3)]); return true; },
                setPullAllowed: (...a) => { calls.push(['pull', ...a.slice(3)]); return true; },
                setRemovalAllowed: (...a) => { calls.push(['remove', ...a.slice(3)]); return true; }};
            if (name.endsWith('ModelStateApi')) return {getState: e => e && e.model ? {modelId: () => e.model} : null};
            if (name.endsWith('LivingEntity')) return Object;
            return {uuid: () => 'uuid', word: () => 'word', string: () => 'string', getUuid: () => 'u',
                getString: (ctx, key) => ctx.args[key], literal: text => text};
        }},
        ServerEvents: {commandRegistry(fn) { handlers.commands = fn; }}
    };
    vm.createContext(context);
    vm.runInContext(fs.readFileSync(path.join(root, 'kubejs/startup_scripts/model_garments.js'), 'utf8'), context);
    context.global.restBattleDamage = {modelConfig};
    vm.runInContext(fs.readFileSync(file, 'utf8'), context, {filename: file});
    return {context, calls, handlers, registered};
}

test('the left sleeve of the all-ages Reimu resolves to the same morph, profile part and take-off rule as before', () => {
    const cfg = readJson('config/battle_damage.json');
    const h = host(model => cfg.models[model] || null);
    const found = JSON.parse(JSON.stringify(h.context.global.restGarmentPermissions.resolve(reimu, 'sleeve_left')));
    assert.deepEqual(found, {profile: 'rest:reimu_clothes', part: 'left_sleeve', loosen: '衣装·左袖放宽', removeRule: 'rest:reimu_remove_left_sleeve'});
    const right = JSON.parse(JSON.stringify(h.context.global.restGarmentPermissions.resolve(reimu, 'sleeve_right')));
    assert.equal(right.loosen, '衣装·右袖放宽');
    assert.equal(right.removeRule, 'rest:reimu_remove_right_sleeve');
    // A model without semantics or battle damage config is refused with a hint, not guessed.
    assert.match(h.context.global.restGarmentPermissions.resolve('unknown', 'sleeve_left').error, /annotate/);
    assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /博麗|ver3\.00|r18/);
});

test('commands grant through BodyManipulationApi with the resolved names; the old command keeps its owner key', () => {
    const cfg = readJson('config/battle_damage.json');
    const h = host(model => cfg.models[model] || null);
    const nodes = [];
    const node = name => { const n = {name, children: [], then(c) { this.children.push(c); return this; }, executes(fn) { this.run = fn; return this; }, requires() { return this; }}; nodes.push(n); return n; };
    const roots = {};
    h.handlers.commands({commands: {literal: node, argument: name => node('<' + name + '>')}, register(n) { roots[n.name] = n; }});
    const target = {model: reimu};
    const source = {getPlayerOrException: () => 'player', getLevel: () => ({getEntity: () => target}),
        sendFailure: text => { throw new Error(String(text)); }, sendSuccess() {}};
    const walk = (n, names) => names.reduce((at, name) => at.children.find(c => c.name === name), n);
    const run = (rootName, names, args) => walk(roots[rootName], names).run({getSource: () => source, args});
    assert.equal(run('garment_permission', ['<target>', '<garment>', 'alt', '<mode>'], {garment: 'sleeve_left', mode: 'allow'}), 1);
    assert.equal(run('garment_permission', ['<target>', '<garment>', 'remove', '<mode>'], {garment: 'sleeve_right', mode: 'deny'}), 1);
    assert.equal(run('reimu_left_sleeve', ['<target>', 'pull', '<mode>'], {mode: 'allow'}), 1);
    assert.deepEqual(JSON.parse(JSON.stringify(h.calls)), [
        ['alt', reimu, '衣装·左袖放宽', true],
        ['remove', reimu, 'rest:reimu_remove_right_sleeve', false],
        ['pull', reimu, 'rest:reimu_clothes', 'left_sleeve', true]]);
});
