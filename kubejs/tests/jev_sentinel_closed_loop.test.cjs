// SPDX-License-Identifier: MIT
// Unit test for Jev Reflex Pipeline, Perception Fixture Conformance & Architecture Modes
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

test("Verify creaturechat_jev_intent_engine.js conformance", (t) => {
    const filePath = path.join(__dirname, "../server_scripts/creaturechat_jev_intent_engine.js");
    const content = fs.readFileSync(filePath, "utf-8");

    // 1. LLMCore API conformance: must use new LlmMessage constructor
    assert.ok(content.includes('new LlmMessage[messageCtor]("system", systemParts)'), "Must construct system LlmMessage through its explicit List overload");
    assert.ok(content.includes('new LlmMessage[messageCtor]("user", userParts)'), "Must construct user LlmMessage through its explicit List overload");
    assert.ok(content.includes('new LlmTextPart(String(systemPrompt))'), "Must wrap system prompt as an explicit TextPart");
    assert.ok(content.includes('function queryJevModelAsync'), "Jev model calls must be asynchronous");
    assert.ok(content.includes('future.getNow(null)'), "Jev must never block the Minecraft tick thread waiting for a response");
    assert.ok(content.includes("[JEV-DATA] dispatch requestId="), "Must log request dispatch before waiting for completion");
    assert.ok(content.includes("billing=SCRIPT_SYSTEM"), "Must attach explicit script billing context before routing");
    assert.ok(!content.includes('future.get('), "Jev must not synchronously wait on the LLM future");
    assert.ok(!content.includes("LlmMessage.system("), "Must not call nonexistent LlmMessage.system");

    // 2. Perception fixtures grounding: must extract hand item and host perception fixtures
    assert.ok(content.includes("getPerceptionFixturesSummary"), "Must include getPerceptionFixturesSummary helper");
    assert.ok(content.includes("getMainHandItem"), "Must query main hand item for physical grounding");
    assert.ok(content.includes("【NPC当前真实物理状况与感知】"), "Must include physical condition and perception header");

    // 3. Prior Fact injection: must emit prior fact fixture upon reflex transition
    assert.ok(content.includes("helper.emitPerceptionFixture"), "Must emit prior fact fixture upon transition");
    assert.ok(content.includes("jev_fact_"), "Fixture must use jev_fact_ id prefix");

    // 4. Jev2 now runs after the investigation resolver; it is no longer a commented example.
    assert.ok(content.includes("function handleInvestigatePipeline"), "Must retain the investigation pipeline");
    assert.ok(content.includes("helper.onPlayerSendMessage"), "Must register onPlayerSendMessage listener");
    assert.ok(content.includes('helper.onPlayerReceiveMessage(function'), "Jev3 must observe completed NPC dialogue");
    assert.ok(!content.includes("event.deferChatGeneration()"), "Jev observation must not suspend CChat generation");
// 5. Discrete Menu Selection Conformance: Jev as discrete classifier, not string generator
    assert.ok(content.includes("buildDiscreteActionMenu"), "Must implement buildDiscreteActionMenu");
    assert.ok(content.includes("getBackpackItemsSummary"), "Must extract backpack items summary");
    assert.ok(content.includes("HOLD_ITEM"), "Must support HOLD_ITEM action");
    assert.ok(content.includes("STOW_ITEM"), "Must support STOW_ITEM action");
    assert.ok(content.includes("SIT_DOWN"), "Must support SIT_DOWN action");
    assert.ok(content.includes("FOLLOW"), "Must support FOLLOW action");
    assert.ok(content.includes("你第一时间并没有产生下意识的身体动作"), "Must remind chat of no first-reflex action fallback");
});

test("Jev query yields while pending and delivers content once on a later tick", () => {
    const host = queryHost();
    host.query("system", "user", value => host.results.push(value));
    assert.equal(host.reads, 0);
    if (host.results.length !== 0) throw new Error("unexpected immediate result; logs=" + host.logs.join(" | "));
    host.tick();
    assert.equal(host.reads, 0);
    if (host.results.length !== 0) throw new Error("unexpected early result; logs=" + host.logs.join(" | "));
    host.done = true;
    host.tick();
    assert.equal(host.reads, 1);
    assert.deepEqual(host.results, ["3"]);
    assert.equal(host.ticks.length, 0);
});

