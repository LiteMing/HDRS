const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const {test} = require('node:test')
const vm = require('node:vm')

const script = fs.readFileSync(path.join(__dirname, '../server_scripts/cchat/actions/cchat_relation_admin.js'), 'utf8')
const name = text => ({getString: () => text})
const metricFields = ['affection', 'trust', 'mood']

function fixture() {
    class Mob {
        uuid = 'npc'
        level = {getTime: () => 400}
        getDisplayName() { return name('灵梦') }
        isAlive() { return true }
    }

    class CommandNode {
        constructor() { this.children = new Map() }
        requires(fn) { this.available = fn; return this }
        executes(fn) { this.run = fn; return this }
        then(node) { this.children.set(node.name, node); return this }
    }

    const npc = new Mob()
    const operator = {uuid: 'operator', getName: () => name('管理员'), rayTrace: () => ({entity: npc})}
    const player = {uuid: 'player', getName: () => name('玩家')}
    const stats = new Map([[operator.uuid, {affection: 25, trust: 0, mood: 0}],
        [player.uuid, {affection: 0, trust: 10, mood: -12}]])
    const writes = [], reads = [], notices = [], success = [], failure = []
    let unload, writeFails = false
    const global = {
        cchatScriptSubcommandBuilders: [],
        registerCchatScriptSubcommand(name, builder) { this.cchatScriptSubcommandBuilders.push({name, builder}) },
        restRelationship: {
            read(target, playerId, tick, persist) {
                assert.equal(target, npc)
                assert.equal(tick, 400)
                reads.push([playerId, persist])
                return {...stats.get(playerId)}
            },
            notifyChange(target, playerId, before) {
                assert.equal(target, npc)
                notices.push([playerId, metricFields.map(field => stats.get(playerId)[field] - before[field])])
            }
        }
    }
    function write(operation, npcId, playerId, key, value) {
        assert.equal(npcId, npc.uuid)
        const field = key.split(':')[1]
        assert.equal(key, 'rest:' + field)
        assert.ok(metricFields.includes(field))
        if (writeFails) return null
        const current = stats.get(playerId)
        const requested = operation === 'add' ? current[field] + value : value
        const actual = Math.max(field === 'mood' ? -50 : 0, Math.min(100, requested))
        writes.push([operation, key, actual])
        current[field] = actual
        return actual
    }
    vm.runInNewContext(script, {
        global,
        Java: {loadClass: path => path.endsWith('.Mob') ? Mob : {literal: text => text}},
        CreatureChatEvents: {
            setRelationMetric: (...args) => write('set', ...args),
            addRelationMetric: (...args) => write('add', ...args),
            onScriptUnload(fn) { unload = fn }
        }
    })
    const root = new CommandNode()
    const make = name => Object.assign(new CommandNode(), {name})
    const argument = {create() {}, getResult: (ctx, field) => ctx[field]}
    const args = {ENTITY: argument, PLAYER: argument, DOUBLE: argument}
    const registration = global.cchatScriptSubcommandBuilders[0]
    assert.equal(registration.name, 'relation')
    registration.builder(root, {literal: make, argument: make}, args, {})
    const branch = root.children.get('relation')

    return {
        npc, operator, player, stats, writes, reads, notices, success, failure, branch,
        rejectWrite() { writeFails = true },
        unload() { unload(); return global.cchatScriptSubcommandBuilders.length },
        run(path, fields = {}, executor = operator, permission = 2) {
            const source = {
                hasPermission: minimum => permission >= minimum,
                getPlayer: () => executor,
                sendSuccess: (text, broadcast) => { assert.equal(broadcast, false); success.push(text) },
                sendFailure: text => failure.push(text)
            }
            if (!branch.available(source)) return 0
            const node = path.split(' ').reduce((parent, child) => parent.children.get(child), branch)
            return node.run({getSource: () => source, ...fields})
        }
    }
}

test('requires permission level 2 and reads the aimed NPC and executor without writing', () => {
    const f = fixture()
    assert.equal(f.run('set trust value', {value: 20}, f.operator, 1), 0)
    assert.deepEqual(f.reads, [])
    assert.equal(f.run('get'), 1)
    assert.deepEqual(f.reads, [['operator', false]])
    assert.deepEqual(f.writes, [])
    assert.equal(f.success.at(-1), '灵梦 对 管理员：好感 25，信赖 0，气氛 0')
    assert.equal(f.unload(), 0)
})

test('writes the selected metric to the selected player and displays the actual clamped result', () => {
    const f = fixture()
    const target = {npc: f.npc, player: f.player}
    assert.equal(f.run('set affection value npc player', {...target, value: 30.5}, null), 1)
    assert.equal(f.run('set trust value npc player', {...target, value: 0}, null), 1)
    assert.equal(f.run('add mood value npc player', {...target, value: -80}, null), 1)
    assert.deepEqual(f.stats.get(f.player.uuid), {affection: 30.5, trust: 0, mood: -50})
    assert.deepEqual(f.stats.get(f.operator.uuid), {affection: 25, trust: 0, mood: 0})
    assert.deepEqual(f.writes, [['set', 'rest:affection', 30.5], ['set', 'rest:trust', 0], ['add', 'rest:mood', -50]])
    assert.deepEqual(f.reads, [['player', true], ['player', true], ['player', true]])
    assert.deepEqual(f.notices, [['player', [30.5, 0, 0]], ['player', [0, -10, 0]], ['player', [0, 0, -38]]])
    assert.equal(f.success.at(-1), '灵梦 对 玩家：好感 30.5，信赖 0，气氛 -12 → -50')
})

test('rejects missing players, invalid targets and unsuccessful ledger writes', () => {
    const f = fixture()
    assert.equal(f.run('get npc', {npc: f.npc}, null), 0)
    assert.equal(f.run('set trust value npc', {npc: f.player, value: 20}), 0)
    assert.deepEqual(f.reads, [])
    f.rejectWrite()
    assert.equal(f.run('set trust value', {value: 20}), 0)
    assert.deepEqual(f.success, [])
    assert.deepEqual(f.notices, [])
    assert.equal(f.failure.at(-1), '未能更新信赖。')
})
