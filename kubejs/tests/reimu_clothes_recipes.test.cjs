const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {test} = require('node:test');
const vm = require('node:vm');
const {inflateRawSync} = require('node:zlib');

const root = path.resolve(__dirname, '../..');
const data = path.join(root, 'kubejs/data');
const shaped = 'minecraft:crafting_shaped';
const shapeless = 'minecraft:crafting_shapeless';
const clothing = JSON.parse(fs.readFileSync(path.join(root, 'kubejs/config/reimu_clothing_items.json'), 'utf8'));

// Index the installed JAR's ZIP directory and inflate JSON entries on demand.
function jar(file) {
    const bytes = fs.readFileSync(file);
    const footer = bytes.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
    assert.ok(footer >= 0, file);
    const entries = new Map();
    let offset = bytes.readUInt32LE(footer + 16);
    const count = bytes.readUInt16LE(footer + 10);
    for (let i = 0; i < count; i++) {
        assert.equal(bytes.readUInt32LE(offset), 0x02014b50, file);
        const nameLength = bytes.readUInt16LE(offset + 28);
        const name = bytes.toString('utf8', offset + 46, offset + 46 + nameLength);
        entries.set(name, {method: bytes.readUInt16LE(offset + 10), size: bytes.readUInt32LE(offset + 20),
            local: bytes.readUInt32LE(offset + 42)});
        offset += 46 + nameLength + bytes.readUInt16LE(offset + 30) + bytes.readUInt16LE(offset + 32);
    }
    return {entries, json(name) {
        assert.ok(entries.has(name), name);
        const {method, size, local} = entries.get(name);
        assert.equal(bytes.readUInt32LE(local), 0x04034b50, name);
        assert.ok(method === 0 || method === 8, name);
        const start = local + 30 + bytes.readUInt16LE(local + 26) + bytes.readUInt16LE(local + 28);
        const payload = bytes.subarray(start, start + size);
        return JSON.parse((method === 8 ? inflateRawSync(payload) : payload).toString('utf8'));
    }};
}

const vanilla = jar(path.join(root, path.basename(root) + '.jar'));
assert.equal(vanilla.json('version.json').id, '1.20.1');
const vanillaRecipes = new Map([...vanilla.entries.keys()]
    .filter(name => /^data\/minecraft\/recipes\/.+\.json$/.test(name))
    .map(name => [name.replace(/^data\/minecraft\/recipes\/(.+)\.json$/, 'minecraft:$1'), vanilla.json(name)]));
const tagMembers = new Map();
function itemsForTag(id) {
    if (!tagMembers.has(id)) {
        const [namespace, name] = id.split(':');
        // Forge's iron ingot tag used by the maid chair; garment inputs are all vanilla.
        const values = id === 'forge:ingots/iron' ? ['minecraft:iron_ingot'] :
            vanilla.json('data/' + namespace + '/tags/items/' + name + '.json').values;
        tagMembers.set(id, values.flatMap(value => {
            const member = typeof value === 'string' ? value : value.id;
            return member.startsWith('#') ? itemsForTag(member.slice(1)) : [member];
        }));
    }
    return tagMembers.get(id);
}

function itemsFor(ingredient) {
    if (Array.isArray(ingredient)) return ingredient.flatMap(itemsFor);
    return ingredient.item ? [ingredient.item] : itemsForTag(ingredient.tag);
}

function orientations(recipe) {
    const cells = recipe.pattern.flatMap((row, y) =>
        [...row].flatMap((symbol, x) => symbol === ' ' ? [] : [{x, y}]));
    const left = Math.min(...cells.map(cell => cell.x)), right = Math.max(...cells.map(cell => cell.x));
    const top = Math.min(...cells.map(cell => cell.y)), bottom = Math.max(...cells.map(cell => cell.y));
    const rows = recipe.pattern.slice(top, bottom + 1).map(row => [...row.slice(left, right + 1)].map(symbol =>
        symbol === ' ' ? [] : [...new Set(itemsFor(recipe.key[symbol]))].sort()));
    return [rows, rows.map(row => row.slice().reverse())];
}

function overlap(left, right) {
    return left.length === 0 ? right.length === 0 : left.some(item => right.includes(item));
}

function sameGrid(left, right) {
    return left.length === right.length && left[0].length === right[0].length &&
        left.every((row, y) => row.every((cell, x) => overlap(cell, right[y][x])));
}

function sameIngredients(cells, ingredients) {
    if (cells.length !== ingredients.length) return false;
    if (!cells.length) return true;
    return ingredients.some((choices, i) => overlap(cells[0], choices) &&
        sameIngredients(cells.slice(1), ingredients.filter((_, j) => i !== j)));
}

function localRecipe(relative) {
    return JSON.parse(fs.readFileSync(path.join(data, relative), 'utf8'));
}

const registeredItems = new Set();
vm.runInNewContext(fs.readFileSync(path.join(root, 'kubejs/startup_scripts/reimu_clothes_items.js'), 'utf8'), {
    StartupEvents: {registry(type, register) {
        assert.equal(type, 'item');
        register({create(id) {
            assert.equal(id, 'reimu_clothing');
            assert.ok(!registeredItems.has(id), id);
            registeredItems.add(id);
            return {displayName() { return this; }, maxStackSize() { return this; }, texture() { return this; }};
        }});
    }}
});
const garments = new Map(Object.keys(clothing.variants).map(variant =>
    ['reimu_' + variant, localRecipe('kubejs/recipes/reimu_' + variant + '.json')]));

