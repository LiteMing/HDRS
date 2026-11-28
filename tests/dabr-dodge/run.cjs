const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '../..');
const files = {
  CLIENT_SCRIPT: 'kubejs/client_scripts/yh_dabr_dodge.js',
  SERVER_SCRIPT: 'kubejs/server_scripts/battle/yh_dabr_dodge.js',
  CONFIG_JSON: 'kubejs/config/yh_dabr_dodge.json',
  BOOSTER_SCRIPT: 'kubejs/server_scripts/battle/keybinds.js'
};
const scope = {};
for (const [key, file] of Object.entries(files)) scope[key] = fs.readFileSync(path.join(root, file), 'utf8');
vm.runInNewContext(fs.readFileSync(path.join(__dirname, 'scenarios.js'), 'utf8'), scope);
console.log(scope.TEST_RESULT);
