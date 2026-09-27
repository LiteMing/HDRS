// SPDX-License-Identifier: MIT
// Unit test for Jev Reflex Pipeline, Perception Fixture Conformance & Architecture Modes
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

test("Verify creaturechat_jev_intent_engine.js conformance", (t) => {
    const filePath = path.join(__dirname, "../server_scripts/creaturechat_jev_intent_engine.js");
    const content = fs.readFileSync(filePath, "utf-8");

    // 1. LLMCore API conformance: must use new LlmMessage constructor
    assert.ok(content.includes('new LlmMessage("system", systemPrompt)'), "Must construct system LlmMessage via constructor");
    assert.ok(content.includes('new LlmMessage("user", userPrompt)'), "Must construct user LlmMessage via constructor");
    assert.ok(!content.includes("LlmMessage.system("), "Must not call nonexistent LlmMessage.system");

    // 2. Perception fixtures grounding: must extract hand item and host perception fixtures
    assert.ok(content.includes("getPerceptionFixturesSummary"), "Must include getPerceptionFixturesSummary helper");
    assert.ok(content.includes("getMainHandItem"), "Must query main hand item for physical grounding");
    assert.ok(content.includes("【NPC当前真实物理状况与感知】"), "Must include physical condition and perception header");

    // 3. Prior Fact injection: must emit prior fact fixture upon reflex transition
    assert.ok(content.includes("helper.emitPerceptionFixture"), "Must emit prior fact fixture upon transition");
    assert.ok(content.includes("jev_fact_"), "Fixture must use jev_fact_ id prefix");

    // 4. Mode Flexibility: default is Jev1 + pure Chat, with Jev2 commented as optional demonstration
    assert.ok(content.includes("【架构演进与可选示范】：Jev2 后置终审裁决器"), "Must document Jev2 optional demonstration");
    assert.ok(content.includes("buildDynamicPostVerifyPrompt(activeState)"), "Jev2 prompt builder must exist in file");
    assert.ok(content.includes("*/"), "Jev2 block must be commented out");
    assert.ok(content.includes("helper.onPlayerSendMessage"), "Must register onPlayerSendMessage listener");
// 5. Discrete Menu Selection Conformance: Jev as discrete classifier, not string generator
    assert.ok(content.includes("buildDiscreteActionMenu"), "Must implement buildDiscreteActionMenu");
    assert.ok(content.includes("getBackpackItemsSummary"), "Must extract backpack items summary");
    assert.ok(content.includes("HOLD_ITEM"), "Must support HOLD_ITEM action");
    assert.ok(content.includes("STOW_ITEM"), "Must support STOW_ITEM action");
    assert.ok(content.includes("SIT_DOWN"), "Must support SIT_DOWN action");
    assert.ok(content.includes("FOLLOW"), "Must support FOLLOW action");
    assert.ok(content.includes("你第一时间并没有产生下意识的身体动作"), "Must remind chat of no first-reflex action fallback");
});

test("Verify creaturechat_yhysm_presentation.js prompt decoupling", (t) => {
    const filePath = path.join(__dirname, "../server_scripts/creaturechat_yhysm_presentation.js");
    const content = fs.readFileSync(filePath, "utf-8");

    // Must not inject presentationProtocol into general Chat persona
    assert.ok(content.includes("var texts = [];"), "Persona fragments must not inject YHSM protocol into general chat");

    // Must export global.cchatYhsm for JEV consumption
    assert.ok(content.includes("global.cchatYhsm = {"), "Must export global.cchatYhsm");
});
