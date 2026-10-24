// Characterization of the current Jev defects, not desired-behavior regressions.
// Uses production menus/callbacks/actions with controlled asynchronous transport.
// No network, real NPC, installed script edits or server reload.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '../..');
const file = path.join(root, 'kubejs/server_scripts/creaturechat_jev_intent_engine.js');
const source = fs.readFileSync(file, 'utf8');
const begin = source.indexOf('    function queryJevModelAsync(');
const end = source.indexOf('    // =========================================================================', begin);
assert(begin >= 0 && end > begin, 'Production transport anchors changed');
const isolatedSource = source.slice(0, begin) + `
    function queryJevModelAsync(systemPrompt, userPrompt, onResult) {
        auditPending.push({ systemPrompt: systemPrompt, userPrompt: userPrompt, reply: onResult });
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
  return { state, entity, player, tags, global: sandbox.global,
    decide(message) { sandbox.global.jevEngine.handlePreReflex(entity, player, message); return state.pending.at(-1); },
    option(id) {
      const menu = sandbox.global.jevEngine.buildDiscreteActionMenu(entity, player, null);
      return Number(Object.keys(menu.optionMap).find(key => menu.optionMap[key].actionId === id));
    },
    speak(text) { sandbox.global.jevEngine.handlePostDialogueReconciliation(entity, player, text); }
  };
}

const findings = [];
function reproduce(id, run) { run(); findings.push(id); console.log('REPRODUCED ' + id); }

reproduce('chat_refusal_before_late_hold_is_not_reconciled', () => {
  const h = host(), hold = h.option('HOLD_ITEM'), request = h.decide('take the sword out');
  h.state.now += 1000;
  h.speak('I refuse to take it out.');
  assert.equal(h.state.pending.length, 1, 'Empty-hand early return dispatches no Jev3');
  h.state.now += 1500;
  request.reply(String(hold));
  assert.equal(h.state.hand, 'sword', 'Late Jev1 executes despite spoken refusal');
  assert.equal(h.state.stows, 0);
});

reproduce('older_turn_mutates_body_after_newer_turn_completed', () => {
  const h = host(), hold = h.option('HOLD_ITEM'), wait = h.option('STAND_STILL');
  const older = h.decide('take the sword out');
  h.state.now += 50;
  const newer = h.decide('forget that and wait here');
  newer.reply(String(wait));
  assert(h.tags.has('cchat_waiting'));
  h.state.now += 2000;
  older.reply(String(hold));
  assert.equal(h.state.hand, 'sword');
  assert.equal(h.state.fixtures.length, 2);
  assert.equal(h.state.fixtures[0].fixtureId, h.state.fixtures[1].fixtureId, 'Old turn writes same fixture identity');
});

reproduce('player_out_of_range_or_changed_dimension_does_not_expire_action', () => {
  const h = host(), wait = h.option('STAND_STILL'), request = h.decide('wait here');
  h.player.x = 1000;
  h.player.level = { dimension: 'minecraft:the_nether' };
  h.state.now += 7000; // Still below the real request timeout of 8 seconds.
  request.reply(String(wait));
  assert(h.tags.has('cchat_waiting'));
  assert.equal(h.state.navigationStops, 1);
  assert.equal(h.state.fixtures[0].dimension, 'minecraft:the_nether', 'Fixture uses player dimension for old NPC action');
});

reproduce('rejected_hold_still_emits_success_fact', () => {
  const h = host(), hold = h.option('HOLD_ITEM');
  h.state.rejectHold = true;
  h.decide('take the sword out').reply(String(hold));
  assert.equal(h.state.hand, '');
  assert.equal(h.state.holds, 1);
  assert(h.state.fixtures.at(-1).summary.includes('该动作已在现实中自然发生'));
});

reproduce('missing_sit_handler_still_emits_success_fact', () => {
  const h = host(), sit = h.option('SIT_DOWN');
  assert.equal(h.global.reimuTea, undefined);
  h.decide('sit down').reply(String(sit));
  assert(h.state.fixtures.at(-1).summary.includes('该动作已在现实中自然发生'));
});

reproduce('jev3_reconciliation_can_stow_an_unrelated_new_item', () => {
  const h = host('old-item');
  h.decide('I want your old item');
  h.speak('No, I will not give you that old item.');
  const reconciliation = h.state.pending.at(-1);
  h.state.hand = 'new-item-from-scene';
  reconciliation.reply('1');
  assert.equal(h.state.hand, '');
  assert.equal(h.state.stows, 1);
});

reproduce('numeric_parser_executes_first_digit_even_when_output_chooses_keep', () => {
  const h = host(), follow = h.option('FOLLOW');
  h.decide('ordinary small talk').reply('Option ' + follow + ' is inappropriate; I choose 0.');
  assert(h.state.behavior.includes('FOLLOW'));
});

reproduce('studio_body_owner_does_not_guard_jev_navigation_stop', () => {
  const h = host(), wait = h.option('STAND_STILL');
  h.tags.add('cchat_director_occupied');
  h.global.cchatStoryTaskLeases = { 'audit-npc': 'active-story' };
  h.global.cchatDirectorRuntime = { owns: () => true };
  h.decide('stop and wait').reply(String(wait));
  assert.equal(h.state.navigationStops, 1);
  assert(h.tags.has('cchat_waiting'));
});

reproduce('registered_global_action_is_absent_from_the_generated_menu', () => {
  const h = host();
  h.global.cchatFSM.registerGlobalAction('AUDIT_CUSTOM_ACTION', 'Creator custom action', () => ({ success: true }));
  assert.equal(h.global.cchatFSM.enterAction(h.entity, h.player, 'AUDIT_CUSTOM_ACTION').success, true);
  assert(Number.isNaN(h.option('AUDIT_CUSTOM_ACTION')));
});

reproduce('builtin_jev_placeholder_cannot_receive_executor_via_current_register', () => {
  const sandbox = { global: {} };
  vm.createContext(sandbox);
  for (const name of ['cchat_fsm_contract.js', 'cchat_action_registry.js']) {
    vm.runInContext(fs.readFileSync(path.join(root, 'kubejs/server_scripts', name), 'utf8'), sandbox);
  }
  const registry = sandbox.global.cchatCapabilities;
  assert.equal(registry.canExecute('jev_evaluate'), false);
  assert.throws(() => registry.register(registry.get('jev_evaluate').descriptor, {
    start: () => ({ status: 'running' }), tick: () => ({ status: 'success' }), cleanup() {}
  }), /Duplicate capability: jev_evaluate/);
});

console.log(JSON.stringify({ characterization: 'current faults reproduced, not fixed', count: findings.length, findings,
  boundary: 'production callbacks and menus in Node VM; transport and Java host are test doubles; not a game run' }, null, 2));
