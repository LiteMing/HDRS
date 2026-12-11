// Touch tools hand their controls to Smart Key Prompts: body_contact_prompts.js shows a held tool's own controls in
// place of the generic held-item ones, reads Item Drag's structured ItemDragHints API (falling back cleanly on older
// jars), and uses lease-based hideKeyHints/showKeyHints driven by ui_toggle.js's global.skpUiShows.
const assert = require('node:assert/strict');
const vm = require('node:vm');
const {test} = require('node:test');
const {read} = require('./pack_files.cjs');

const LANG_ZH = {
    'itemdrag.key.use': '使用物品',
    'itemdrag.key.poke': '戳一下',
    'itemdrag.key.vanilla_use': '原版使用',
    'itemdrag.key.rotate_camera': '转动镜头',
    'itemdrag.key.swap_offhand': '换副手',
    'itemdrag.key.offhand_slot': '放入副手',
    'itemdrag.key.inventory': '背包',
    'itemdrag.key.put_away': '放回物品',
    'itemdrag.key.scale': '缩放物品',
    'itemdrag.key.rotate': '旋转物品',
    'itemdrag.key.offset': '偏移物品',
    'itemdrag.key.pick_axis': '选轴',
    'itemdrag.key.block_use': '取用'
};

function makeHint(keyMapping, boundKey, keyText, actionKey) {
    return {
        keyMapping: () => keyMapping,
        boundKey: () => boundKey,
        keyText: () => keyText,
        actionKey: () => actionKey
    };
}

function javaList(items) {
    return {
        size: () => items.length,
        get: i => items[i]
    };
}

