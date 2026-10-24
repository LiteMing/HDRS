// priority: 89
// SPDX-License-Identifier: AGPL-3.0-or-later
// Read-only adapters. They expose existing script state, never own the source NPC.
(function () {
    // Native status uses non-finite numbers for values not evaluated yet.
    // Preserve that absence as null; Gson's NaN output is not browser JSON.
    function finiteNumber(value) {
        if (value === null || value === undefined) return null;
        var number = Number(value);
        return isFinite(number) ? number : null;
    }
    global.cchatNpcSpeechInfo = function (npcId) {
        var speech = null;
        try {
            var api = Java.loadClass('com.owlmaddie.events.KubeJSEventHelper');
            if (typeof api.getNpcSpeechStatus === 'function') {
                var result = api.getNpcSpeechStatus(String(npcId));
                if (result && result.isSuccess()) {
                    var status = result.getPayload(), controls = status.controls(), leases = [];
                    if (controls) {
                        var items = controls.leases();
                        for (var i = 0; i < items.size(); i++) {
                            var lease = items.get(i), paths = [];
                            lease.frozenPaths().forEach(function (path) { paths.push(String(path)); });
                            leases.push({ owner: String(lease.owner()), multiplier: finiteNumber(lease.multiplier()), frozenPaths: paths,
                                pauseAutonomous: !!lease.pauseAutonomous(), expiresTick: finiteNumber(lease.expiresTick()) });
                        }
                    }
                    speech = { urge: finiteNumber(status.urge()), threshold: finiteNumber(status.threshold()),
                        trigger: String(status.trigger()), blocker: String(status.blocker()), decision: String(status.decision() || ''),
                        cap: finiteNumber(status.cap()), accumulationMultiplier: finiteNumber(status.accumulationMultiplier()),
                        controls: controls ? { multiplier: finiteNumber(controls.multiplier()), paused: !!controls.paused(), leases: leases } : null };
                    if (typeof api.getUrgePulsePolicy === 'function') {
                        var pulse = api.getUrgePulsePolicy(String(npcId));
                        if (pulse) speech.pulse = { enabled: !!pulse.enabled(), firstMultiplier: finiteNumber(pulse.firstMultiplier()),
                            repeatMultiplier: finiteNumber(pulse.repeatMultiplier()), minimumMultiplier: finiteNumber(pulse.minimumMultiplier()),
                            recoveryTicks: finiteNumber(pulse.recoveryTicks()), freshTicks: finiteNumber(pulse.freshTicks()) };
                    }
                }
            }
        } catch (error) { speech = { blocker: 'STATUS_UNAVAILABLE', error: String(error.message || error) }; }
        return speech;
    };

    global.cchatEntityStateSources = global.cchatEntityStateSources || {};
    global.cchatEntityStateSources.reimu_adventure = {
        id: 'reimu_adventure', name: '灵梦冒险模式', states: ['SHRINE', 'ADVENTURE', 'COMPANION_ACTIVE'],
        available: function () { return !!(global.reimuMode && global.reimuMode.getStatus); },
        supports: function (entity) { return String(entity.type) === 'youkaishomecoming:shrine_maiden'; },
        read: function (entity, server) {
            if (!this.available()) throw new Error('ENTITY_STATE_SOURCE_UNAVAILABLE:reimu_adventure');
            var status = global.reimuMode.getStatus(entity, server);
            return { state: status.mode === 'ADVENTURE' && status.adventureActive === true ? 'COMPANION_ACTIVE' : String(status.mode),
                entry_ready: status.companionActive === true, companion_uuid: String(status.companionId || ''),
                locomotion: String(status.locomotion || ''), ground_policy: status.groundPolicy,
                is_flying: status.isFlying === true };
        }
    };
})();
