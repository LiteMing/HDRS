// priority: 115
// SPDX-License-Identifier: AGPL-3.0-or-later
// Seven-argument fixed-speech publisher. Never delegates new options to an old lossy wrapper.
(function (root) {
    function create(api, hooks) {
        hooks = hooks || {};
        function publish(entity, text, label, nearRadius, farRadius, queuePolicy, extraOptions) {
            if (!entity || !text || !api || typeof api.publishNpcMessage !== 'function') return false;
            var id = String(entity.uuid || ''), extra = extraOptions || {}, policy = queuePolicy || 'DROP_IF_BUSY';
            if (!id) return false;
            if (policy !== 'WAIT' && policy !== 'DROP_IF_BUSY') return false;
            if (policy === 'DROP_IF_BUSY' && hooks.isNpcSpeakingSafe && hooks.isNpcSpeakingSafe(id)) return false;
            if (policy === 'DROP_IF_BUSY' && extra.bypassLlmGate !== true && hooks.canLlmConductNow && hooks.canLlmConductNow(entity)) return false;
            var near = nearRadius == null ? 24.0 : Number(nearRadius), far = farRadius == null ? 96.0 : Number(farRadius);
            if (!isFinite(near) || !isFinite(far) || near < 0 || far < near || far > 1024) return false;
            var players = [], nearby = false, list = entity.level && entity.level.players;
            if (!list) return false;
            function visit(player) {
                if (!player || player.level !== entity.level || entity.distanceToSqr(player) > far * far) return;
                players.push(String(player.uuid));
                if (entity.distanceToSqr(player) <= near * near) nearby = true;
            }
            if (typeof list.forEach === 'function') list.forEach(visit);
            else for (var i = 0; i < list.length; i++) visit(list[i]);
            if (!players.length) return false;
            var options = { audience: nearby ? 'NEARBY' : 'PLAYERS', label: label || '日常',
                queuePolicy: 'DROP_IF_BUSY', typewriter: true, typewriterSpeedMs: 40 };
            if (nearby) options.radius = near;
            else options.recipients = players;
            ['mode', 'showInChat', 'recordSpeech', 'typewriter', 'typewriterSpeedMs', 'voiceCacheTag'].forEach(function (key) {
                if (Object.prototype.hasOwnProperty.call(extra, key)) options[key] = extra[key];
            });
            try {
                if (policy === 'WAIT') {
                    if (!extra.owner || typeof api.queueNpcMessage !== 'function') throw new Error('SPEECH_LIFECYCLE_API_UNAVAILABLE');
                    var queued = api.queueNpcMessage(extra.owner, id, String(text), JSON.stringify(options));
                    if (!queued || !queued.isSuccess()) throw new Error(queued ? String(queued.getMessage()) : 'SPEECH_QUEUE_REJECTED');
                    return String(queued.getPayload().requestId());
                }
                var result = api.publishNpcMessage(id, String(text), JSON.stringify(options));
                return !!result && result.isSuccess() && Number(result.getPayload()) > 0;
            } catch (error) {
                if (policy === 'WAIT') throw error;
                if (hooks.cchatLog && hooks.cchatLog.error) hooks.cchatLog.error('FIXED_SPEECH', 'publish failed npc=' + id, error);
                return false;
            }
        }
        publish.queue = function (owner, entity, text, label, nearRadius, farRadius, options) {
            return publish(entity, text, label, nearRadius, farRadius, 'WAIT', Object.assign({}, options || {}, { owner: owner }));
        };
        return publish;
    }
    root.createCchatFixedSpeech = create;
    if (typeof global !== 'undefined' && typeof Java !== 'undefined') {
        global.createCchatFixedSpeech = create;
        global.publishCchatFixedSpeech = create(Java.loadClass('com.owlmaddie.events.KubeJSEventHelper'), global);
    }
})(typeof globalThis !== 'undefined' ? globalThis : this);
