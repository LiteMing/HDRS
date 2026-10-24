// SPDX-FileCopyrightText: 2026 LiteMing
// SPDX-License-Identifier: AGPL-3.0-or-later
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

function harness() {
    const script = fs.readFileSync(path.join(__dirname, '../server_scripts/creaturechat_tea_action.js'), 'utf8');
    const constants = script.slice(script.indexOf("    const REIMU_ENTITY_ID"),
        script.indexOf('    let currentServer'));
    const functions = script.slice(script.indexOf('    function isReimu(mob)'),
        script.indexOf('    EntityEvents.hurt'));
    let protecting = false;
    let spirit = 10;
    let consumes = 0;
    let exhausted = 0;
    const context = vm.createContext({
        console: { info() {}, warn() {} },
        lastReimuProtectChargeTick: {},
        KubeJSEventHelper: {
            getBehaviorStateJson() {
                return JSON.stringify({ found: true, protecting });
            }
        },
        global: {
            reimuFeedQuest: {
                consumeSpirit(entity, amount) {
                    consumes++;
                    const before = spirit;
                    if (before < amount) return { success: false, before, after: before };
                    spirit -= amount;
                    return { success: true, before, after: spirit };
                },
                addSpirit(entity, amount) {
                    const before = spirit;
                    spirit += amount;
                    return { success: true, before, after: spirit };
                }
            },
            reimuMode: { handleSpiritExhaustion() { exhausted++; } }
        }
    });
    vm.runInContext(constants + '\n' + functions, context);
    const mob = { uuid: 'reimu-test', type: 'youkaishomecoming:shrine_maiden' };
    const server = { tick: 1, getTickCount() { return this.tick; } };
    return {
        context, mob, server,
        setProtecting(value) { protecting = value; },
        setSpirit(value) { spirit = value; },
        spirit() { return spirit; },
        consumes() { return consumes; },
        exhausted() { return exhausted; }
    };
}

test('灵梦护主只在新激活时扣 5 点，并正确处理去重与耗尽', () => {
    const h = harness();

    h.setProtecting(true);
    let result = h.context.beginReimuProtection(h.mob, h.server);
    assert.equal(result.reason, 'already_protecting');
    assert.equal(h.consumes(), 0);

    h.setProtecting(false);
    result = h.context.beginReimuProtection(h.mob, h.server);
    assert.equal(result.success, true);
    assert.equal(result.charged, true);
    assert.equal(h.spirit(), 5);
    assert.equal(h.consumes(), 1);

    result = h.context.beginReimuProtection(h.mob, h.server);
    assert.equal(result.reason, 'same_tick');
    assert.equal(h.consumes(), 1);

    h.server.tick = 2;
    result = h.context.beginReimuProtection(h.mob, h.server);
    assert.equal(result.success, false);
    assert.equal(result.reason, 'exhausted');
    assert.equal(h.spirit(), 0);
    assert.equal(h.exhausted(), 1);
    result = h.context.beginReimuProtection(h.mob, h.server);
    assert.equal(result.success, false);
    assert.equal(result.reason, 'exhausted');
    assert.equal(h.consumes(), 2);
    assert.equal(h.exhausted(), 1);

    h.server.tick = 3;
    h.setSpirit(4);
    result = h.context.beginReimuProtection(h.mob, h.server);
    assert.equal(result.success, false);
    assert.equal(result.reason, 'insufficient_spirit');
    assert.equal(h.spirit(), 4);
    assert.equal(h.exhausted(), 1);
});

test('护主行为建立失败时退款并清除同 tick 授权缓存', () => {
    const h = harness();
    const charged = h.context.beginReimuProtection(h.mob, h.server);
    assert.equal(charged.charged, true);
    assert.equal(h.spirit(), 5);
    assert.equal(h.context.refundReimuProtection(h.mob), true);
    assert.equal(h.spirit(), 10);
    const retried = h.context.beginReimuProtection(h.mob, h.server);
    assert.equal(retried.charged, true);
    assert.equal(h.spirit(), 5);
});

test('其他 NPC 的护主流程不读取或消耗灵梦灵力', () => {
    const h = harness();
    const result = h.context.beginReimuProtection({ uuid: 'cow', type: 'minecraft:cow' }, h.server);
    assert.equal(result.success, true);
    assert.equal(result.reason, 'not_reimu');
    assert.equal(h.consumes(), 0);
});