function expectedNbt(variant) {
    const data = clothing.variants[variant];
    const nameJson = JSON.stringify({text: data.displayName});
    return '{rest_garment:' + JSON.stringify(variant) + ',CustomModelData:' + data.customModelData
        + ',display:{Name:' + JSON.stringify(nameJson) + '}}';
}

test('one registered clothing item receives ten valid recipes with distinct NBT variants', () => {
    assert.deepEqual([...registeredItems], ['reimu_clothing']);
    assert.equal(garments.size, 10);
    for (const [id, recipe] of garments) {
        assert.equal(recipe.type, shaped, id);
        const variant = id.slice('reimu_'.length);
        assert.deepEqual(recipe.result, {item: clothing.item, count: 1, nbt: expectedNbt(variant)}, id);
        const {pattern, key} = recipe;
        assert.ok(Array.isArray(pattern) && pattern.length >= 1 && pattern.length <= 3, id);
        const width = pattern[0].length;
        assert.ok(width >= 1 && width <= 3 && pattern.every(row => typeof row === 'string' && row.length === width), id);
        const used = new Set(pattern.join('').replace(/ /g, ''));
        assert.ok(used.size > 0, id);
        assert.deepEqual([...used].sort(), Object.keys(key).sort(), id);
        for (const ingredient of Object.values(key)) {
            const [field] = Object.keys(ingredient);
            assert.equal(Object.keys(ingredient).length, 1, id);
            assert.ok(field === 'item' || field === 'tag', id);
            assert.match(ingredient[field], /^minecraft:[a-z0-9_]+(?:\/[a-z0-9_]+)*$/, id);
            assert.ok(itemsFor(ingredient).length, id);
            for (const item of itemsFor(ingredient)) {
                assert.ok(item.startsWith('minecraft:') &&
                    vanilla.entries.has('assets/minecraft/models/item/' + item.slice('minecraft:'.length) + '.json'), item);
            }
        }
    }
});

test('KubeJS data recipes leave the Youkai Homecoming hairband recipe alone', () => {
    const hairband = 'youkaishomecoming:reimu_hairband';
    for (const entry of fs.readdirSync(data, {recursive: true})) {
        if (!/^[^/\\]+[/\\]recipes[/\\].+\.json$/.test(entry)) continue;
        assert.notEqual(entry.replaceAll('\\', '/'), 'youkaishomecoming/recipes/reimu_hairband.json');
        const result = localRecipe(entry).result;
        assert.notEqual(typeof result === 'string' ? result : result?.item || result?.id, hairband, entry);
    }
});

test('trimmed canonical signatures detect mirrors, padding and renamed keys', () => {
    const signature = recipe => orientations(recipe).map(grid => JSON.stringify(grid)).sort()[0];
    const red = {item: 'minecraft:red_wool'}, string = {item: 'minecraft:string'};
    assert.equal(signature({pattern: ['AB'], key: {A: red, B: string}}),
        signature({pattern: ['   ', ' YX'], key: {X: red, Y: string}}));
    const bySignature = new Map();
    for (const [id, recipe] of garments) {
        const key = signature(recipe);
        assert.ok(!bySignature.has(key), id + ' mirrors ' + bySignature.get(key));
        bySignature.set(key, id);
    }
});

test('garments do not match each other or any of the 590 vanilla shaped recipes in either orientation', () => {
    const vanillaShaped = [...vanillaRecipes].filter(([, recipe]) => recipe.type === shaped);
    assert.equal(vanillaShaped.length, 590);
    const others = vanillaShaped.map(([id, recipe]) => [id, orientations(recipe)]);
    for (const [id, recipe] of garments) {
        const [grid] = orientations(recipe);
        for (const [other, grids] of others)
            assert.ok(!grids.some(candidate => sameGrid(grid, candidate)), 'kubejs:' + id + ' overlaps ' + other);
        others.push(['kubejs:' + id, orientations(recipe)]);
    }
});

test('garments do not match the sewing needle, massage ball, ordinary hat or maid chair', () => {
    const compare = new Map([
        ['kubejs:sewing_needle', localRecipe('kubejs/recipes/sewing_needle.json')],
        ['kubejs:massage_ball', localRecipe('kubejs/recipes/massage_ball.json')]
    ]);
    const mods = fs.readdirSync(path.join(root, 'mods'));
    for (const [namespace, item, prefix] of [
        ['arcadiandream', 'ordinary_hat', 'arcadiandream-'],
        ['touhou_little_maid', 'chair', 'touhoulittlemaid-']
    ]) {
        const matches = mods.filter(file => file.includes(prefix) && file.endsWith('.jar'));
        assert.equal(matches.length, 1, namespace);
        compare.set(namespace + ':' + item, jar(path.join(root, 'mods', matches[0]))
            .json('data/' + namespace + '/recipes/' + item + '.json'));
    }
    for (const [other, recipe] of compare) {
        assert.ok(recipe.type === shaped || recipe.type === shapeless, other);
        for (const [id, garment] of garments) {
            const [grid] = orientations(garment);
            const collision = recipe.type === shaped ? orientations(recipe).some(candidate => sameGrid(grid, candidate)) :
                sameIngredients(grid.flat().filter(cell => cell.length), recipe.ingredients.map(itemsFor));
            assert.ok(!collision, 'kubejs:' + id + ' overlaps ' + other);
        }
    }
});
