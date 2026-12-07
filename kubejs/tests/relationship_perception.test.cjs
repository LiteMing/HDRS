const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const {test} = require('node:test')
const vm = require('node:vm')

const npcId = '93fe0000-0000-4000-8000-000000000001'
const playerId = '93fe0000-0000-4000-8000-000000000002'
const otherId = '93fe0000-0000-4000-8000-000000000003'
const activeRequest = {npcId, playerId, turnId: 'private-test', publicAudience: false}
const source = fs.readFileSync(path.join(__dirname, '../server_scripts/cchat/actions/bridge_relationship_perception.js'), 'utf8')

function fixture() {
    const calls = []
    let observer, name = '小明', hidden = false, spectator = false, friendship = 0
    let state = {sleeping: false, hypnotized: false, visibility: 'seen'}
    let stats = {affection: 0, trust: 0, mood: 0}
    const level = {getTime: () => 1800, getEntity: id => id === npcId ? npc : null}
    const npc = {uuid: npcId, level}
    const player = {uuid: playerId, level, isInvisible: () => hidden, isSpectator: () => spectator}
    const server = {getPlayerList: () => ({getPlayer(id) {
        calls.push(['player', id])
        return id === playerId ? player : null
    }})}
    const book = {read(entity, id, tick, persist) {
        assert.equal(entity, npc)
        calls.push(['ledger', id, tick, persist])
        return stats
    }}
    const global = {restRelationship: book, bodyContactState(entity, person) {
        assert.equal(entity, npc)
        assert.equal(person, player)
        return state
    }}
    const ok = {isSuccess: () => true}
    vm.runInNewContext(source, {
        global, Utils: {server}, Java: {loadClass: () => ({fromString: id => id})},
        CreatureChatEvents: {
            registerPerceptionProducer(id, authority, ttl) {
                assert.deepEqual([id, authority, ttl], ['rest:relationship_impression', 'P2_PRIVATE_WORLD_STATE', 50])
                return ok
            },
            registerPerceptionObserver(id, fn) {
                assert.equal(id, 'rest:relationship_impression')
                observer = fn
                return ok
            },
            beginPlayerObservation(npcId, playerId) {
                calls.push(['recognition', npcId, playerId])
                return name == null ? null : {recognizedName: () => name}
            },
            getFriendshipLevel(npcId, playerId) {
                calls.push(['friendship', npcId, playerId])
                return friendship
            }
        }
    })
    return {
        calls, global,
        setStats(affection, trust, mood, level = 0) { stats = {affection, trust, mood}; friendship = level },
        setState(change) { state = {...state, ...change} },
        setName(value) { name = value },
        setHidden() { hidden = true },
        setSpectator() { spectator = true },
        observe(request = {}) { return JSON.parse(observer(JSON.stringify({...activeRequest, ...request}))) }
    }
}

test('named private chat receives one natural-language summary from a read-only pair lookup', () => {
    const f = fixture()
    f.setStats(32.75, 21.5, -12.25)
    assert.deepEqual(f.observe({turnId: ''}), {summary: '你对小明挺有好感，也比较信任对方，你们此刻的气氛有些冷淡。'})
    assert.deepEqual(f.calls, [
        ['player', playerId], ['recognition', npcId, playerId],
        ['ledger', playerId, 1800, false], ['friendship', npcId, playerId]
    ])
    f.setStats(38.5, 28.25, -10.125)
    assert.deepEqual(f.observe({turnId: 'next-private'}), {summary: '你对小明挺有好感，也比较信任对方，你们此刻的气氛有些冷淡。'})
})

test('affection, trust and mood change at all specified thresholds', () => {
    const f = fixture()
    for (const [affection, trust, mood, level, expected] of [
        [0, 0, 0, -1, '心存反感，目前还谈不上信任对方'],
        [84, 23, 12, -3, '心存反感，也比较信任对方'],
        [9.99, 4.99, -25, 0, '没什么特别的好感，目前还谈不上信任对方，你们此刻的气氛很僵，你心里还有气'],
        [10, 5, -24.99, 0, '略有好感，也有几分基本信任，你们此刻的气氛有些冷淡'],
        [29.99, 19.99, -8, 1, '略有好感，也有几分基本信任，你们此刻的气氛有些冷淡'],
        [30, 20, -7.99, 1, '挺有好感，也比较信任对方'],
        [59.99, 39.99, 14.99, 2, '挺有好感，也比较信任对方'],
        [60, 40, 15, 2, '很有好感，觉得和对方颇为亲近，也非常信任对方，你们此刻的气氛很融洽'],
        [60, 4, 39.99, 2, '很有好感，觉得和对方颇为亲近，目前还谈不上信任对方，你们此刻的气氛很融洽'],
        [100, 100, 40, 3, '很有好感，觉得和对方颇为亲近，也非常信任对方，你们此刻的气氛格外愉快'],
    ]) {
        f.setStats(affection, trust, mood, level)
        assert.deepEqual(f.observe(), {summary: '你对小明' + expected + '。'})
    }
})

test('public, anonymous and unbound requests are ignored before any player lookup', () => {
    const f = fixture()
    for (const request of [{publicAudience: true}, {publicAudience: undefined}, {playerId: ''},
        {playerId: '小明'}, {npcId: ''}]) assert.equal(f.observe(request), null)
    assert.deepEqual(f.calls, [])
})

test('unseen, unrecognized, sleeping, hypnotized and unavailable players never read a ledger', () => {
    for (const [scenario, prepare, request] of [
        ['rear', f => f.setState({visibility: 'unseen'})],
        ['unknown view', f => f.setState({visibility: 'unknown'})],
        ['unknown sleep state', f => f.setState({sleeping: undefined})],
        ['asleep', f => f.setState({sleeping: true})],
        ['hypnotized', f => f.setState({hypnotized: true})],
        ['invisible', f => f.setHidden()],
        ['spectator', f => f.setSpectator()],
        ['empty name', f => f.setName(' ')],
        ['no observation', f => f.setName(null)],
        ['other player', () => {}, {playerId: otherId}],
        ['other NPC', () => {}, {npcId: otherId}],
        ['missing book', f => delete f.global.restRelationship],
        ['missing observer state', f => delete f.global.bodyContactState],
    ]) {
        const f = fixture()
        prepare(f)
        assert.equal(f.observe(request), null, scenario)
        assert.ok(f.calls.every(([call]) => call !== 'ledger' && call !== 'friendship'), scenario)
    }
})
