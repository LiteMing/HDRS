// SPDX-FileCopyrightText: 2026 LiteMing
// SPDX-License-Identifier: AGPL-3.0-or-later
// UI-1 FIND-STUFF FIXTURE - proves the custom interaction button with the
// panel input. Place in kubejs/server_scripts/.
//
// Registers a "找东西" panel button for yokai NPCs: the player types a
// target into the interaction panel input (e.g. 狗), clicks the button,
// and the script scans living entities near the NPC, matches the target
// against type names / custom names, and bubbles the result.
//
// SEMANTIC BOUNDARY (AGENTS.md principle 11): the script layer is a
// DETERMINISTIC seam. Only EXPLICIT alias mapping (script-owned, single
// language, marked as such) and raw name/type matching happen here.
// Fuzzy natural language ("随便指个东西") is NOT guessed with keywords —
// the script asks the player to name a concrete target and hands real
// understanding back to the dialogue (LLM + resolverCalls path).
(function () {
    var AABB = Java.loadClass('net.minecraft.world.phys.AABB');
    var UUID = Java.loadClass('java.util.UUID');

    // Script-owned, explicit alias table (zh only; a LOCAL deterministic
    // aid, never a general semantic layer).
    var ALIASES = {
        '狗': ['wolf', '狼'],
        '狼': ['wolf', '狼'],
        '猫': ['cat', '猫'],
        '妖精': ['youkai', 'fairy', '妖精'],
        '妖怪': ['youkai', 'fairy', '妖怪'],
        '骷髅': ['skeleton', '骷髅'],
        '僵尸': ['zombie', '僵尸'],
        '苦力怕': ['creeper', '苦力怕']
    };

    function matchingTargets(raw) {
        var targets = [raw];
        var mapped = ALIASES[raw] || [];
        for (var i = 0; i < mapped.length; i++) targets.push(mapped[i]);
        return targets;
    }

    function scanNearby(npc, targets) {
        let world = npc.level;
        let found = [];
        var box = new AABB(npc.blockPosition()).inflate(16.0);
        var entities = world.getEntities(null, box, function (e) {
            return e.isAlive() && e.getUUID().toString() !== npc.getUUID().toString();
        });
        var it = entities.iterator();
        while (it.hasNext()) {
            var e = it.next();
            let name = e.getName().getString();
            let type = e.getType().toString();
            for (var i = 0; i < targets.length; i++) {
                var t = targets[i];
                if (t && (name.indexOf(t) >= 0 || type.indexOf(t) >= 0)) {
                    found.push(name);
                    break;
                }
            }
            if (found.length >= 5) break;
        }
        return found;
    }

    var interactionReg = CreatureChatEvents.registerCustomInteraction(
        'mystia:find_stuff',
        '找东西',
        function (json) {
            var input = JSON.parse(json);
            var npcId = input.npcId || '';
            var target = (input.input || '').trim();
            console.info('[cchat-find-stuff] clicked npc=' + npcId + ' target=' + target);
            if (!target) {
                return '你想让我找什么呀？在互动面板的输入框里告诉我一个具体目标，比如「狗」或「骷髅」。';
            }
            var server = Utils.getServer();
            if (server === null) {
                return '……我现在感觉不到这个世界，稍后再试试吧。';
            }
            var npc = null;
            var worlds = server.getAllLevels();
            var worldIt = worlds.iterator();
            while (worldIt.hasNext()) {
                let level = worldIt.next();
                var candidate = level.getEntity(UUID.fromString(npcId));
                if (candidate !== null) {
                    npc = candidate;
                    break;
                }
            }
            if (npc === null) {
                return '唔，我找不到自己在哪里了……';
            }
            let found = scanNearby(npc, matchingTargets(target));
            if (found.length === 0) {
                // Honest miss + hand the understanding back to the dialogue.
                return '你说的「' + target + '」我在附近没找到。如果你指的是某种特定的家伙，直接告诉我它长什么样，我帮你仔细看看。';
            }
            return '我在附近找到了这些和「' + target + '」相关的：' + found.join('、') + '。要去找它们吗？';
        },
        function (json) {
            // Availability: only yokai NPCs (and any player).
            try {
                var state = JSON.parse(json);
                return (state.entityTypeId === 'youkaishomecoming:youkai'
                    || state.entityTypeId === 'youkaishomecoming:mystia') ? 'true' : 'false';
            } catch (e) {
                return 'false';
            }
        },
        function (json) {
            // Usability hard gate: friendship >= 1 required; the button
            // stays VISIBLE but grey/unclickable below the gate.
            try {
                var state = JSON.parse(json);
                return ((state.friendship || 0) >= 1) ? 'true' : 'false';
            } catch (e) {
                return 'false';
            }
        },
        '让 NPC 在附近寻找你说的目标（例如：狗）。',
        '需要与这位 NPC 的友谊值 ≥1 才能请它帮忙找东西。',
        '要找什么？例如：狗'
    );
    console.info('[cchat-find-stuff] registerCustomInteraction: ' + interactionReg.isSuccess());
})();
