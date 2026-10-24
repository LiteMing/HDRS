// SPDX-License-Identifier: AGPL-3.0-or-later
// Production callbacks and menus, controlled transport. No paid model or real NPC.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const file = [
  path.resolve(__dirname, '../examples/kubejs/server_scripts/creaturechat_jev_intent_engine.js'),
  path.resolve(__dirname, '../kubejs/server_scripts/creaturechat_jev_intent_engine.js')
].find(candidate => fs.existsSync(candidate));
assert.ok(file, 'Jev production script is not present in examples or the installed pack');
const source = fs.readFileSync(file, 'utf8');
const begin = source.indexOf('    function queryJevModelAsync(');
const end = source.indexOf('    // =========================================================================', begin);
assert(begin >= 0 && end > begin);
const isolatedSource = source.slice(0, begin) + `
    function queryJevModelAsync(systemPrompt, userPrompt, onResult) {
        var request = { systemPrompt: systemPrompt, userPrompt: userPrompt, reply: onResult,
            cancel: function(reason) { request.cancelled = reason; } };
        auditPending.push(request); return request;
    }
` + source.slice(end);
function host(initialHand) {
  const state = { now: 10000, hand: initialHand || '', fixtures: [], pending: [], behavior: [], navigationStops: 0, holds: 0, stows: 0, rejectHold: false };
  const tags = new Set();
  const level = { dimension: 'minecraft:overworld' };
  const entity = { uuid: 'audit-npc', type: 'minecraft:zombie', x: 0, y: 64, z: 0, level,
    tags: { contains: value => tags.has(value), add: value => tags.add(value), remove: value => tags.delete(value) },
    navigation: { stop: () => state.navigationStops++ } };
  const player = { uuid: 'audit-player', x: 2, y: 64, z: 0, level };
  const helper = {
    registerPerceptionProducer() {},
    getBehaviorStateJson: () => JSON.stringify({ found: true }),
    emitPerceptionFixture: (id, value) => { state.fixtures.push(JSON.parse(value)); return null; },
    onPlayerSendMessage: fn => state.send = fn,
    onPlayerReceiveMessage: fn => state.receive = fn,
    executeBehavior: (player, id, action) => { state.behavior.push(action); return true; }
  };
  const backpack = {
    getMainHandItem: () => ({ isEmpty: () => !state.hand, getName: () => ({ getString: () => state.hand }) }),
    holdItem: () => { state.holds++; if (state.rejectHold) return { success: false, reason: 'slot_changed' }; state.hand = 'sword'; return { success: true }; },
    stowItem: () => { state.stows++; state.hand = ''; return { success: true }; }
  };
  const record = { itemId: 'minecraft:diamond_sword', displayName: 'sword', count: 1 };
  const classes = {
    'com.owlmaddie.events.KubeJSEventHelper': helper,
    'com.owlmaddie.items.GiftPoolManager': {
      getInstance: () => ({ getOrCreatePool: () => ({ size: () => 1, get: () => record }) }),
      giftRecordToStack: () => ({ isEmpty: () => true })
    }
  };
  class Clock extends Date { static now() { return state.now; } }
  const sandbox = { global: { cchatBackpack: backpack }, Date: Clock, auditPending: state.pending,
    Utils: { server: {} }, console: { info() {}, warn() {}, error() {} },
    Java: { loadClass: name => { if (!(name in classes)) throw Error('optional class absent: ' + name); return classes[name]; } } };
  vm.createContext(sandbox);
  vm.runInContext(isolatedSource, sandbox, { filename: file });
  return { state, entity, player, tags, record, global: sandbox.global,
    decide(message) { sandbox.global.jevEngine.handlePreReflex(entity, player, message); return state.pending.at(-1); },
    option(id) {
      const menu = sandbox.global.jevEngine.buildDiscreteActionMenu(entity, player, null);
      return Number(Object.keys(menu.optionMap).find(key => menu.optionMap[key].actionId === id));
    },
    speak(text) { sandbox.global.jevEngine.handlePostDialogueReconciliation(entity, player, text); }
  };
}

test('Chat first restarts the pending decision with actual dialogue and rejects the old callback', () => {
  const h = host(), hold = h.option('HOLD_ITEM'), old = h.decide('take the sword out');
  h.state.now += 1000;
  h.speak('I refuse to take it out.');
  assert.equal(old.cancelled, 'dialogue_updated');
  assert.equal(h.state.pending.length, 2);
  assert.match(h.state.pending.at(-1).userPrompt, /I refuse/);
  old.reply(String(hold));
  assert.equal(h.state.hand, '');
  h.state.pending.at(-1).reply('0');
  assert.equal(h.state.fixtures.length, 1);
});

test('new turns cancel older results and a reply is correlated only with the live turn', () => {
  const h = host(), hold = h.option('HOLD_ITEM'), wait = h.option('STAND_STILL');
  const old = h.decide('take the sword out');
  const latest = h.decide('wait');
  assert.equal(old.cancelled, 'superseded');
  old.reply(String(hold));
  h.speak('reply for the live turn');
  h.state.pending.at(-1).reply(String(wait));
  assert.equal(h.state.navigationStops, 1);
  assert.equal(h.state.fixtures.length, 1);
});

