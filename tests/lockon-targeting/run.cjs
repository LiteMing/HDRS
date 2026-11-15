const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const root = path.resolve(__dirname, '../..');
const scope = vm.createContext({
  CLIENT_SCRIPT: fs.readFileSync(path.join(root, 'kubejs/client_scripts/yh_lockon_targeting.js'), 'utf8'),
  SERVER_SCRIPT: fs.readFileSync(path.join(root, 'kubejs/server_scripts/battle/yh_lockon_targeting.js'), 'utf8')
});
vm.runInContext(fs.readFileSync(path.join(__dirname, 'scenarios.js'), 'utf8'), scope);
console.log(scope.TEST_RESULT);