function promptsSetup(opts = {}) {
    const withHintsApi = !!opts.withHintsApi;
    const submitted = [], ticks = [], loggedOut = [];
    const hintCalls = [];
    let dragState = 'HAND', shift = false, blockAction = false;
    let skpVisible = opts.skpVisible !== undefined ? opts.skpVisible : true;
    let swapBinding = opts.swapBinding || {mapping: 'key.swapOffhand', key: 'key.keyboard.f', label: 'F'};
    let invBinding = opts.invBinding || {mapping: 'key.inventory', key: 'key.keyboard.e', label: 'E'};

    function KeyPrompt(group, key, desc, custom, alias) { Object.assign(this, {group, key, desc, custom, alias}); }
    KeyPrompt.prototype.toGroup = function (group) { submitted.push({group, key: this.key, desc: this.desc, alias: this.alias}); };
    function BodyScreen() {}
    BodyScreen.OPEN = {isUnbound: () => true};
    const screen = Object.create(BodyScreen.prototype);
    Object.assign(screen, {width: 400, height: 240, cursorOnly: () => false});
    const binding = (name, label) => ({isUnbound: () => false, name, getTranslatedKeyMessage: () => ({getString: () => label})});
    const mc = {player: {isAlive: () => true, isSpectator: () => false}, level: {}, isPaused: () => false,
        isWindowActive: () => true, screen,
        options: {hideGui: false, keySwapOffhand: binding('key.keyboard.f', 'F'), keyInventory: binding('key.keyboard.e', 'E')},
        mouseHandler: {xpos: () => 200, ypos: () => 20, isMouseGrabbed: () => false},
        getWindow: () => ({getGuiScaledWidth: () => 400, getGuiScaledHeight: () => 240, getScreenWidth: () => 400, getScreenHeight: () => 240})};

    const ItemDragHints = {
        hideKeyHints(owner, millis) { hintCalls.push({op: 'hide', owner: String(owner), millis: Number(millis)}); },
        showKeyHints(owner) { hintCalls.push({op: 'show', owner: String(owner)}); },
        currentKeyHints() {
            if (dragState === 'HAND') return javaList([]);
            if (blockAction) {
                return javaList([makeHint('key.mouse.right', 'key.mouse.right', '右键', 'itemdrag.key.block_use')]);
            }
            if (shift) {
                return javaList([
                    makeHint('key.keyboard.left.shift', 'key.keyboard.left.shift', 'Shift+滚轮', 'itemdrag.key.scale'),
                    makeHint('key.keyboard.left.control', 'key.keyboard.left.control', 'Ctrl+滚轮', 'itemdrag.key.rotate'),
                    makeHint('key.keyboard.left.alt', 'key.keyboard.left.alt', 'Alt+滚轮', 'itemdrag.key.offset'),
                    makeHint('key.keyboard.x', 'key.keyboard.x', 'X/Y/Z', 'itemdrag.key.pick_axis')
                ]);
            }
            const items = [
                makeHint('key.mouse.left', 'key.mouse.left', '按住左键', 'itemdrag.key.use'),
                makeHint('key.mouse.left', 'key.mouse.left', '点一下左键', 'itemdrag.key.poke'),
                makeHint('key.mouse.right', 'key.mouse.right', '右键', 'itemdrag.key.vanilla_use'),
                makeHint('key.mouse.right', 'key.mouse.right', '右键拖动', 'itemdrag.key.rotate_camera')
            ];
            if (swapBinding) items.push(makeHint(swapBinding.mapping, swapBinding.key, swapBinding.label, 'itemdrag.key.swap_offhand'));
            items.push(makeHint('key.keyboard.left.alt', 'key.keyboard.left.alt', 'Alt+数字', 'itemdrag.key.offhand_slot'));
            if (invBinding) items.push(makeHint(invBinding.mapping, invBinding.key, invBinding.label, 'itemdrag.key.inventory'));
            items.push(makeHint('key.keyboard.escape', 'key.keyboard.escape', 'Esc', 'itemdrag.key.put_away'));
            return javaList(items);
        }
    };

    const classes = {
        Minecraft: {getInstance: () => mc}, LivingEntity: function () {}, EntityHitResult: function () {},
        BodyInteractionScreen: BodyScreen, BodyInteractionApi: {}, NearbyMmdEntities: {}, ModelCatalogEntry: {},
        KeyMappingUtil: {getBoundKey: b => ({getName: () => b.name})}, KeyPrompt, DragClient: {state: () => dragState},
        Screen: {hasShiftDown: () => shift, hasControlDown: () => false, hasAltDown: () => false},
        Component: {translatable: key => ({getString: () => LANG_ZH[key] || key})}
    };
    if (withHintsApi) classes.ItemDragHints = ItemDragHints;

    const global = {skpUiShows: () => skpVisible};
    const ctx = vm.createContext({global, Object, Array, String, Number, Math, JSON,
        Platform: {isLoaded: id => id !== 'creaturechat'},
        Java: {loadClass: name => {
            const simple = name.split('.').pop();
            if (!(simple in classes)) throw new Error('ClassNotFoundException: ' + name);
            return classes[simple];
        }},
        ClientEvents: {
            tick: fn => ticks.push(fn),
            loggedOut: fn => loggedOut.push(fn)
        }});
    const script = read('client_scripts/smartkey/body_contact_prompts.js');
    vm.runInContext(script, ctx);
    return {
        global, submitted, hintCalls,
        tick() { submitted.length = 0; ticks.forEach(fn => fn({})); return submitted.slice(); },
        reload() { ticks.length = 0; loggedOut.length = 0; vm.runInContext(script, ctx); },
        logout() { loggedOut.forEach(fn => fn({})); },
        hold(state) { dragState = state; },
        setShift(v) { shift = v; },
        setBlockAction(v) { blockAction = v; },
        setSkpVisible(v) { skpVisible = v; },
        setBindings(swap, inv) { swapBinding = swap; invBinding = inv; }
    };
}