test('lease, dimension, distance, death, disable and body ownership suppress late actions', () => {
  for (const mutate of [h => h.state.now += 5000, h => h.player.level = { dimension: 'minecraft:the_nether' },
    h => h.player.x = 1000, h => h.entity.isAlive = () => false,
    h => h.global.jevEngine.config.enabled = false, h => h.tags.add('cchat_director_occupied'),
    h => h.global.cchatStoryTaskLeases = { 'audit-npc': {} }]) {
    const h = host(), wait = h.option('STAND_STILL'), request = h.decide('wait');
    mutate(h); request.reply(String(wait));
    assert.equal(h.state.navigationStops, 0);
    assert.equal(h.state.fixtures.length, 0);
  }
});

test('only explicit execution success becomes a success fact', () => {
  const h = host(), hold = h.option('HOLD_ITEM');
  h.state.rejectHold = true;
  h.decide('take it out').reply(String(hold));
  assert.equal(h.state.holds, 1);
  assert.match(h.state.fixtures.at(-1).summary, /失败.*slot_changed/);
  const sit = host();
  sit.decide('sit').reply(String(sit.option('SIT_DOWN')));
  assert.match(sit.state.fixtures.at(-1).summary, /失败.*sit_api_unavailable/);
  sit.global.cchatFSM.registerGlobalAction('NO_RECEIPT', 'no receipt', () => {});
  assert.equal(sit.global.cchatFSM.enterAction(sit.entity, sit.player, 'NO_RECEIPT').success, false);
});

test('regret can only stow the item equipped by this turn, after a successful hold', () => {
  const h = host();
  h.decide('take it out').reply(String(h.option('HOLD_ITEM')));
  h.speak('I changed my mind');
  h.state.hand = 'new-item-from-scene';
  h.state.pending.at(-1).reply('1');
  assert.equal(h.state.hand, 'new-item-from-scene');
  assert.equal(h.state.stows, 0);
  const good = host();
  good.decide('take it out').reply(String(good.option('HOLD_ITEM')));
  good.speak('I changed my mind'); good.state.pending.at(-1).reply('1');
  assert.equal(good.state.stows, 1);
  const unrelated = host('pre-existing');
  unrelated.decide('hello').reply('0'); unrelated.speak('no');
  unrelated.state.pending.at(-1).reply('0');
  assert.equal(unrelated.state.stows, 0);
});

test('strict output parser refuses reasoning, decimals, signs, fences and unknown choices', () => {
  for (const raw of ['Option 7 is wrong; choose 0', '7.0', '+7', '```7```', 'keep', '-1', '9999', null]) {
    const h = host(); h.decide('hello').reply(raw);
    assert.equal(h.state.behavior.length, 0);
    assert.equal(h.state.fixtures.length, 0);
  }
});

test('registered creator actions are in the menu; inventory/state changes invalidate captured options', () => {
  const h = host(); let called = 0;
  h.global.cchatFSM.registerGlobalAction('CREATOR_ACTION', 'Creator action', () => { called++; return { success: true }; });
  h.decide('custom').reply(String(h.option('CREATOR_ACTION')));
  assert.equal(called, 1);
  const changed = host(), request = changed.decide('hold');
  changed.record.itemId = 'minecraft:dirt'; request.reply(String(changed.option('HOLD_ITEM')));
  assert.equal(changed.state.holds, 0);
  const occupied = host(); occupied.tags.add('cchat_director_occupied');
  assert.equal(occupied.global.cchatFSM.enterAction(occupied.entity, occupied.player, 'STAND_STILL').success, false);
  assert.equal(occupied.global.cchatFSM.exitCurrentState(occupied.entity), false);
});

test('reload cancels in-flight requests; auto generated chat never starts a decision', () => {
  const h = host(), request = h.decide('hold');
  h.global.jevEngine.cancelAll('reload'); request.reply(String(h.option('HOLD_ITEM')));
  assert.equal(request.cancelled, 'reload'); assert.equal(h.state.holds, 0);
  const auto = host();
  auto.state.send({ isAutoGenerated: () => true, getMessage: () => 'script speech', getEntity: () => auto.entity, getPlayer: () => auto.player });
  assert.equal(auto.state.pending.length, 0);
});

test('different players cannot reconcile each other and old fixtures never overwrite the latest turn', () => {
  const h = host(), old = h.decide('hold'), wait = h.option('STAND_STILL');
  h.player.uuid = 'second-player';
  const latest = h.decide('wait'); latest.reply(String(wait)); old.reply(String(h.option('HOLD_ITEM')));
  assert.equal(h.state.fixtures.length, 1);
  assert.equal(h.state.fixtures[0].playerId, 'second-player');
  assert.equal(h.state.fixtures[0].dimension, 'minecraft:overworld');
  assert.equal(h.state.hand, '');
});
