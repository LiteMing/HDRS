(function () {
// SPDX-FileCopyrightText: 2026 LiteMing
// SPDX-License-Identifier: AGPL-3.0-or-later
// SMOKE FIXTURE - NOT a product feature. Place in kubejs/server_scripts/.
//
// This fixture proves the extension action registration path works end to end.
// It has no play semantics: it does not call FOLLOW/PROTECT, writes no config,
// persistence, world or memory, and only returns a bounded structured result.
// Real play actions belong in downstream modpacks, not in CreatureChat.

// Debug: capture and log registration results so failures are visible.
var actionResult = CreatureChatEvents.registerExtensionAction(
    'test',            // namespace
    'record_marker',   // id -> test:record_marker
    'STRING',          // argument kind
    'Record a marker string and confirm receipt', // prompt hint
    (context) => {
        var argument = context.stringArgument();
        if (!argument) {
            return JSON.stringify({ success: false, detail: 'missing argument' });
        }
        var clipped = argument.length > 128 ? argument.substring(0, 128) : argument;
        return JSON.stringify({
            success: true,
            perception: 'Marker recorded: ' + clipped
        });
    }
);
console.info('[cchat-smoke] registerExtensionAction result: ' + JSON.stringify(actionResult));

// Promotion condition smoke: a counter that always reports zero progress,
// so it never unlocks a promotion by itself. Returns a bounded JSON string.
var promoResult = CreatureChatEvents.registerPromotionCondition(
    'test',                  // namespace
    'never_satisfied',       // id -> test:never_satisfied
    'COUNTER',               // kind
    'Smoke fixture condition (never satisfied)', // label
    1, 100,                  // threshold range
    (context) => {
        return JSON.stringify({
            current: 0,
            required: context.configuredThreshold(),
            satisfied: false,
            note: 'smoke'
        });
    }
);
console.info('[cchat-smoke] registerPromotionCondition result: ' + promoResult.isSuccess());

// Smoke satisfied condition: always passes, so a promotion rule referencing it
// can actually advance in the panel. Used for the NEW-40.1 real promotion
// smoke; not a product default.
var alwaysResult = CreatureChatEvents.registerPromotionCondition(
    'test',                  // namespace
    'always_satisfied',      // id -> test:always_satisfied
    'BOOLEAN',               // kind
    'Smoke fixture condition (always satisfied)', // label
    1, 1,                    // threshold range
    (context) => {
        return JSON.stringify({
            current: 1,
            required: 1,
            satisfied: true,
            note: 'smoke ok v2'
        });
    }
);
console.info('[cchat-smoke] registerPromotionCondition(always_satisfied) result: ' + alwaysResult.isSuccess());

// Resolver smoke (NEW-23b): a pure JSON-in/JSON-out resolver proving the
// registration + bounded invocation path. No play semantics, no world writes.
var resolverResult = CreatureChatEvents.registerResolver(
    'test',                 // namespace
    'echo',                 // id -> test:echo
    '{"type":"object"}',    // input schema (bounded description)
    '{"type":"object"}',    // output schema
    'NORMAL',               // cost category: TRIVIAL | NORMAL | EXPENSIVE
    2000,                   // timeout ms
    1024,                   // max input bytes
    1024,                   // max output bytes
    2,                      // max concurrent calls per owner
    (inputJson) => {
        return '{"echo":' + inputJson + '}';
    }
);
console.info('[cchat-smoke] registerResolver success: ' + resolverResult.isSuccess());

var invokeResult = CreatureChatEvents.invokeResolver(
    'test:echo', '00000000-0000-0000-0000-000000000000', JSON.stringify({v: 1})
);
if (invokeResult.isSuccess()) {
    var resolverPayload = invokeResult.getPayload();
    console.info('[cchat-smoke] invokeResolver success=' + resolverPayload.isSuccess()
        + ' output=' + resolverPayload.output().toString());
} else {
    console.info('[cchat-smoke] invokeResolver FAILED: ' + invokeResult.getMessage());
}
console.info('[cchat-smoke] listResolvers count: ' + CreatureChatEvents.listResolvers().length);

// Namespaced field smoke (C1.2): a consumer that echoes the received JSON into
// the log. Proves registration + reload cleanup; no play semantics.
var fieldResult = CreatureChatEvents.registerNamespacedField(
    'test',                 // namespace
    'echo_field',           // key -> test:echo_field
    '{"type":"object"}',    // bounded schema description
    1024,                   // max value bytes
    4,                      // max JSON depth
    (json, state) => {
        console.info('[cchat-smoke] echo_field consumed: ' + json
            + ' npc=' + state.npcId() + ' player=' + state.playerId()
            + ' friendship=' + state.friendship());
    }
);
console.info('[cchat-smoke] registerNamespacedField success: ' + fieldResult.isSuccess());
console.info('[cchat-smoke] listNamespacedFields count: ' + CreatureChatEvents.listNamespacedFields().length);


})();

