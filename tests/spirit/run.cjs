const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '../..');
const scope = {};
for (const [key, file] of Object.entries({
  SERVER_SCRIPT: 'kubejs/server_scripts/battle/00_yh_spirit.js',
  HUD_SCRIPT: 'kubejs/client_scripts/yh_spirit_hud.js',
  CONFIG_JSON: 'kubejs/config/yh_spirit.json',
  HUD_CONFIG_JSON: 'kubejs/config/yh_spirit_hud.json',
  GLIDE_SCRIPT: 'kubejs/startup_scripts/booster_gliding.js',
  BAR_SCRIPT: 'kubejs/startup_scripts/00_yh_spirit_item_bar.js',
  TOOLTIP_SCRIPT: 'kubejs/client_scripts/valkyrie_items.js',
  KEYBIND_SCRIPT: 'kubejs/client_scripts/keybind.js',
  SKP_SCRIPT: 'kubejs/client_scripts/smartkey/smartkeytest.js'
})) scope[key] = fs.readFileSync(path.join(root, file), 'utf8');
vm.runInNewContext(fs.readFileSync(path.join(__dirname, 'scenarios.js'), 'utf8'), scope, { filename: 'spirit/scenarios.js' });
console.log(scope.TEST_RESULT);
const hudBridge = fs.readFileSync(path.join(root, 'kubejs/startup_scripts/yh_spirit_hud_layout.js'), 'utf8');
const registrations=[];
const hudGlobal={};
let firstLoad=true,reserves=0;
const hudContext={global:hudGlobal, Java:{loadClass(name){
  if(name!=='dev.latvian.mods.kubejs.KubeJS')throw Error('Unexpected layout dependency');
  return {getStartupScriptManager(){return {firstLoad};}};
}},ForgeEvents:{onEvent(name,fn){registrations.push({name,fn});}}};
vm.runInNewContext(hudBridge,hudContext);
firstLoad=false;vm.runInNewContext(hudBridge,hudContext);
if(registrations.length!==1||registrations[0].name!=='net.minecraftforge.client.event.RenderGuiEvent$Pre')throw Error('Expected one early Forge frame bridge');
registrations[0].fn();
hudGlobal.yhSpiritReserveHud=()=>reserves++;registrations[0].fn();
hudGlobal.yhSpiritReserveHud=()=>reserves+=2;registrations[0].fn();
if(reserves!==3)throw Error('Layout bridge does not follow client reload');
console.log('HUD startup bridge registers once and follows client reload');
new vm.Script(fs.readFileSync(path.join(root, 'kubejs/client_scripts/windcut_model_state.js'), 'utf8'), { filename: 'windcut_model_state.js' });
// Check registration and cross-file wiring, not just isolated arithmetic.
const registry = fs.readFileSync(path.join(root, 'kubejs/startup_scripts/windcut.js'), 'utf8');
let registered;
vm.runInNewContext(registry, {
  global: { yhSpiritItemBarWidth: () => 7, yhSpiritItemBarColor: () => ({ rgb: 0x79d8dd }) },
  Text: { translatable: key => key },
  StartupEvents: { registry(type, callback) {
    if (type !== 'item') throw Error('Unexpected registry');
    callback({ create(id) {
      registered = { id };
      const builder = {};
      for (const field of ['displayName', 'maxStackSize', 'rarity', 'texture', 'barWidth', 'barColor']) builder[field] = value => {
        registered[field] = value;
        return builder;
      };
      return builder;
    } });
  } }
});
if (registered?.id !== 'windcut' || registered.maxStackSize !== 1 || registered.texture !== 'kubejs:item/windcut') throw Error('Invalid Windcut item registration');
if (registered.barWidth() !== 7 || registered.barColor().rgb !== 0x79d8dd) throw Error('Windcut resource display not wired');
const tag = JSON.parse(fs.readFileSync(path.join(root, 'kubejs/data/curios/tags/items/booster.json'), 'utf8'));
if (!tag.values.includes('kubejs:windcut') || tag.replace !== false) throw Error('Missing additive Curios slot membership');
const gliding = JSON.parse(fs.readFileSync(path.join(root, 'kubejs/data/kubejs/tags/items/gliding_boosters.json'), 'utf8'));
for (const id of ['kubejs:windcut', 'kubejs:booster_standard', 'kubejs:booster_fast', 'kubejs:booster_slow']) {
  if (!gliding.values.includes(id)) throw Error('Missing innate gliding: ' + id);
}
if (gliding.values.includes('kubejs:booster_empty')) throw Error('Empty booster must not grant flight');
if (!fs.readFileSync(path.join(root, 'kubejs/client_scripts/keybind.js'), 'utf8').includes('yhDabrDodgeQuick')) throw Error('Booster key missing quick-dodge dispatch');
if (!fs.readFileSync(path.join(root, 'kubejs/server_scripts/battle/keybinds.js'), 'utf8').includes('BOOSTER_GRANTED_FLIGHT_KEY')) throw Error('Booster flight permission is not managed');
const boosterKeyStartup = fs.readFileSync(path.join(root, 'kubejs/startup_scripts/keybind.js'), 'utf8');
if (!boosterKeyStartup.includes('$KeyMappingRegistry.register(global.boosterKey);') || boosterKeyStartup.includes('ClientEvents.init(()')) {
  throw Error('Booster key must register before Forge posts RegisterKeyMappingsEvent');
}
for (const locale of ['zh_cn', 'en_us']) {
  const lang = JSON.parse(fs.readFileSync(path.join(root, 'kubejs/assets/kubejs/lang', locale + '.json'), 'utf8'));
  for (const key of [
    'item.kubejs.windcut', 'hud.kubejs.spirit', 'tooltip.kubejs.booster.slot',
    'tooltip.kubejs.booster.empty.performance', 'tooltip.kubejs.booster.standard.performance',
    'tooltip.kubejs.booster.fast.performance', 'tooltip.kubejs.booster.slow.performance',
    'tooltip.kubejs.booster.dodge', 'tooltip.kubejs.windcut.test',
    'tooltip.kubejs.reimu_valkyrie.model', 'tooltip.kubejs.marisa_speed_gear.model'
  ]) {
    if (!lang[key]) throw Error('Missing translation ' + locale + ':' + key);
  }
}
const icon = fs.readFileSync(path.join(root, 'kubejs/assets/kubejs/textures/item/windcut.png'));
if (icon.readUInt32BE(16) !== 64 || icon.readUInt32BE(20) !== 64) throw Error('Unexpected Windcut icon dimensions');
console.log('Windcut registration, slot, localization, texture and input/dodge wiring passed');
require('./integration.cjs');
