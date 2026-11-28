// Run in installed Rhino after the camera lifecycle fixtures.
reset(); state.classic = false; combatSession(false); tick(); state.mc.level = {};
var submitted = [], built = 0, ordinary = [], promptTick;
var cameraTick = state.tick, priorLoad = Java.loadClass;
var promptApi = {
  addDesc: function(description) {
    built++;
    var builder = { description: description,
      forKey: function(key) { this.key = key; return this; },
      withKeyAlias: function(alias) { this.alias = alias; return this; },
      withCustom: function() { return this; },
      toGroup: function(group) { submitted.push({ group: group, key: this.key, alias: this.alias, description: this.description }); return this; }
    };
    return builder;
  },
  custom: function(group, key, description) { ordinary.push({ group: group, key: key, description: description }); }
};
Java.loadClass = function(name) {
  if (name === 'com.mafuyu404.smartkeyprompts.SmartKeyPrompts') return promptApi;
  if (name === 'com.mafuyu404.smartkeyprompts.init.Utils') return { getKeyByDesc: function(desc) { return 'remapped:' + desc; } };
  return priorLoad(name);
};
ClientEvents.tick = function(fn) { promptTick = fn; };
eval(PROMPTS_SCRIPT);
function hints() { submitted = []; ordinary = []; promptTick({ player: Client.player }); }
hints(); assert(submitted.length === 1 && submitted[0].alias === 'Shift + F5', 'manual toggle hint without camera');
assert(ordinary.length === 3 && ordinary[0].key === 'remapped:key.youkaishomecoming.target_lock'
  && ordinary[1].key === 'remapped:key.youkaishomecoming.target_cycle'
  && ordinary[2].key === 'remapped:key.youkaishomecoming.mouse_move_cycle', 'combat prompts follow YH key remaps');
global.yhFollowCameraToggle(); cameraTick({ player: Client.player }); hints();
assert(submitted.length === 5 && ordinary.length === 3, 'camera controls accompany YH combat prompts');
assert(submitted.some(function(x) { return x.alias === '中键 + 滚轮' && x.key === 'key.mouse.middle'; }), 'height modifier prompt');
assert(submitted.some(function(x) { return x.description === '恢复当前视角默认值'; }), 'reset hint refers to current profile');
var once = built; hints(); assert(built === once, 'hint builders are reused');
state.mc.screen = {}; hints(); assert(submitted.length === 0 && ordinary.length === 0, 'menus hide all hints');
state.mc.screen = null; state.windowActive = false; hints(); assert(submitted.length === 0, 'focus loss hides hints');
state.windowActive = true; global.yhFollowCameraToggle(); cameraTick({ player: Client.player }); hints();
assert(submitted.length === 1 && ordinary.length === 3, 'camera exit restores ordinary prompts');
var PROMPT_RESULT = '6 follow-camera prompt scenarios passed (installed Rhino)';
