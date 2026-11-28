// priority: 95
// SPDX-License-Identifier: AGPL-3.0-or-later
// Optional: copy this file into kubejs/server_scripts to install; remove and /reload to uninstall.
(function (root) {
    // These distances bound physical engagement only; native hearing range owns the audience.
    root.createCchatEmbodiedDialoguePolicy = function (options) {
        options = options || {};
        var enabled = options.enabled || function () { return true; };
        // Departure text is author supplied; lost sight alone does not establish that someone left.
        var reaction = options.reaction || function () { return ''; };
        function microPause(text) {
            var first = text.split(/[。.!！]\s*/, 1)[0];
            return first.indexOf('?') >= 0 || first.indexOf('？') >= 0
                || text.length >= 60 && /[!！]$/.test(text);
        }
        return function (raw) {
            var fact = JSON.parse(String(raw)), result;
            if (!enabled(fact)) result = { action: 'PASS' };
            else if (fact.phase === 'BEGIN') result = fact.distance <= (fact.companion ? 12 : 6)
                ? { action: 'CONTINUE', ttlTicks: 2400 } : { action: 'RELEASE' };
            else if (fact.phase === 'SPOKEN') result = { action: 'CONTINUE', ttlTicks: Math.max(120, Math.min(900, fact.text.length * 2)) };
            else if (fact.phase === 'INTERRUPTED') result = { action: 'CONTINUE', reaction: reaction(fact), reactionTicks: 30 };
            else if (fact.distance > (fact.companion ? 12 : 7.5))
                // Walking away releases damping/look without cancelling speech or creating a breakpoint.
                result = { action: 'RELEASE' };
            else if (fact.blockedTicks > 0)
                result = { action: 'CONTINUE', speedFactor: fact.holdMovement ? 0 : 1, look: 'KEEP' };
            else {
                var pause = fact.companion && fact.generated && fact.sinceSpokenTicks < 25 && microPause(fact.text);
                result = { action: 'CONTINUE', speedFactor: fact.holdMovement || pause ? 0
                    : fact.companion ? 1 : fact.inFront && fact.distance <= 3 ? 0 : 0.2,
                    look: fact.companion ? 'COMPANION' : 'PLAYER', yawLimit: fact.companion ? 45 : 180, headStep: 10 };
            }
            return JSON.stringify(result);
        };
    };
    if (typeof CreatureChatEvents !== 'undefined') {
        var registered = CreatureChatEvents.registerEmbodiedDialogue('cchat:embodied_dialogue', 0,
            root.createCchatEmbodiedDialoguePolicy());
        if (!registered.isSuccess()) throw new Error('EMBODIED_EXTENSION_REJECTED:' + String(registered.getMessage()));
    }
})(typeof global !== 'undefined' ? global : globalThis);
