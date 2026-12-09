// SPDX-FileCopyrightText: 2026 LiteMing
// SPDX-License-Identifier: AGPL-3.0-or-later
// Node/V8 syntax and heuristic lint only; use run_cchat_checks.ps1 for installed Rhino.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const { spawnSync } = require('node:child_process');

function stripCommentsAndStrings(line) {
    let clean = line.replace(/\/\/.*$/, '');
    clean = clean.replace(/\/\*.*?\*\//g, '');
    clean = clean.replace(/"(?:[^"\\]|\\.)*"/g, '""');
    clean = clean.replace(/'(?:[^'\\]|\\.)*'/g, "''");
    return clean;
}

function checkRhinoQuirks(filePath, content) {
    const lines = content.split(/\r?\n/);
    const scopeStack = [new Map()];
    const errors = [];

    lines.forEach((line, idx) => {
        const lineNo = idx + 1;
        const clean = stripCommentsAndStrings(line);

        // 1. Detect entity.level() call which fails in KubeJS Forge
        if (/\bentity\.level\s*\(/.test(clean)) {
            errors.push(`Line ${lineNo}: suspicious 'entity.level()' call. In KubeJS Forge, entity.level is a property (Level object), calling it as a function throws TypeError in Rhino.`);
        }

        // Fast signal for KubeJS's server-side class filter. This is only a
        // static guard; the installed-Rhino runner still executes Java calls.
        const classMatches = line.replace(/\/\/.*$/, '').matchAll(/Java\.loadClass\(\s*['"](java\.(?:io|nio)(?:\.[^'"]*)?)['"]\s*\)/g);
        for (const match of classMatches) {
            errors.push(`Line ${lineNo}: Java.loadClass('${match[1]}') is rejected by KubeJS's server class filter; use a supported KubeJS helper or verify a deliberate client-only boundary.`);
        }

        // 2. Detect duplicate function declarations in the same scope
        const funcMatches = clean.matchAll(/(?:^|[\s;{}])function\s+([a-zA-Z0-9_$]+)\s*\(/g);
        for (const match of funcMatches) {
            const fname = match[1];
            const curScope = scopeStack[scopeStack.length - 1];
            if (curScope.has(fname)) {
                errors.push(`Line ${lineNo}: duplicate function declaration '${fname}'. Previously declared at line ${curScope.get(fname)}. Possible Rhino scope conflict; verify in the installed engine: 'TypeError: redeclaration of function ${fname}'.`);
            } else {
                curScope.set(fname, lineNo);
            }
        }

        // 3. Scope depth tracking
        for (const char of clean) {
            if (char === '{') {
                scopeStack.push(new Map());
            } else if (char === '}') {
                if (scopeStack.length > 1) {
                    scopeStack.pop();
                }
            }
        }
    });

    return errors;
}

const packRoot = path.resolve(__dirname, '..');
const isPack = fs.existsSync(path.join(packRoot, 'server_scripts'));
const targetDirs = isPack
    ? ['server_scripts', 'startup_scripts', 'client_scripts'].map(dir => path.join(packRoot, dir))
    : [path.resolve(__dirname, '../examples/kubejs')];
const strictEs5 = /^(battle_damage(_events)?|injury_care(_items)?|clothes_mending|sewing_kit|reimu_clothes_items|touch_tools|bridge_feeding_(fact|relationship)|cchat_wish_(core|runtime)|massage_photon|model_semantics)\.js$/;

function scriptFiles(dir) {
    assert.ok(fs.existsSync(dir), `Missing script directory: ${dir}`);
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
        const file = path.join(dir, entry.name);
        if (entry.isDirectory()) return scriptFiles(file);
        return entry.name.endsWith('.js') && (!isPack ||
            strictEs5.test(entry.name) ||
            /creaturechat|reimu|structure_location|^cchat_wishes_(client|keybind)\.js$|^(skin_care|weather_wipe|massage_(contact|surface))\.js$/i.test(entry.name)) ? [file] : [];
    });
}

for (const dir of targetDirs) {
    for (const fp of scriptFiles(dir)) {
        const file = path.relative(dir, fp);
        test(`Node syntax + heuristic lint: ${path.basename(dir)}/${file}`, () => {
            const code = fs.readFileSync(fp, 'utf8');
            assert.doesNotThrow(() => {
                new vm.Script(code, { filename: file });
            }, `Syntax error in ${file}`);

            const quirks = checkRhinoQuirks(fp, code);
            assert.equal(quirks.length, 0, `Suspicious script patterns found in ${file}:\n${quirks.join('\n')}`);

            if (strictEs5.test(path.basename(fp))) {
                const es5 = spawnSync(process.execPath, ['--expose-internals', '-e',
                    'require("internal/deps/acorn/acorn/dist/acorn").parse(require("node:fs").readFileSync(process.argv[1], "utf8"), {ecmaVersion: 5})', fp],
                    { encoding: 'utf8' });
                assert.equal(es5.status, 0, es5.stderr || es5.error);
            }
        });
    }
}
