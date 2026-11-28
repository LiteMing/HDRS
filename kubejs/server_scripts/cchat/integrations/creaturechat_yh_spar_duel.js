// SPDX-License-Identifier: AGPL-3.0-or-later
// Optional YH adapter for server_scripts. Default: disabled; this is not an install manifest.
// Set ENABLED only after checking the target pack's YH event and target-container API.
// Requires the 1.2.5 CreatureChatEvents facade. No independent spar state or damage handling.
(function () {
    var ENABLED = true;
    var OWNER = 'yh_native_combat';
    if (!ENABLED) return;
    if (typeof CreatureChatEvents === 'undefined' || typeof Java === 'undefined') {
        console.error('[cchat-yh] CreatureChat script facade is unavailable');
        return;
    }
    var YoukaiEntity;
    // Declare the native namespace before optional API lookup. Failed dependency
    // checks must not silently switch these actors to simulated melee.
    var unavailable = CreatureChatEvents.registerNativeCombatAdapter(OWNER, 'youkaishomecoming',
        function () { return false; }, release);
    if (!unavailable.isSuccess()) {
        console.error('[cchat-yh] Native delegation reservation failed: ' + unavailable.getMessage());
        return;
    }
    try {
        YoukaiEntity = Java.loadClass('dev.xkmc.youkaishomecoming.content.entity.youkai.YoukaiEntity');
        Java.loadClass('dev.xkmc.youkaishomecoming.compat.stg.event.StgCombatEvent$Defeat');
        Java.loadClass('dev.xkmc.youkaishomecoming.compat.stg.event.StgCombatEvent$Victory');
    } catch (error) {
        console.error('[cchat-yh] Required YH API unavailable: ' + error);
        return;
    }
    function ready(entity) {
        return entity instanceof YoukaiEntity && entity.targets != null
            && typeof entity.targets.remove === 'function'
            && typeof entity.targets.snapshotIds === 'function';
    }
    function release(entity, opponentId) {
        if (!ready(entity)) return false;
        entity.targets.remove(opponentId);
        // Removing one UUID must preserve all unrelated native targets.
        return !entity.targets.snapshotIds().contains(opponentId);
    }
    function settle(npc, player, playerWon) {
        if (npc == null || player == null) return;
        var receipt = CreatureChatEvents.settlePlayerSpar(npc, player, playerWon);
        if (!receipt.isSuccess()) console.warn('[cchat-yh] Settlement not completed: ' + receipt.getMessage());
    }
    function defeat(event) {
        var player = event.getEntity();
        var opponents = event.getOpponents();
        var seen = {};
        var fatal = event.getFatalSource();
        if (fatal instanceof YoukaiEntity) {
            seen['' + fatal.getUUID()] = true;
            settle(fatal, player, false);
        }
        for (var i = 0; i < opponents.size(); i++) {
            var npc = opponents.get(i);
            var id = '' + npc.getUUID();
            if (npc instanceof YoukaiEntity && !seen[id]) {
                seen[id] = true;
                settle(npc, player, false);
            }
        }
    }
    function victory(event) {
        var npc = event.getDefeated();
        if (npc instanceof YoukaiEntity) settle(npc, event.getEntity(), true);
    }
    // A failed event registration leaves native delegation disabled, with explicit diagnostics.
    var lost = CreatureChatEvents.onExternalEvent(OWNER,
        'dev.xkmc.youkaishomecoming.compat.stg.event.StgCombatEvent$Defeat', defeat);
    var won = CreatureChatEvents.onExternalEvent(OWNER,
        'dev.xkmc.youkaishomecoming.compat.stg.event.StgCombatEvent$Victory', victory);
    if (!lost.isSuccess() || !won.isSuccess()) {
        CreatureChatEvents.removeExternalEvents(OWNER);
        console.error('[cchat-yh] Event subscription unavailable: ' + lost.getMessage() + ' / ' + won.getMessage());
        return;
    }
    var result = CreatureChatEvents.registerNativeCombatAdapter(OWNER, 'youkaishomecoming', ready, release);
    if (!result.isSuccess()) {
        CreatureChatEvents.removeExternalEvents(OWNER);
        console.error('[cchat-yh] Native adapter unavailable: ' + result.getMessage());
        return;
    }
    console.info('[cchat-yh] Native combat adapter ready; STG Defeat/Victory use core SPAR settlement.');
}());
