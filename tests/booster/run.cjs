const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '../..');
const scope = {
    CLIENT_SCRIPT: fs.readFileSync(path.join(root, 'kubejs/client_scripts/keybind.js'), 'utf8'),
    SERVER_SCRIPT: fs.readFileSync(path.join(root, 'kubejs/server_scripts/battle/keybinds.js'), 'utf8')
};
vm.runInNewContext(fs.readFileSync(path.join(__dirname, 'scenarios.js'), 'utf8'), scope, { filename: 'booster/scenarios.js' });
console.log(scope.TEST_RESULT);
