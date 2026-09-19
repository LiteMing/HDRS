// SPDX-FileCopyrightText: 2026 LiteMing
// SPDX-License-Identifier: AGPL-3.0-or-later
// Rhino & KubeJS syntax & scope static analysis test
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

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

        // 2. Detect duplicate function declarations in the same scope
        const funcMatches = clean.matchAll(/(?:^|[\s;{}])function\s+([a-zA-Z0-9_$]+)\s*\(/g);
        for (const match of funcMatches) {
            const fname = match[1];
            const curScope = scopeStack[scopeStack.length - 1];
            if (curScope.has(fname)) {
                errors.push(`Line ${lineNo}: duplicate function declaration '${fname}'. Previously declared at line ${curScope.get(fname)}. In Mozilla Rhino this throws fatal 'TypeError: redeclaration of function ${fname}'.`);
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

const targetDirs = [
    path.resolve('D:/IdeaProjects/creature-chat/examples/kubejs'),
    path.resolve('D:/.Minecraft/mchxx/.minecraft/versions/归家之梦ReSt/kubejs/server_scripts')
];

for (const dir of targetDirs) {
    if (!fs.existsSync(dir)) continue;
    const files = fs.readdirSync(dir).filter(f => f.endsWith('.js') && (f.startsWith('creaturechat') || f.startsWith('structure') || f.startsWith('reimu')));
    for (const file of files) {
        const fp = path.join(dir, file);
        test(`Rhino static check: ${path.basename(dir)}/${file}`, () => {
            const code = fs.readFileSync(fp, 'utf8');
            assert.doesNotThrow(() => {
                new vm.Script(code, { filename: file });
            }, `Syntax error in ${file}`);

            const quirks = checkRhinoQuirks(fp, code);
            assert.equal(quirks.length, 0, `Rhino quirks found in ${file}:\n${quirks.join('\n')}`);
        });
    }
}