test('fallback path without ItemDragHints (old jar) keeps generic, tool and modifier prompts without error', () => {
    const f = promptsSetup({withHintsApi: false});
    f.hold('HOLD');
    let rows = null;
    f.global.restFeedingClient = {controls: () => rows};
    assert.ok(f.tick().some(p => p.desc === '使用物品'));
    rows = [['left', '左键', '加点'], ['right', '右键', '确认'], ['shift+right', 'Shift+右键', '收回上一段']];
    const shown = f.tick();
    assert.ok(!shown.some(p => p.desc === '使用物品'), 'no generic held prompts');
    const tool = shown.filter(p => ['加点', '确认', '收回上一段'].includes(p.desc));
    assert.deepEqual(tool.map(p => p.key), ['key.mouse.left', 'key.mouse.right', 'key.keyboard.left.shift+key.mouse.right']);
    assert.deepEqual(tool.map(p => p.alias), ['左键', '右键', 'Shift+右键']);
    assert.ok(shown.every(p => p.group === 'rest_body_contact'));
    assert.ok(shown.some(p => p.desc === '放回物品') && shown.some(p => p.desc === '平移镜头'), 'put away and camera stay');
    const items = shown.filter(p => ['换副手', '放入副手', '背包'].includes(p.desc));
    assert.deepEqual(items.map(p => p.key), ['key.keyboard.f', 'key.keyboard.left.alt', 'key.keyboard.e']);
    f.setShift(true);
    const shifted = f.tick();
    assert.ok(shifted.some(p => p.desc === '收回上一段') && shifted.some(p => p.desc === '整体缩放物品'));
    f.global.restFeedingClient = {controls: () => { throw new Error('boom'); }};
    f.setShift(false);
    assert.ok(f.tick().some(p => p.desc === '使用物品'));
    f.hold('HAND');
    f.global.restFeedingClient = {controls: () => [['left', '左键', '加点']]};
    const hand = f.tick();
    assert.ok(hand.some(p => p.desc === '抚摸') && !hand.some(p => p.desc === '加点'));
});

test('ItemDragHints API drives SKP held, rebound, adjusting, tool-overlay and block-use ("右键取用") prompts', () => {
    const f = promptsSetup({
        withHintsApi: true,
        swapBinding: {mapping: 'key.swapOffhand', key: 'key.keyboard.r', label: 'R'},
        invBinding: {mapping: 'key.inventory', key: 'key.keyboard.i', label: 'I'}
    });
    f.hold('HELD');

    // Generic held item uses currentKeyHints(), including rebound player keys, with no duplicate put-away.
    const held = f.tick();
    assert.ok(held.some(p => p.desc === '使用物品' && p.alias === '按住左键'));
    assert.ok(held.some(p => p.desc === '戳一下' && p.alias === '点一下左键'));
    assert.ok(held.some(p => p.desc === '换副手' && p.key === 'key.keyboard.r' && p.alias === 'R'));
    assert.ok(held.some(p => p.desc === '背包' && p.key === 'key.keyboard.i' && p.alias === 'I'));
    assert.equal(held.filter(p => p.desc === '放回物品').length, 1, 'Esc put-away appears exactly once');

    // A held touch tool replaces generic held-item use controls while keeping swap/offhand/inventory/put-away.
    f.global.restFeedingClient = {controls: () => [['left', '左键', '加点'], ['shift+right', 'Shift+右键', '收回上一段']]};
    const withTool = f.tick();
    assert.ok(!withTool.some(p => p.desc === '使用物品' || p.desc === '戳一下' || p.desc === '原版使用'));
    assert.ok(withTool.some(p => p.desc === '加点') && withTool.some(p => p.desc === '收回上一段'));
    assert.ok(withTool.some(p => p.desc === '换副手' && p.key === 'key.keyboard.r'));
    assert.ok(withTool.some(p => p.desc === '放入副手'));
    assert.ok(withTool.some(p => p.desc === '背包' && p.key === 'key.keyboard.i'));
    assert.equal(withTool.filter(p => p.desc === '放回物品').length, 1);

    // Holding a modifier keeps tool controls and overlays ItemDragHints' wheel-adjustment entries.
    f.setShift(true);
    const adjustingWithTool = f.tick();
    assert.ok(adjustingWithTool.some(p => p.desc === '收回上一段'));
    assert.ok(adjustingWithTool.some(p => p.desc === '缩放物品' && p.alias === 'Shift+滚轮'));
    assert.ok(adjustingWithTool.some(p => p.desc === '旋转物品' && p.alias === 'Ctrl+滚轮'));
    assert.ok(adjustingWithTool.some(p => p.desc === '偏移物品' && p.alias === 'Alt+滚轮'));
    assert.ok(adjustingWithTool.some(p => p.desc === '选轴' && p.alias === 'X/Y/Z'));

    // Offered block action surfaces "右键" + "取用" in SKP (both with a touch tool and without).
    f.setShift(false);
    f.setBlockAction(true);
    const blockWithTool = f.tick();
    assert.ok(blockWithTool.some(p => p.key === 'key.mouse.right' && p.alias === '右键' && p.desc === '取用'));
    f.global.restFeedingClient = null;
    const blockPlain = f.tick();
    assert.ok(blockPlain.some(p => p.key === 'key.mouse.right' && p.alias === '右键' && p.desc === '取用'));
    assert.ok(!blockPlain.some(p => p.desc === '使用物品'));
});

