// SPDX-FileCopyrightText: 2026 LiteMing
// SPDX-License-Identifier: AGPL-3.0-or-later

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

const scriptPath = path.join(__dirname, '../server_scripts/creaturechat_automation_registry.js');
const source = fs.readFileSync(scriptPath, 'utf8');
const config = JSON.parse(fs.readFileSync(
    path.join(__dirname, '../config/cchat_automation_examples.json'), 'utf8'));

function result(success, message = '') {
    return { isSuccess: () => success, getMessage: () => message };
}

function harness(initial = { presets: [], triggers: [], eventCodes: [] }) {
    const hooks = { loaded: [] };
    const state = JSON.parse(JSON.stringify(initial));
    const calls = { events: [], presets: [], triggers: [], fired: [] };
    const helper = {
        registerAutomationEventCode: (code, description) => {
            calls.events.push({ code, description });
            state.eventCodes.push({ code, owner: 'kubejs', description });
            return result(true);
        },
        automationSnapshotJson: () => JSON.stringify(state),
        currentAutomationTick: () => 240,
        saveAutomationPreset: raw => {
            const value = JSON.parse(raw);
            calls.presets.push(value);
            state.presets.push(value);
            return result(true);
        },
        saveAutomationTrigger: raw => {
            const value = JSON.parse(raw);
            calls.triggers.push(value);
            state.triggers.push(value);
            return result(true);
        },
        fireAutomationEvent: raw => {
            const value = JSON.parse(raw);
            calls.fired.push(value);
            return result(true);
        }
    };
    const sandbox = {
        CreatureChatEvents: helper,
        ServerEvents: { loaded: callback => hooks.loaded.push(callback) },
        Java: {
            loadClass: name => {
                if (name === 'dev.latvian.mods.kubejs.util.JsonIO') {
                    return { readJson: () => ({
                        isJsonObject: () => true,
                        toString: () => JSON.stringify(config)
                    }) };
                }
                throw new Error(`unexpected class ${name}`);
            }
        },
        global: {},
        console: { info: () => {}, warn: () => {} },
        Date
    };
    vm.createContext(sandbox);
    new vm.Script(source, { filename: scriptPath }).runInContext(sandbox);
    const server = { getTickCount: () => 240 };
    for (const callback of hooks.loaded) callback({ server });
    return { sandbox, state, calls };
}

test('registry installs the canonical example and exposes structured emit', () => {
    const run = harness();
    assert.deepEqual(run.calls.events.map(value => value.code), ['cchat:reimu.activity']);
    assert.deepEqual(run.calls.presets.map(value => value.id), ['reimu.activity.notice']);
    assert.deepEqual(run.calls.triggers.map(value => value.id), ['reimu.activity.notice']);
    assert.equal(run.sandbox.global.cchatAutomation.isInstalled(), true);

    const entity = { uuid: 'npc-1', type: 'youkaishomecoming:shrine_maiden' };
    run.sandbox.global.cchatAutomation.emit(entity, 'cchat:reimu.activity',
        'activity:npc-1:meal-4', '', { phase: 'meal' });
    assert.deepEqual(run.calls.fired[0], {
        eventId: 'activity:npc-1:meal-4',
        eventCode: 'cchat:reimu.activity',
        npcId: 'npc-1',
        npcTypeId: 'youkaishomecoming:shrine_maiden',
        npcTag: '',
        playerId: '',
        observedAtTick: 240,
        nowTick: 240
    });
    run.sandbox.global.cchatAutomation.emit(entity, 'cchat:reimu.activity',
        'x'.repeat(300), '', null);
    assert.ok(run.calls.fired[1].eventId.length <= 128);
    run.sandbox.global.cchatAutomation.emit(entity, 'cchat:reimu.activity',
        'x'.repeat(300), '', null);
    assert.equal(run.calls.fired[1].eventId, run.calls.fired[2].eventId);
});

test('registry preserves Studio-edited assets instead of overwriting them', () => {
    const run = harness({
        presets: [{ id: 'reimu.activity.notice', lines: ['player edited'] }],
        triggers: [{ id: 'reimu.activity.notice', cooldownTicks: 999 }],
        eventCodes: []
    });
    assert.equal(run.calls.presets.length, 0);
    assert.equal(run.calls.triggers.length, 0);
    assert.deepEqual(run.state.presets[0].lines, ['player edited']);
    assert.equal(run.state.triggers[0].cooldownTicks, 999);
});

test('automation bridge does not inspect chat text or register prose listeners', () => {
    assert.doesNotMatch(source, /onPlayerSendMessage|onCertainWordMentioned|fullMessage|playerMessage/);
    assert.match(source, /eventCode/);
    assert.match(source, /eventId/);
    assert.match(source, /fireAutomationEvent/);
    const reimu = fs.readFileSync(path.join(__dirname,
        '../server_scripts/creaturechat_reimu_feed_quest.js'), 'utf8');
    assert.match(reimu, /global\.cchatAutomation\.emit/);
    assert.match(reimu, /activityAutomationIssued/);
});
