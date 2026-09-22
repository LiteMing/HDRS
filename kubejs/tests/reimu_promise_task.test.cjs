// SPDX-License-Identifier: AGPL-3.0-or-later
// Contract checks for the durable NPC promise controller.  The Minecraft
// runtime owns Java inventories and navigation, so the offline suite checks
// the state-machine contract and its non-cheating boundaries here.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const file = path.resolve(__dirname, '../server_scripts/creaturechat_reimu_promise_task.js');
const source = fs.readFileSync(file, 'utf8');

test('承诺任务只从结构化 action 进入，resolver 只读并提供本轮候选集', () => {
    assert.match(source, /registerExtensionAction\(\s*'cchat',\s*'commit_task'/);
    assert.match(source, /registerResolver\('cchat',\s*'promise_task'/);
    assert.match(source, /registerResolver\('cchat',\s*'promise_target_catalog'/);
    assert.match(source, /registerResolver\('cchat',\s*'craft_target_catalog'/);
    assert.match(source, /cchat:craft_target_catalog',\s*'FIRST_ROUND_INDEX'/);
    assert.match(source, /candidateToken/);
    assert.match(source, /target must be a current verified candidate/);
    assert.doesNotMatch(source, /onPlayerSendMessage\(/);
    assert.doesNotMatch(source, /onPlayerReceiveMessage\(/);
    assert.doesNotMatch(source, /fallbackFromReply|capturePlayerMessage|reply_fallback/);
    assert.match(source, /registerPerceptionProducer\(PROMISE_PRODUCER_ID/);
    assert.match(source, /REIMU_PRODUCER_ALIAS/);
    assert.match(source, /syncTaskFixture\(entity, state\)/);
    assert.match(source, /PROMISE_PRODUCER_ID = 'cchat:promise_task'/);
    assert.match(source, /PROMISE_ADAPTERS/);
    assert.match(source, /adapterFor\(/);
    assert.match(source, /requestNpcReactionFromFixture\(/);
    assert.match(source, /emitProposalRejection\(/);
    assert.match(source, /promise_task_proposal/);
    assert.match(source, /playerId: state\.playerId/);
    assert.match(source, /payload: taskFacts\(state\)/);
    assert.match(source, /causalRoot/);
    assert.match(source, /entry\.causalRoot/);
    assert.doesNotMatch(source, /function say\(/);
    assert.doesNotMatch(source, /publishNpcMessageSafe\(/);
});

test('承诺协议与语言和示例物品解耦，内容通过 adapter 能力扩展', () => {
    assert.match(source, /target\.kind/);
    assert.match(source, /target\.key/);
    assert.match(source, /"target":\{"kind":"item","key":"namespace:item"\}/);
    assert.match(source, /function registerPromiseAdapter\(/);
    assert.match(source, /registerAdapter: registerPromiseAdapter/);
    assert.match(source, /worksiteRole/);
    assert.match(source, /locationKey/);
    assert.match(source, /targetKinds/);
    assert.match(source, /processors/);
    assert.match(source, /function setupProcessor\(/);
    assert.match(source, /function harvestProcessor\(/);
    assert.match(source, /targetHandlerFor\(/);
    assert.match(source, /TARGET_KIND_HANDLER_UNAVAILABLE/);
    assert.match(source, /stage = 'processing'/);
    assert.match(source, /PROCESSING_STARTED/);
    assert.doesNotMatch(source, /饭团|rice_ball|onigiri/);
    assert.doesNotMatch(source, /给你|做个|做两个/);
});

test('任务终态保留可查询快照，活动 owner 才会被清理', () => {
    assert.match(source, /var RESULT_KEY = 'cchat_promise_task_result'/);
    assert.match(source, /function readTerminalResult\(/);
    assert.match(source, /persistentData\.putString\(RESULT_KEY/);
    assert.match(source, /getLastResult: function/);
    assert.match(source, /terminalResults\[id\] = completed/);
});

test('任务阶段覆盖搜索、材料、烹饪、持有、交付和终止', () => {
    for (const stage of [
        'going_worksite', 'waiting_materials', 'cooking', 'going_player'
    ]) {
        assert.match(source, new RegExp("stage === '" + stage + "'"));
    }
    assert.match(source, /function complete\(/);
    assert.match(source, /function fail\(/);
    assert.match(source, /completed\.stage = state\.stage === 'failed' \? 'failed' : 'completed'/);
    assert.match(source, /clearTask\(entity, state\)/);
    assert.match(source, /entity\.persistentData\.putString\(TASK_KEY/);
    assert.match(source, /entity\.persistentData\.remove\(TASK_KEY/);
    assert.match(source, /taskId:\s*UUID\.randomUUID\(\)/);
    assert.match(source, /completionKey:/);
    assert.match(source, /navigationId/);
    assert.match(source, /reward_pending/);
    assert.match(source, /drop_committed/);
});

test('材料和成品都来自真实库存或配方结果，不直接生成目标物品', () => {
    assert.match(source, /function normalizeTarget\(raw, entity, player, causalRoot\)/);
    assert.match(source, /function issueTargetSet\(/);
    assert.doesNotMatch(source, /饭团|rice_ball|onigiri/);
    assert.doesNotMatch(source, /request\.indexOf|reply\.indexOf|\/(给你|做个|做两个)/);
    assert.match(source, /getRecipeManager\(\)|server\.recipeManager/);
    assert.match(source, /recipe\.getIngredients\(\)/);
    assert.match(source, /getOutputContainer\(\)/);
    assert.match(source, /scanStorage\(entity\.level/);
    assert.match(source, /takePool\(entity/);
    assert.match(source, /decrementInventory\(/);
    assert.match(source, /harvestPot\(/);
    assert.match(source, /dropTowards\(entity, result, player\)/);
    assert.match(source, /fulfillment/);
    assert.match(source, /targetKind/);
    assert.match(source, /recipeProcessor\(/);
    assert.match(source, /ftbItemTaskIds/);
    assert.match(source, /completeFtbMaterials\(/);
    assert.match(source, /ftbMaterialsCompleted/);
    assert.match(source, /ftbCompleted/);
    assert.match(source, /remainingQuantity/);
    assert.match(source, /storeProduced\(/);
    assert.doesNotMatch(source, /addGiftRaw\([^\n]+state\.target/);
});

test('FTB Quests 是可选的显示桥接，本地 FSM 仍有超时和失败回退', () => {
    assert.match(source, /FTBQuestsAPI\.api\(\)\.getQuestFile/);
    assert.match(source, /new ItemTaskClass/);
    assert.match(source, /new CheckmarkTaskClass/);
    assert.match(source, /quest\.setRawTitle\(state\.target\.label\)/);
    assert.match(source, /local task remains authoritative/);
    assert.match(source, /materialDeadline/);
    assert.match(source, /processDeadline/);
    assert.match(source, /cookDeadline/);
    assert.match(source, /deliveryDeadline/);
    assert.match(source, /navigation start failed/);
});

test('失败反应看到的是已收口的 task，而不是仍占用 NPC 的旧 owner', () => {
    const failBlock = source.match(/function fail\(entity, state, reasonCode\)[\s\S]*?\n    \}/);
    assert.ok(failBlock, '必须存在统一失败出口');
    const block = failBlock[0];
    assert.ok(block.indexOf('clearTask(entity, state)') < block.indexOf("emitTaskEvent(entity, state, 'FAILED'"),
        '失败事件请求自然反应前必须先清理活动 task');
    assert.match(block, /terminal: true/);
    assert.match(source, /if \(!options \|\| !options\.terminal\) writeTask\(entity, state\);/);
});