test('body_contact_prompts renews hideKeyHints while SKP is visible and revokes on hide, logout and reload', () => {
    const f = promptsSetup({withHintsApi: true, skpVisible: true});
    f.hold('HELD');

    f.tick();
    assert.deepEqual(f.hintCalls, [{op: 'hide', owner: 'rest_skp', millis: 500}]);

    f.hintCalls.length = 0;
    f.setSkpVisible(false);
    f.tick();
    assert.deepEqual(f.hintCalls, [{op: 'show', owner: 'rest_skp'}]);

    f.hintCalls.length = 0;
    f.setSkpVisible(true);
    f.tick();
    assert.deepEqual(f.hintCalls, [{op: 'hide', owner: 'rest_skp', millis: 500}]);

    // Logout immediately revokes the hide lease.
    f.hintCalls.length = 0;
    f.logout();
    assert.deepEqual(f.hintCalls, [{op: 'show', owner: 'rest_skp'}]);

    // Script reload also invokes the previous instance's cleanup before re-initializing.
    f.hintCalls.length = 0;
    f.reload();
    assert.deepEqual(f.hintCalls, [{op: 'show', owner: 'rest_skp'}]);
});

function toggleSetup(position, blacklist) {
    const current = {position: () => position, blacklist: () => blacklist, scale: () => 0.8};
    const classes = {Config: {get: () => current}, SmartKeyPrompts: {}, HUD: {}, ArrayList: function () {},
        Minecraft: {getInstance: () => null}, InputConstants: {}, GLFW: {}};
    const global = {};
    const ctx = vm.createContext({global, Object, Array, String, Number, Math, JSON,
        Java: {loadClass: name => classes[name.split('.').pop()]},
        JsonIO: {read: () => null, write: () => {}}, ClientEvents: {tick: () => {}}, Text: {of: v => v}});
    vm.runInContext(read('client_scripts/smartkey/ui_toggle.js'), ctx);
    return global;
}

test('touch tools learn whether SKP shows their prompts: hidden with Tab + F or a filtered group reads as not shown', () => {
    assert.equal(toggleSetup(5, []).skpUiShows('rest_body_contact'), true);
    assert.equal(toggleSetup(2, []).skpUiShows('rest_body_contact'), false, 'Tab + F hides SKP at position 2');
    assert.equal(toggleSetup(6, []).skpUiShows('rest_body_contact'), false);
    assert.equal(toggleSetup(5, ['lock_on', 'rest_body_contact']).skpUiShows('rest_body_contact'), false, 'filtered out by category');
    assert.equal(toggleSetup(5, ['lock_on']).skpUiShows('rest_body_contact'), true);
});
