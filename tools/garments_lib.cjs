// SPDX-License-Identifier: AGPL-3.0-or-later
// Loads kubejs/startup_scripts/model_garments.js (the in-game garment vocabulary, validator and adapter) for Node
// tools and tests, with JsonIO reading files under the pack root.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');

function readString(file) {
    const full = path.isAbsolute(file) ? file : path.join(root, file);
    return fs.existsSync(full) ? fs.readFileSync(full, 'utf8') : null;
}

function load(options = {}) {
    const context = {global: {}, JsonIO: {readString: options.readString || readString}, console,
        Java: {loadClass(name) {
            if (name === 'com.shiroha.mmdskin.asset.catalog.ModelCatalogEntry' && options.catalog) return options.catalog;
            throw new Error('Java class unavailable in offline garment adapter');
        }}};
    const file = path.join(root, 'kubejs/startup_scripts/model_garments.js');
    vm.runInNewContext(fs.readFileSync(file, 'utf8'), context, {filename: file});
    return context.global.restGarments;
}

module.exports = {load, root, readString};
