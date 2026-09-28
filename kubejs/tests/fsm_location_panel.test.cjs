// Location mutations must affect only the selected NPC's visible binding.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function list(values) {
    return { iterator() { let i = 0; return { hasNext: () => i < values.length, next: () => values[i++] }; } };
}
function optional(value) { return { isPresent: () => !!value, get: () => value }; }
class ArrayList {
    constructor(value) {
        this.items = [];
        const iterator = value.iterator();
        while (iterator.hasNext()) this.items.push(iterator.next());
    }
    size() { return this.items.length; }
    get(i) { return this.items[i]; }
}
function fixture({ owner = 'npc', grants = ['npc'], visible = true } = {}) {
    const calls = [], packets = [], handlers = {};
    const record = {
        id: () => 'place', placeIdString: () => 'place', displayName: () => '博丽神社/厨房',
        dimension: () => 'overworld', x: () => 1, y: () => 2, z: () => 3,
        ownerNpcId: () => owner, scope: () => 'NPC_PRIVATE'
    };
    let exists = true, bound = true;
    const registry = {
        listKnownToNpc: (uuid, viewer) => {
            assert.equal(uuid, 'npc'); assert.equal(viewer, 'player');
            return list(exists && visible && (owner === uuid || bound) ? [record] : []);
        },
        grantCount: () => grants.length,
        takePlace: () => {
            calls.push('take'); exists = false;
            return optional({ knowledge: () => list(grants.map(id => ({ npcId: () => id }))) });
        },
        restorePlace: () => { calls.push('restore'); exists = true; return true; },
        revokeFromNpc: (id, uuid) => {
            assert.equal(id, 'place'); assert.equal(uuid, 'npc');
            calls.push('revoke'); bound = false; return true;
        }
    };
    let home = { name: '博丽神社/厨房' }, disabled = [];
    const helper = {
        getHome: () => home, getDisabledAutoLocations: () => disabled,
        pauseAutoLocation: (target, name) => {
            calls.push('pause'); disabled.push(name); home = null;
        },
        resumeAutoLocation: (target, name) => { calls.push('resume'); disabled = disabled.filter(n => n !== name); }
    };
    const target = { type: 'youkaishomecoming:shrine_maiden', x: 0, y: 0, z: 0 };
    const level = { dimension: 'overworld', getEntity: id => id === 'npc' ? target : null };
    target.level = level;
    const player = { level, x: 0, y: 0, z: 0, uuid: 'player', sendData: (channel, data) => packets.push(JSON.parse(data.json)) };
    const context = {
        Java: { loadClass: name => name === 'java.util.UUID' ? { fromString: s => s }
            : name === 'java.util.ArrayList' ? ArrayList : { INSTANCE: registry } },
        global: { reimuLocationHelper: helper }, console,
        NetworkEvents: { dataReceived: (channel, fn) => { handlers[channel] = fn; } },
        Utils: { server: { tickCount: 100, getAllLevels: () => list([level]) } }
    };
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../server_scripts/creaturechat_fsm_diag_server.js'), 'utf8'), context);
    function action(values = {}) {
        const data = { uuid: 'npc', action: 'unbind', id: 'place', ...values };
        handlers['cchat:location_action']({ player, getData: () => ({ getString: key => data[key] || '' }) });
        return packets.at(-1);
    }
    function query() {
        handlers['cchat:request_fsm_diag']({ player,
            getData: () => ({ getString: key => key === 'uuid' ? 'npc' : 'locations' }) });
        return packets.at(-1);
    }
    return { action, query, calls, player, target, exists: () => exists, bound: () => bound };
}

test('location queries use the KubeJS uuid property, without requiring getUUID()', () => {
    const f = fixture();
    assert.equal(f.player.getUUID, undefined);
    const result = f.query();
    assert.equal(result.locations.available, true);
    assert.equal(result.locations.entries[0].name, '博丽神社/厨房');
    assert.deepEqual(f.calls, []);
});

test('missing player UUID cannot fall back to the privileged internal viewer', () => {
    const f = fixture();
    delete f.player.uuid;
    assert.equal(f.query().locations.available, false);
    f.action();
    assert.deepEqual(f.calls, []);
});

test('exclusive NPC place is removed, its home and auto binding are paused, then can resume', () => {
    const f = fixture();
    const result = f.action();
    assert.deepEqual(f.calls, ['take', 'pause']);
    assert.equal(f.exists(), false);
    assert.equal(result.locations.home, null);
    assert.deepEqual(result.locations.entries, []);
    assert.deepEqual(result.locations.disabled, ['博丽神社/厨房']);
    assert.equal(f.action({ action: 'resume', name: '博丽神社/厨房' }).locations.disabled.length, 0);
});

test('shared place belonging to another owner only loses this NPC grant', () => {
    const f = fixture({ owner: 'other', grants: ['npc', 'other'] });
    f.action();
    assert.deepEqual(f.calls, ['revoke', 'pause']);
    assert.equal(f.exists(), true);
    assert.equal(f.bound(), false);
});

test('owned places with another NPC grant remain intact, including the single foreign grant edge case', () => {
    const shared = fixture({ grants: ['npc', 'other'] });
    shared.action();
    assert.deepEqual(shared.calls, []);
    const foreignOnly = fixture({ grants: ['other'] });
    foreignOnly.action();
    assert.deepEqual(foreignOnly.calls, ['take', 'restore']);
    assert.equal(foreignOnly.exists(), true);
});

test('stale, invisible, distant, wrong-dimension and wrong-type targets cannot be mutated', () => {
    for (const setup of [
        f => { f.player.x = 65; }, f => { f.player.level = { dimension: 'nether' }; },
        f => { f.target.type = 'minecraft:zombie'; }
    ]) {
        const f = fixture(); setup(f); f.action(); assert.deepEqual(f.calls, []);
    }
    const invisible = fixture({ visible: false }); invisible.action(); assert.deepEqual(invisible.calls, []);
    const stale = fixture(); stale.action({ id: 'unrelated' }); assert.deepEqual(stale.calls, []);
    const resume = fixture(); resume.action({ action: 'resume', name: 'unknown' }); assert.deepEqual(resume.calls, []);
});
