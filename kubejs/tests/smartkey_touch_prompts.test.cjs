// Touch tools hand their controls to Smart Key Prompts: body_contact_prompts.js shows a held tool's own controls in
// place of the generic held-item ones, and ui_toggle.js tells the tools whether SKP is showing them at all (so the
// bottom-left hint line drops the controls only when they really are on screen).
const assert = require('node:assert/strict');
const vm = require('node:vm');
const {test} = require('node:test');
const {read} = require('./pack_files.cjs');

function promptsSetup() {
    const submitted = [], ticks = [];
    let dragState = 'HAND', shift = false;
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
    const classes = {
        Minecraft: {getInstance: () => mc}, LivingEntity: function () {}, EntityHitResult: function () {},
        BodyInteractionScreen: BodyScreen, BodyInteractionApi: {}, NearbyMmdEntities: {}, ModelCatalogEntry: {},
        KeyMappingUtil: {getBoundKey: b => ({getName: () => b.name})}, KeyPrompt, DragClient: {state: () => dragState},
        Screen: {hasShiftDown: () => shift, hasControlDown: () => false, hasAltDown: () => false}
    };
    const global = {};
    const ctx = vm.createContext({global, Object, Array, String, Number, Math, JSON,
        Platform: {isLoaded: id => id !== 'creaturechat'},
        Java: {loadClass: name => classes[name.split('.').pop()]},
        ClientEvents: {tick: fn => ticks.push(fn)}});
    vm.runInContext(read('client_scripts/smartkey/body_contact_prompts.js'), ctx);
    return {global, submitted, tick() { submitted.length = 0; ticks.forEach(fn => fn({})); return submitted.slice(); },
        hold(state) { dragState = state; }, setShift(v) { shift = v; }};
}

test('a held touch tool shows its own controls through SKP, mapped to real keys; other items keep the generic ones', () => {
    const f = promptsSetup();
    f.hold('HOLD');
    let rows = null;
    f.global.restFeedingClient = {controls: () => rows};
    // No tool of its own: the generic held-item prompts.
    assert.ok(f.tick().some(p => p.desc === '使用物品'));
    // The bandage's controls replace them, keys spelled as SKP keys and the label shown as written.
    rows = [['left', '左键', '加点'], ['right', '右键', '确认'], ['shift+right', 'Shift+右键', '收回上一段']];
    const shown = f.tick();
    assert.ok(!shown.some(p => p.desc === '使用物品'), 'no generic held prompts');
    const tool = shown.filter(p => ['加点', '确认', '收回上一段'].includes(p.desc));
    assert.deepEqual(tool.map(p => p.key), ['key.mouse.left', 'key.mouse.right', 'key.keyboard.left.shift+key.mouse.right']);
    assert.deepEqual(tool.map(p => p.alias), ['左键', '右键', 'Shift+右键']);
    assert.ok(shown.every(p => p.group === 'rest_body_contact'));
    assert.ok(shown.some(p => p.desc === '放回物品') && shown.some(p => p.desc === '平移镜头'), 'put away and camera stay');
    // Item Drag's own keys, from the player's bindings, while holding anything.
    const items = shown.filter(p => ['换副手', '放入副手', '背包'].includes(p.desc));
    assert.deepEqual(items.map(p => p.key), ['key.keyboard.f', 'key.keyboard.left.alt', 'key.keyboard.e']);
    // Shift keeps the tool's controls (Shift+右键 is the tool's) and adds the wheel adjustments.
    f.setShift(true);
    const shifted = f.tick();
    assert.ok(shifted.some(p => p.desc === '收回上一段') && shifted.some(p => p.desc === '整体缩放物品'));
    // A failing tool falls back to the generic prompts instead of breaking the tick.
    f.global.restFeedingClient = {controls: () => { throw new Error('boom'); }};
    f.setShift(false);
    assert.ok(f.tick().some(p => p.desc === '使用物品'));
    // Empty hands: gestures as before, whatever a tool would say.
    f.hold('HAND');
    f.global.restFeedingClient = {controls: () => [['left', '左键', '加点']]};
    const hand = f.tick();
    assert.ok(hand.some(p => p.desc === '抚摸') && !hand.some(p => p.desc === '加点'));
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

test('Item Drag draws no key line of its own in touch mode; its adjust values stay', () => {
    for (const lang of ['zh_cn', 'en_us']) {
        const override = JSON.parse(read('assets/itemdrag/lang/' + lang + '.json'));
        assert.equal(override['itemdrag.held.hint'], '');
        assert.equal(override['itemdrag.adjust.hint'], '');
        assert.ok(!('itemdrag.adjust.size' in override), 'values while scrolling are status, not keys');
    }
});