test("Jev query times out or handles failed completion without reading a pending future", () => {
    const timeout = queryHost();
    timeout.query("system", "user", value => timeout.results.push(value));
    timeout.now = 8001;
    timeout.tick();
    assert.equal(timeout.cancelled, true);
    assert.equal(timeout.reads, 0);
    assert.deepEqual(timeout.results, [null]);
    assert.equal(timeout.ticks.length, 0);

    const failed = queryHost();
    failed.query("system", "user", value => failed.results.push(value));
    failed.done = true;
    failed.failure = true;
    failed.tick();
    assert.deepEqual(failed.results, [null]);
    assert.equal(failed.ticks.length, 0);
});

function queryHost() {
    const source = fs.readFileSync(path.join(__dirname, "../server_scripts/creaturechat_jev_intent_engine.js"), "utf8");
    const start = source.indexOf("    function queryJevModelAsync(");
    const end = source.indexOf("    // =========================================================================", start);
    const host = { reads: 0, now: 0, done: false, cancelled: false, failure: false, ticks: [], results: [], logs: [] };
    const future = {
        isDone: () => host.done,
        getNow: () => {
            assert.equal(host.done, true, "pending future must not be read");
            host.reads++;
            if (host.failure) throw new Error("request failed");
            return { success: () => true, content: () => " 3 " };
        },
        get: () => { throw new Error("blocking get must not be called"); },
        cancel: () => { host.cancelled = true; host.done = true; }
    };
    const messageClass = function () {};
    messageClass["(java.lang.String,java.util.List)"] = function () {};
    const classes = {
        "vibe.liteming.llmcore.SharedLlmRuntime": {
            current: () => ({ isPresent: () => true, get: () => ({
                estimateMaximumRouteBudget: () => ({ maxCalls: () => 2, maxTokens: () => 4096 }),
                send: () => future
            }) })
        },
        "vibe.liteming.llmcore.LlmRequest": { routed: () => ({ withBillingContext: () => ({}) }) },
        "vibe.liteming.llmcore.LlmRequestContext": function () {},
        "vibe.liteming.llmcore.LlmMessage": messageClass,
        "vibe.liteming.llmcore.LlmMessage$TextPart": function (value) { this.value = value; },
        "vibe.liteming.llmcore.LlmBillingContext": {
            system: () => ({ specified: () => true })
        },
        "vibe.liteming.llmcore.LlmBillingContext$PrincipalKind": { SCRIPT_SYSTEM: "SCRIPT_SYSTEM" },
        "java.util.ArrayList": class extends Array { add(value) { this.push(value); } }
    };
    const scope = vm.createContext({
        getServer: () => ({ scheduleInTicks: (delay, callback) => host.ticks.push(callback) }),
        Java: { loadClass: name => { assert.ok(classes[name], name); return classes[name]; } },
        JEV_CONFIG: { purpose: "ACTION_DECISION", timeoutMs: 8000 },
        jevRequestSequence: 0,
        Date: { now: () => host.now }, log: message => host.logs.push(String(message)), console
    });
    vm.runInContext(source.slice(start, end), scope, { timeout: 1000 });
    host.query = scope.queryJevModelAsync;
    host.tick = () => host.ticks.shift()();
    return host;
}

test("Verify creaturechat_yhysm_presentation.js prompt decoupling", (t) => {
    const filePath = path.join(__dirname, "../server_scripts/creaturechat_yhysm_presentation.js");
    const content = fs.readFileSync(filePath, "utf-8");

    // Must not inject presentationProtocol into general Chat persona
    assert.ok(content.includes("var texts = [];"), "Persona fragments must not inject YHSM protocol into general chat");

    // Must export global.cchatYhsm for JEV consumption
    assert.ok(content.includes("global.cchatYhsm = {"), "Must export global.cchatYhsm");
});
