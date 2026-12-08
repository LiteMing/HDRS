const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const {test} = require('node:test');
const vm = require('node:vm');
const {inflateSync} = require('node:zlib');
const {readPmx} = require('./battle_damage_pmx.cjs');

const root = path.resolve(__dirname, '../..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const json = file => JSON.parse(read(file));
const profile = json('kubejs/data/rest/mmd_body_profiles/reimu_clothes.json');
const underlayers = json('kubejs/data/rest/mmd_body_profiles/reimu_underlayers.json');
const rewards = json('kubejs/config/body_morph_rewards.json');
const drag = json('kubejs/config/body_morph_item_drag.json');
const clothing = json('kubejs/config/reimu_clothing_items.json');
const garments = [
    ['scarf', '灵梦的领巾', '领巾', 'scarf_mount', '01 领巾', 0.30, 1.0],
    ['coat', '灵梦的外褂', '外褂', 'coat_mount', '02 外褂', 0.48, 0.75],
    ['obi', '灵梦的腰带', '腰带', 'obi_mount', '03 腰带', 0.42, 0.55],
    ['left_sleeve', '灵梦的左袖', '左袖', 'left_arm', '04 左袖', 0.42, 0.48],
    ['right_sleeve', '灵梦的右袖', '右袖', 'right_arm', '05 右袖', 0.42, 0.48],
    ['red_skirt', '灵梦的红外裙', '红外裙', 'skirt_mount', '06 红外裙', 0.52, 0.42],
    ['white_skirt', '灵梦的白内裙', '白内裙', 'skirt_mount', '07 白内裙', 0.52, 0.42],
    ['shoes', '灵梦的木屐', '鞋', 'feet_mount', '08 鞋', 0.32, 0.85],
    ['bow', null, '头饰', 'bow_mount', '09 头饰', 0.45, 0.38]
];
const itemId = part => part === 'bow' ? 'youkaishomecoming:reimu_hairband' : clothing.item;
const ruleId = (action, part) => `rest:reimu_${action}_${part}`;
const rules = new Map(profile.transitions.map(rule => [rule.id, rule]));
const underlayerRules = new Map(underlayers.transitions.map(rule => [rule.id, rule]));

function crc32(bytes) {
    let crc = 0xffffffff;
    for (const byte of bytes) {
        crc ^= byte;
        for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
    }
    return (crc ^ 0xffffffff) >>> 0;
}

function checkIcon(file) {
    const png = fs.readFileSync(path.join(root, file));
    assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', file);
    const data = [], chunks = [];
    for (let at = 8; at < png.length;) {
        const length = png.readUInt32BE(at), end = at + 8 + length;
        const type = png.toString('ascii', at + 4, at + 8), body = png.subarray(at + 8, end);
        assert.equal(crc32(png.subarray(at + 4, end)), png.readUInt32BE(end), file);
        chunks.push(type);
        if (type === 'IHDR') {
            assert.equal(length, 13, file);
            assert.equal(body.readUInt32BE(0), 16, file);
            assert.equal(body.readUInt32BE(4), 16, file);
            assert.deepEqual([...body.subarray(8)], [8, 6, 0, 0, 0], file);
        }
        if (type === 'IDAT') data.push(body);
        at = end + 4;
    }
    assert.equal(chunks[0], 'IHDR', file);
    assert.equal(chunks.at(-1), 'IEND', file);
    const rows = inflateSync(Buffer.concat(data));
    const rowSize = 1 + 16 * 4;
    assert.equal(rows.length, 16 * rowSize, file);
    for (let at = 0; at < rows.length; at += rowSize) assert.ok(rows[at] <= 4, file);
    return rows.toString('hex');
}

test('startup registers one stackable-by-variant clothing item with distinct 16×16 RGBA variant icons', () => {
    const registrations = new Map();
    const event = {create(id) {
        assert.ok(!registrations.has(id), id);
        const fields = {};
        registrations.set(id, fields);
        return {
            displayName(value) { fields.displayName = value; return this; },
            maxStackSize(value) { fields.maxStackSize = value; return this; },
            texture(value) { fields.texture = value; return this; }
        };
    }};
    vm.runInNewContext(read('kubejs/startup_scripts/reimu_clothes_items.js'), {StartupEvents: {registry(type, register) {
        assert.equal(type, 'item');
        register(event);
    }}});
    assert.deepEqual([...registrations.keys()], ['reimu_clothing']);
    assert.deepEqual(registrations.get('reimu_clothing'), {
        displayName: '灵梦的衣物', maxStackSize: 1, texture: 'kubejs:item/reimu_scarf'
    });
    const pixels = new Set();
    for (const variant of Object.values(clothing.variants)) {
        const texture = variant.texture.replace('kubejs:item/', '');
        pixels.add(checkIcon(`kubejs/assets/kubejs/textures/item/${texture}.png`));
    }
    assert.equal(pixels.size, Object.keys(clothing.variants).length);
    assert.equal(pixels.size, 10);
});

test('custom model data resolves each clothing variant to its texture', () => {
    const model = json('kubejs/assets/kubejs/models/item/reimu_clothing.json');
    const overrides = new Map(model.overrides.map(entry => [entry.predicate.custom_model_data, entry.model]));
    for (const [variantId, variant] of Object.entries(clothing.variants)) {
        assert.equal(overrides.get(variant.customModelData), `kubejs:item/reimu_clothing/${variantId}`);
        assert.deepEqual(json(`kubejs/assets/kubejs/models/item/reimu_clothing/${variantId}.json`), {
            parent: 'minecraft:item/generated', textures: {layer0: variant.texture}
        });
    }
});

test('the live Equipment defaults bind clothing variants and the special bow to standalone PMXs', () => {
    const defaults = json('3d-skin/Equipment/defaults.json');
    const defaultKey = part => part === 'bow' ? itemId(part) : itemId(part) + '#' + part;
    assert.deepEqual(Object.keys(defaults).sort(), garments.map(([part]) => defaultKey(part)).sort());
    for (const [part, , , , folder, scale, handScale] of garments) {
        const binding = defaults[defaultKey(part)];
        assert.deepEqual(binding, {asset: '@parts:博麗霊夢 ver3.00/' + folder, bone: '', stow: false,
            x: 0, y: 0, z: 0, pitch: 0, yaw: 0, roll: 0, scale, centerPivot: true, handScale});
        const model = path.join(root, '3d-skin/部件库', binding.asset.slice('@parts:'.length), 'model.pmx');
        assert.ok(fs.statSync(model).isFile(), model);
        assert.equal(fs.readFileSync(model).toString('ascii', 0, 4), 'PMX ', model);
    }
});

test('all selectors and transition references resolve against the live Reimu PMX in MmdSkin coordinates', () => {
    assert.ok(profile.models.includes('博麗霊夢 ver3.00 · 触摸与战损'));
    const pmx = readPmx(path.join(root, '3d-skin/EntityPlayer', '博麗霊夢 ver3.00 · 触摸与战损', 'model.pmx'));
    const morphed = new Set(pmx.morphs), bones = new Set(pmx.bones.map(bone => bone.name));
    const matcher = pattern => pattern ? new RegExp(`^(?:${pattern})$`) : null;
    for (const [name, selector] of Object.entries(profile.parts)) {
        const materialPattern = matcher(selector.material), bonePattern = matcher(selector.bone);
        const materials = pmx.materials.filter((m, index) => (!materialPattern || materialPattern.test(m.name)) &&
            (selector.material_index === undefined || selector.material_index === index));
        assert.ok(materials.length, name);
        if (bonePattern) assert.ok([...bones].some(bone => bonePattern.test(bone)), name);
        const {rest_min: min, rest_max: max} = selector;
        assert.equal(!!min, !!max, name);
        if (min) assert.ok(min.length === 3 && max.length === 3 &&
            min.every((n, i) => Number.isFinite(n) && Number.isFinite(max[i]) && n <= max[i]), name);
        const sides = new Set();
        for (const material of materials) {
            let hits = 0;
            for (const vertexId of material.ids) {
                const vertex = pmx.vertices[vertexId], [x, y, z] = vertex.position;
                if (min && ![x, y, -z].every((n, i) => min[i] <= n && n <= max[i])) continue;
                const dominant = vertex.indices[vertex.weights.indexOf(Math.max(...vertex.weights))];
                const bone = pmx.bones[dominant]?.name;
                if (bonePattern && !bonePattern.test(bone)) continue;
                hits++;
                if (name === 'feet_mount') sides.add(bone[0]);
            }
            assert.ok(hits > 0, `${name} has no matching rest vertices on ${material.name}`);
        }
        if (name === 'feet_mount') assert.deepEqual(sides, new Set(['左', '右']));
    }
    assert.equal(rules.size, profile.transitions.length, 'duplicate rule ID');
    const unitWeight = n => Number.isFinite(n) && n >= 0 && n <= 1;
    for (const rule of rules.values()) {
        assert.match(rule.id, /^rest:reimu_[a-z_]+$/);
        assert.ok(Object.hasOwn(profile.parts, rule.part), rule.id);
        assert.notEqual(!!rule.set_morph, !!rule.hold_pose, rule.id);
        if (rule.gesture === 'ctrl') {
            assert.equal(rule.direction.length, 3);
            assert.ok(rule.direction.every(Number.isFinite) && Math.hypot(...rule.direction) > 0);
            assert.ok(rule.threshold > 0 && rule.threshold <= 256);
        } else if (rule.gesture === 'alt') {
            assert.ok(morphed.has(rule.input_morph) && unitWeight(rule.threshold), rule.id);
        } else {
            assert.equal(rule.gesture, 'item_use');
            assert.ok(drag.items.includes(rule.item), rule.id);
        }
        if (rule.set_morph) {
            const {name, from = 0, to = 1} = rule.set_morph;
            assert.ok(morphed.has(name) && unitWeight(from) && unitWeight(to) && from !== to, rule.id);
        }
        if (rule.hold_pose) {
            for (const key of ['root', 'middle', 'tip']) assert.ok(bones.has(rule.hold_pose[key]), rule.id);
            assert.ok(rule.hold_pose.ticks > 0 && rule.gesture === 'ctrl', rule.id);
        }
        for (const [name, value] of Object.entries(rule.requires_morphs || {})) {
            assert.ok(morphed.has(name) && unitWeight(value), rule.id);
        }
        for (const id of rule.requires_any_pose || []) assert.ok(rules.get(id)?.hold_pose, rule.id);
    }
});

test('each garment has exactly one remove reward and one F8 wear-back rule', () => {
    assert.equal(profile.transitions.filter(rule => rule.id.startsWith('rest:reimu_remove_')).length, 9);
    assert.equal(profile.transitions.filter(rule => rule.gesture === 'item_use').length, 9);
    assert.deepEqual(Object.keys(rewards).sort(), [
        ...garments.map(([part]) => ruleId('remove', part)),
        ruleId('remove', 'chest_wrap'), ruleId('remove', 'bloomers')
    ].sort());
    assert.deepEqual([...drag.items].sort(), [itemId('bow'), clothing.item].sort());
    for (const [part, , label, mount] of garments) {
        const item = itemId(part), morph = '隐藏·' + label;
        const remove = rules.get(ruleId('remove', part)), wear = rules.get(ruleId('wear', part));
        assert.equal(remove.gesture, 'ctrl');
        assert.equal(remove.part, part);
        assert.deepEqual(remove.set_morph, {name: morph});
        assert.deepEqual(rewards[remove.id], part === 'bow'
            ? {item, count: 1, damagePart: 'bow'} : {item, variant: part, count: 1});
        const blockers = {coat: {'隐藏·领巾': 1}, red_skirt: {'隐藏·腰带': 1},
            white_skirt: {'隐藏·红外裙': 1, '隐藏·腰带': 1}}[part];
        assert.deepEqual(wear, {id: ruleId('wear', part), gesture: 'item_use', part: mount, item,
            ...(part === 'bow' ? {} : {input_item_nbt: {rest_garment: part}}), refit_ticks: 8,
            ...(blockers && {requires_morphs: blockers}), set_morph: {name: morph, from: 1, to: 0}});
    }
    for (const [part, morph, threshold, label] of [
        ['scarf', '衣装·领巾松开', 1.6, '解下领巾'], ['obi', '衣装·腰带松开', 1.8, '解下腰带'],
        ['red_skirt', '隐藏·腰带', 2.2, '脱下红外裙'], ['white_skirt', '隐藏·红外裙', 2.2, '脱下白内裙'],
        ['shoes', null, 1.6, '脱下木屐']
    ]) {
        const remove = rules.get(ruleId('remove', part));
        assert.deepEqual(remove.direction, [0, -1, 0]);
        assert.equal(remove.threshold, threshold);
        assert.equal(remove.guide_label, label);
        const removalPrerequisites = part === 'white_skirt'
            ? {'隐藏·红外裙': 1, '隐藏·腰带': 1}
            : morph ? {[morph]: 1} : undefined;
        assert.deepEqual(remove.requires_morphs, removalPrerequisites);
        if (morph?.startsWith('衣装·')) assert.deepEqual(rules.get(ruleId('loosen', part)), {
            id: ruleId('loosen', part), gesture: 'alt', part, input_morph: morph, threshold: 0.65, set_morph: {name: morph}
        });
    }
});

test('legacy underlayer rules use NBT variants only for the model that has those morphs', () => {
    assert.deepEqual(underlayers.models, ['博麗霊夢r18·衣装迁移']);
    for (const part of ['chest_wrap', 'bloomers']) {
        const remove = underlayerRules.get(ruleId('remove', part));
        const wear = underlayerRules.get(ruleId('wear', part));
        assert.equal(remove.gesture, 'ctrl');
        assert.equal(wear.item, clothing.item);
        assert.deepEqual(wear.input_item_nbt, {rest_garment: part});
        assert.deepEqual(rewards[remove.id], {item: clothing.item, variant: part, count: 1});
        if (part === 'bloomers') {
            assert.ok(wear.requires_morphs['隐藏·红外裙']);
            assert.ok(wear.requires_morphs['隐藏·白内裙']);
        } else {
            assert.deepEqual(wear.requires_morphs, {'隐藏·外褂': 1});
        }
    }
    const v3Morphs = new Set(readPmx(path.join(root, '3d-skin/EntityPlayer',
        '博麗霊夢 ver3.00 · 触摸与战损', 'model.pmx')).morphs);
    assert.equal(v3Morphs.has('隐藏·胸前裹布'), false);
    assert.equal(v3Morphs.has('隐藏·灯笼裤'), false);
});

test('body morph rewards preserve the selected clothing variant NBT and bow item', () => {
    const given = [];
    const exported = [];
    const targetId = '71790000-0000-4000-8000-000000000001';
    const target = {uuid: targetId};
    const damage = JSON.stringify({version: 1, variant: 'red_skirt', durability: 92});
    const context = {
        Java: {loadClass(name) {
            return name === 'java.util.UUID' ? {fromString: String} : {register() {}, unregister() {}};
        }},
        JsonIO: {read(file) {
            if (file.endsWith('body_morph_rewards.json')) return rewards;
            if (file.endsWith('reimu_clothing_items.json')) return clothing;
            throw new Error('Unexpected JSON file ' + file);
        }},
        Item: {of(item, value) {
            return typeof value === 'number' ? {item, count: value} : {item, nbt: value, count: 1};
        }},
        global: {restBattleDamage: {exportGarmentDamage(entity, variant) {
            assert.equal(entity, target);
            exported.push(variant);
            return damage;
        }}},
        console: {info() {}}
    };
    vm.runInNewContext(read('kubejs/server_scripts/body_contact_morph_rewards.js'), context);
    const player = {uuid: 'player', level: {getEntity: uuid => String(uuid) === targetId ? target : null}, give(stack) { given.push(stack); }};
    assert.equal(context.global.restGrantBodyMorphReward('rest:reimu_remove_red_skirt', player, 'npc', 'drag', target), true);
    assert.equal(context.global.restGrantBodyMorphReward('rest:reimu_remove_bow', player, 'npc', 'drag', target), true);
    assert.equal(context.global.restGrantBodyMorphReward('rest:reimu_remove_coat', player, targetId, 'drag'), true);

    assert.equal(given[0].item, clothing.item);
    assert.equal(given[0].count, 1);
    assert.match(given[0].nbt, /rest_garment:"red_skirt"/);
    assert.match(given[0].nbt, /CustomModelData:6/);
    assert.match(given[0].nbt, /灵梦的红外裙/);
    assert.match(given[0].nbt, /rest_garment_damage:/);
    assert.equal(given[1].item, 'youkaishomecoming:reimu_hairband');
    assert.match(given[1].nbt, /rest_garment_damage:/);
    assert.equal(given[2].item, clothing.item);
    assert.match(given[2].nbt, /rest_garment:"coat"/);
    assert.match(given[2].nbt, /rest_garment_damage:/);
    assert.deepEqual(exported, ['red_skirt', 'bow', 'coat']);
});

test('the installed MmdSkin JAR matches the pack lock', () => {
    const current = json('mods_lock.json').mods.mmdskin;
    const installed = fs.readdirSync(path.join(root, 'mods')).filter(file => /^mmdskin-forge-.*\.jar$/.test(file));
    assert.deepEqual(installed, [current.jar]);
    const installation = fs.readFileSync(path.join(root, 'mods', current.jar));
    assert.equal(installation.length, current.bytes);
    assert.equal(createHash('sha256').update(installation).digest('hex').toLowerCase(), current.sha256.toLowerCase());
});
