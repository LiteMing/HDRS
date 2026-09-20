// SPDX-FileCopyrightText: 2026 LiteMing
// SPDX-License-Identifier: AGPL-3.0-or-later
// Full script initialization and event dispatch on the installed Rhino engine.
// Host doubles do not reproduce Forge event wiring or KubeJS's class filter.
var global, Java, ServerEvents, PlayerEvents, ItemEvents, EntityEvents, CreatureChatEvents, console;
var handlers, warnings, errors, reports, dirs, tagHandler, buttons;
var exit = {};

function check(value, message) { if (!value) throw new Error(message); }
function ResourceLocation(a, b) { this.id = b ? a + ':' + b : String(a); }
ResourceLocation.prototype.toString = function () { return this.id; };
function JsonObject() {}
JsonObject.prototype.addProperty = function (key, value) { this[key] = value; };
JsonObject.prototype.add = JsonObject.prototype.addProperty;
function JsonArray() { this.values = []; }
JsonArray.prototype.add = function (value) { this.values.push(value); };

function load() {
    handlers = []; warnings = []; errors = []; reports = []; dirs = []; buttons = [];
    global = { reimuFeedBridge: { getFeedCD: function () { return 0; } } };
    var noop = function () {};
    console = { info: noop, warn: function (s) { warnings.push(String(s)); }, error: function (s) { errors.push(String(s)); } };
    ServerEvents = { loaded: noop, unloaded: noop, tick: noop,
        tags: function (kind, callback) { check(kind === 'item', 'item tags expected'); tagHandler = callback; } };
    PlayerEvents = { loggedIn: noop };
    EntityEvents = { hurt: noop };
    ItemEvents = { entityInteracted: function (callback) { handlers.push(callback); } };
    CreatureChatEvents = {};
    var classes = {
        'java.util.UUID': {},
        'net.minecraft.resources.ResourceLocation': ResourceLocation,
        'net.minecraft.world.InteractionHand': { MAIN_HAND: 'MAIN_HAND' },
        'net.minecraft.world.item.UseAnim': { DRINK: 'DRINK' },
        'net.minecraft.world.item.ItemStack': {},
        'net.minecraft.tags.TagKey': { create: function (registry, id) { return id; } },
        'net.minecraft.core.registries.Registries': { ITEM: 'item' },
        'net.minecraftforge.registries.ForgeRegistries': { ENTITY_TYPES: { getKey: function (type) { return type; } } },
        'net.minecraft.world.level.storage.LevelResource': {},
        'com.google.gson.JsonObject': JsonObject,
        'com.google.gson.JsonArray': JsonArray,
        'dev.latvian.mods.kubejs.util.JsonIO': { write: function (file, data) { reports.push({ file: file, data: data }); } },
        'dev.latvian.mods.kubejs.KubeJSPaths': { dir: function (file) { dirs.push(file); } },
        'net.minecraft.network.chat.Component': {},
        'com.owlmaddie.items.GiftPoolManager': { getInstance: function () { return { getPoolSnapshot: function () { return Host.emptyList(); } }; } },
        'dev.xkmc.youkaishomecoming.init.registrate.YHCriteriaTriggers': {},
        'com.owlmaddie.events.KubeJSEventHelper': { registerCustomInteraction: function (id) {
            buttons.push(id); return { isSuccess: function () { return true; } };
        } }
    };
    Java = { loadClass: function (name) {
        if (classes[name]) return classes[name];
        throw new Error('Unavailable host class: ' + name);
    } };
    eval(String(Host.script('reimu_food_catalog')));
    eval(String(Host.routine())); // daily listener runs first, like the pack's load order
    eval(String(Host.script('reimu_feed_quest')));
    check(handlers.length === 2, 'expected daily and feed listeners');
    check(buttons.length === 1 && buttons[0] === 'reimu:feed_status', 'GUI entry was not registered');
    check(warnings.length === 0 && errors.length === 0, 'script initialization logged an error: ' + warnings + errors);
}

function event(options) {
    options = options || {};
    var messages = [], sounds = [];
    var level = { isClientSide: !!options.client, dayTime: function () { return 15000; } };
    var target = {
        uuid: 'reimu', type: options.other ? 'minecraft:cow' : 'youkaishomecoming:shrine_maiden', level: level,
        getType: function () { return this.type; }, isLiving: function () { return true; },
        isPassenger: function () { return false; },
        persistentData: { contains: function () { return false; }, getString: function () { return ''; } },
        tags: { contains: function (tag) { return options.resting && tag === 'cchat_reimu_resting'; } },
        playSound: function () { sounds.push('sound'); }
    };
    return {
        target: target, hand: options.offhand ? 'OFF_HAND' : 'MAIN_HAND',
        item: { isEmpty: function () { return !options.held; } },
        player: { uuid: 'player', level: level, isShiftKeyDown: function () { return !options.standing; },
            tell: function (message) { messages.push(String(message)); } },
        server: { getAdvancements: function () { return { getAdvancement: function () { return null; } }; } },
        messages: messages, sounds: sounds, cancelled: false,
        cancel: function () { this.cancelled = true; throw exit; }
    };
}

function dispatch(e) {
    try { for (var i = 0; i < handlers.length; i++) handlers[i](e); }
    catch (error) { if (error !== exit) throw error; }
}

load();
for (var opts of [{}, { resting: true }]) {
    var e = event(opts);
    dispatch(e);
    check(e.cancelled && e.messages.length === 1, 'status must consume the interaction and reply once');
    check(e.messages[0].indexOf('作息与行为状态') >= 0 && e.messages[0].indexOf('灵梦灵力') >= 0,
        'expected full status formatter, got: ' + e.messages[0] + '; errors=' + errors);
    check(e.sounds.length === 0 && errors.length === 0, 'query triggered sound or swallowed EventExit');
}
for (var opts of [{ offhand: true }, { standing: true }, { held: true }, { other: true }, { client: true }]) {
    var e = event(opts);
    dispatch(e);
    check(!e.cancelled && e.messages.length === 0, 'unrelated interaction was intercepted');
}
Host.print('SCENARIO PASS silent Shift interaction, exclusions, full formatter and EventExit');

// Exercise the report writer too; a compile-only pass missed its forbidden Paths import.
tagHandler({ getElementIds: function () { return []; }, get: function () { return { getObjectIds: function () { return []; } }; } });
check(warnings.length === 0, 'catalog report warning: ' + warnings);
check(dirs.length === 1 && dirs[0] === 'kubejs/exported', 'missing directory creation');
check(reports.length === 1 && reports[0].file === 'kubejs/exported/reimu_food_catalog.json', 'missing catalog report');
check(global.reimuFoodCatalog.tagRoot === 'hcdrs:food/', 'wrong tag namespace');
Host.print('SCENARIO PASS catalog initialization and report callback without java.nio imports');
