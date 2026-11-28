// SPDX-License-Identifier: AGPL-3.0-or-later
// CChat dev4 + OpenYSM HCD 0.6.1. Optional client-only speech presentation.
(function () {
    var Speech, Overlays;
    try {
        Speech = Java.loadClass('com.owlmaddie.ui.NpcSpeechPresentation');
        Overlays = Java.loadClass('rip.ysm.api.client.EntityAnimationOverlayAPI');
    } catch (missing) {
        console.info('[CChat gestures] Optional speech/overlay API unavailable; bridge disabled.');
        return;
    }
    var owner = 'cchat:speech_gestures';
    // Re-evaluation replaces the previous provider, including when the configuration is disabled.
    Overlays.unregisterProvider(owner);
    var config = JsonIO.read('kubejs/config/cchat_speech_gestures.json');
    if (!config || config.enabled !== true || !config.models) return;
    var transition = Number(config.transition_ticks);
    if (!isFinite(transition) || transition < 0) throw new Error('Invalid gesture transition_ticks');
    var seen = Object.create(null);
    var active = Object.create(null);
    var world = Client.level;
    Object.keys(config.models).forEach(function (model) {
        var entries = config.models[model].talk || [];
        entries.forEach(function (entry) {
            if (!entry.clip || !(entry.clip_ticks > 0) || !entry.bones || !entry.bones.length)
                throw new Error('Invalid dialogue animation binding: ' + model);
        });
    });

    function snapshotEntries(visit) {
        var iterator = Speech.snapshots().entrySet().iterator();
        while (iterator.hasNext()) {
            var entry = iterator.next();
            visit(String(entry.getKey()), entry.getValue());
        }
    }
    // Reload resumes only an unfinished presentation; completed reading windows stay idle.
    function hash(text) {
        var value = 0;
        for (var i = 0; i < text.length; i++) value = (value * 31 + text.charCodeAt(i)) | 0;
        return value >>> 0;
    }
    function eligible(state) {
        return state.alive() && !state.sleeping() && !state.swimming()
            && !state.fallFlying() && !state.passenger() && !state.usingItem()
            && state.hurtTicks() === 0 && !state.swinging() && !state.hasTarget();
    }
    Overlays.registerProvider(owner, function (entity, model) {
        var state = Overlays.activity(entity);
        if (!state) return null;
        var event = active[String(state.entityId())];
        if (!event || event.cancelled) return null;
        if (!eligible(state)) { event.cancelled = true; return null; }
        var key = String(model);
        if (event.model && event.model !== key) { event.cancelled = true; return null; }
        var now = Number(Overlays.gameTime(world));
        if (event.overlay && now >= event.until) {
            event.overlay = null; event.at = now; event.cycle++;
        }
        if (!event.overlay) {
            event.model = key;
            var binding = config.models[key];
            var choices = binding && binding.talk;
            if (!choices || !choices.length) { event.cancelled = true; return null; }
            var clip = choices[(hash(event.utterance) + event.cycle) % choices.length];
            // Renew before the one-shot's exit, blending straight into the next authored clip.
            event.at = now;
            event.until = now + Math.ceil(Number(clip.clip_ticks) + transition);
            event.overlay = Overlays.create(String(clip.clip), owner + ':' + event.utterance + ':' + event.cycle,
                event.at, Math.ceil(Number(clip.clip_ticks) + transition + 3), transition, clip.bones, 0);
        }
        return event.overlay;
    });
    ClientEvents.tick(function () {
        if (Client.level !== world) {
            world = Client.level; seen = Object.create(null); active = Object.create(null);
        }
        if (!world) return;
        var now = Number(Overlays.gameTime(world));
        var present = Object.create(null);
        snapshotEntries(function (id, snapshot) {
            present[id] = true;
            var utterance = String(snapshot.utteranceId());
            if (snapshot.complete()) { seen[id] = utterance; delete active[id]; return; }
            if (seen[id] !== utterance) {
                delete active[id];
                if (snapshot.visibleGlyphs() > 0) {
                    seen[id] = utterance;
                    active[id] = { utterance: utterance, at: now, cycle: 0, model: '', overlay: null, cancelled: false };
                }
            }
        });
        Object.keys(seen).forEach(function (id) {
            if (!present[id]) { delete seen[id]; delete active[id]; }
        });
        Object.keys(active).forEach(function (id) {
            if (now < active[id].at) { delete active[id]; }
        });
    });
})();
