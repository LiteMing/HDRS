// SPDX-License-Identifier: AGPL-3.0-or-later
// Optional reusable conversation adapter. Character/quest scripts own initiation and settlement.
(function () {
    const CChat = typeof CreatureChatEvents !== 'undefined' ? CreatureChatEvents
        : (typeof KubeJSEventHelper !== 'undefined' ? KubeJSEventHelper : null);
    if (!CChat) return;
    if (global.cchatFocusedTalk) global.cchatFocusedTalk.dispose();
    const UUID = Java.loadClass('java.util.UUID');
    const ArrayList = Java.loadClass('java.util.ArrayList');
    const Options = Java.loadClass('com.owlmaddie.api.ScriptedConversationOptions');
    const defaults = Options.defaults();
    const active = new Map();
    let disposed = false;
    let disposing = false;

    function list(values) {
        const result = new ArrayList();
        (values || []).forEach(value => result.add(String(value)));
        return result;
    }
    function sid(value) { return UUID.fromString(String(value)); }
    function invoke(callback, value) {
        if (typeof callback !== 'function') return;
        try { callback(value); }
        catch (error) { console.error('[cchat-focused] callback failed: ' + error); }
    }
    function receipt(id, reason, interrupted) {
        return {session_id: id, reason: String(reason), interrupted: interrupted,
            evidence: CChat.getScriptedConversationEvidence(sid(id)),
            session: CChat.getScriptedConversation(sid(id))};
    }
    function terminal(event, interrupted) {
        if (disposed) return;
        const id = String(event.sessionId());
        const callbacks = active.get(id);
        if (!callbacks) return;
        // Remove before calling author code: callbacks may close/cancel/reenter.
        active.delete(id);
        invoke(interrupted ? callbacks.onInterrupt : callbacks.onEnd,
            receipt(id, event.reason(), interrupted));
    }

    CChat.onScriptedConversationTurn(event => {
        if (disposed) return;
        const callbacks = active.get(String(event.sessionId()));
        if (callbacks) invoke(callbacks.onTurn, event);
    });
    CChat.onScriptedConversationPlayerInput(event => {
        if (disposed) return;
        const callbacks = active.get(String(event.sessionId()));
        if (callbacks) invoke(callbacks.onInput, event);
    });
    CChat.onScriptedConversationEnd(event => terminal(event, false));
    CChat.onScriptedConversationInterrupt(event => terminal(event, true));

    const adapter = {
        start: function (options) {
            if (disposed || disposing) return {session_id: null, reason: 'script_disposed'};
            if (!options || !options.observer || !options.npcs || !options.npcs.length)
                return {session_id: null, reason: 'conversation_context_required'};
            const result = CChat.startTopicConversationForPlayers(options.observer, list(options.npcs),
                list(options.players), options.topic || '', options.director || '',
                options.maxTurns == null ? defaults.maxTurns() : options.maxTurns,
                options.minIntervalMs == null ? defaults.minIntervalMs() : options.minIntervalMs, true,
                options.replyWindowMs == null ? defaults.replyWindowMs() : options.replyWindowMs);
            if (!result.isSuccess()) return {session_id: null, reason: String(result.getMessage())};
            const id = String(result.getPayload());
            const snapshot = CChat.getScriptedConversation(sid(id));
            // start may synchronously fail/cancel in another listener; never retain a dead handle.
            if (!snapshot.isSuccess() || !snapshot.getPayload().running())
                return {session_id: null, reason: snapshot.isSuccess()
                    ? String(snapshot.getPayload().endReason()) : String(snapshot.getMessage())};
            active.set(id, {onTurn: options.onTurn, onInput: options.onInput,
                onEnd: options.onEnd, onInterrupt: options.onInterrupt});
            return {session_id: id, reason: ''};
        },
        close: function (id) {
            return !disposed && active.has(String(id))
                ? CChat.closeScriptedConversationTopic(sid(id)) : null;
        },
        cancel: function (id) {
            return !disposed && active.has(String(id)) ? CChat.cancelScriptedConversation(sid(id)) : null;
        },
        evidence: function (id) { return CChat.getScriptedConversationEvidence(sid(id)); },
        status: function (id) { return CChat.getScriptedConversation(sid(id)); },
        dispose: function () {
            if (disposed || disposing) return;
            disposing = true;
            // Cancel while callbacks still have their evidence/terminal event; then disarm stale listeners.
            Array.from(active.keys()).forEach(id => {
                const result = CChat.cancelScriptedConversation(sid(id));
                // Native bindings clear listeners before new scripts load during /reload.
                // A successful native cancel is authoritative even when our old event listener was removed.
                const callbacks = active.get(id);
                if (callbacks && result.isSuccess()) {
                    active.delete(id);
                    const state = CChat.getScriptedConversation(sid(id));
                    invoke(callbacks.onInterrupt, receipt(id, state.getPayload().endReason(), true));
                }
            });
            active.clear();
            disposed = true;
            disposing = false;
        }
    };
    global.cchatFocusedTalk = adapter;
    if (typeof ServerEvents !== 'undefined') {
        if (typeof ServerEvents.loaded === 'function')
            ServerEvents.loaded(() => { if (global.cchatFocusedTalk === adapter) disposed = false; });
        if (typeof ServerEvents.unloaded === 'function')
            ServerEvents.unloaded(() => { if (global.cchatFocusedTalk === adapter) adapter.dispose(); });
    }
})();
