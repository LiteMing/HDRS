// priority: 86
// SPDX-License-Identifier: AGPL-3.0-or-later
(function (globalThis) {
    var files = null;
    var observed = {}, tick = 0, hostUnavailable = false;
    function reportHostUnavailable() {
        if (!hostUnavailable) console.error('[CChat] STORY_DEVICE_HOST_UNAVAILABLE: update CreatureChat and restart the game; device authorization is unavailable.');
        hostUnavailable = true;
    }
    function rt() { return globalThis.cchatDirectorRuntime; }
    function storage() {
        if (!files) {
            var Store = Java.loadClass('com.owlmaddie.studio.StoryDeviceFiles');
            files = new Store();
        }
        return files;
    }
    function read(name) { var text = storage().read(name); return text === null ? null : JSON.parse(String(text)); }
    function write(name, value) { storage().write(name, JSON.stringify(value)); }
    var cachedPolicy = null, cachedPolicyText = null;
    function policy() {
        var text = storage().read('policy.json');
        if (text === null) return { version: 1, devices: {}, allow: [], deny: [] };
        if (text === cachedPolicyText && cachedPolicy) return cachedPolicy;
        var p;
        try { p = JSON.parse(String(text)); } catch (invalid) { throw new Error('STORY_DEVICE_POLICY_INVALID'); }
        if (!p || p.version !== 1 || !p.devices || typeof p.devices !== 'object' || Array.isArray(p.devices) || !Array.isArray(p.allow) || !Array.isArray(p.deny)) throw new Error('STORY_DEVICE_POLICY_INVALID');
        cachedPolicyText = text;
        cachedPolicy = p;
        return p;
    }
    var cachedHost = null;
    function host() {
        if (cachedHost && cachedHost.context_id === rt().contextId) return cachedHost;
        var h = read('host.json');
        if (!h || h.context_id !== rt().contextId) {
            h = { context_id: rt().contextId, secret: String(Java.loadClass('java.util.UUID').randomUUID()) + String(Java.loadClass('java.util.UUID').randomUUID()) };
            write('host.json', h);
        }
        cachedHost = h;
        return h;
    }
    function issuerIsOp(id) {
        var server = rt().server(), list = server.getPlayerList(), uuid = Java.loadClass('java.util.UUID').fromString(id);
        var online = list.getPlayer(uuid);
        if (online) return !!list.isOp(online.getGameProfile());
        var owner = server.getSingleplayerProfile();
        if (owner && String(owner.getId()) === String(uuid)) return !!list.isOp(owner);
        var Profile = Java.loadClass('com.mojang.authlib.GameProfile');
        return !!list.isOp(new Profile(uuid, ''));
    }
    function refreshIssuers(p) {
        var h = host(), ops = {}, Profile = Java.loadClass('com.mojang.authlib.GameProfile'), UUID = Java.loadClass('java.util.UUID');
        Object.keys(p.devices).forEach(function (id) {
            var grant = p.devices[id];
            if (grant && grant.operator_uuid && !Object.prototype.hasOwnProperty.call(ops, grant.operator_uuid)) {
                try { ops[grant.operator_uuid] = issuerIsOp(grant.operator_uuid); }
                catch (error) { ops[grant.operator_uuid] = false; }
            }
        });
        h.issuer_ops = ops; h.checked_at = Date.now(); write('host.json', h);
    }
    function verify(request) {
        var a = request.authorization, h = host(), p = policy();
        if (!a || a.context_id !== h.context_id || a.request_id !== request.id || Number(a.expires_at) <= Date.now() || Number(a.expires_at) > Date.now() + 11000) throw new Error('STORY_DEVICE_PROOF_INVALID');
        var keys = ['device_id','creator_id','context_id','request_id','permission','access_kind','expires_at'];
        var message = keys.map(function (key) { return String(a[key]); }).join('\n');
        var Mac = Java.loadClass('javax.crypto.Mac'), Key = Java.loadClass('javax.crypto.spec.SecretKeySpec'), S = Java.loadClass('java.lang.String');
        var mac = Mac.getInstance('HmacSHA256'); mac.init(new Key(new S(h.secret).getBytes('UTF-8'), 'HmacSHA256'));
        var bytes = mac.doFinal(new S(message).getBytes('UTF-8')), hex = '';
        for (var i = 0; i < bytes.length; i++) hex += ('0' + (Number(bytes[i]) & 255).toString(16)).slice(-2);
        if (hex !== a.signature) throw new Error('STORY_DEVICE_SIGNATURE_INVALID');
        var permission = request.action === 'world_copy_resolve' ? 'manage' : String(request.action || '').indexOf('restore') >= 0 ? 'restore' : 'play';
        if (a.permission !== permission) throw new Error('STORY_DEVICE_PERMISSION_DENIED');
        var grant = p.devices[a.device_id];
        if (p.deny.indexOf(a.device_id) >= 0 || (p.allow.length && p.allow.indexOf(a.device_id) < 0) || (grant && grant.revoked)) throw new Error('STORY_DEVICE_REVOKED');
        if (a.access_kind !== 'local') {
            if (a.access_kind !== 'delegated' || !grant || grant.creator_id !== a.creator_id || !Array.isArray(grant.permissions) || grant.permissions.indexOf(a.permission) < 0) throw new Error('STORY_DEVICE_BINDING_REQUIRED');
            if (p.revoke_when_op_removed !== false) {
                var Profile = Java.loadClass('com.mojang.authlib.GameProfile'), UUID = Java.loadClass('java.util.UUID');
                if (!issuerIsOp(grant.operator_uuid)) throw new Error('STORY_DEVICE_GRANTER_NOT_OP');
            }
        }
        var authority = { creator_id: a.creator_id, device_id: a.device_id, access_kind: a.access_kind, operator_uuid: grant ? grant.operator_uuid : '', context_id: h.context_id, diagnostic_authorized: true, diagnostic_session_id: 'device:' + a.device_id };
        observed[a.device_id] = authority;
        return authority;
    }
    function authorize(authority, permission) {
        var established = authority && observed[authority.device_id], p = policy();
        if (!established || established.creator_id !== authority.creator_id || established.context_id !== rt().contextId || established.access_kind !== authority.access_kind) throw new Error('STORY_DEVICE_AUTHORITY_INVALID');
        var id = authority.device_id, grant = p.devices[id];
        if (p.deny.indexOf(id) >= 0 || (p.allow.length && p.allow.indexOf(id) < 0) || (grant && grant.revoked)) throw new Error('STORY_DEVICE_REVOKED');
        if (established.access_kind === 'delegated') {
            if (!grant || grant.creator_id !== established.creator_id || !Array.isArray(grant.permissions) || grant.permissions.indexOf(permission || 'play') < 0) throw new Error('STORY_DEVICE_PERMISSION_DENIED');
            if (p.revoke_when_op_removed !== false) {
                var Profile = Java.loadClass('com.mojang.authlib.GameProfile'), UUID = Java.loadClass('java.util.UUID');
                if (!issuerIsOp(grant.operator_uuid)) throw new Error('STORY_DEVICE_GRANTER_NOT_OP');
            }
        }
        return true;
    }
    globalThis.cchatStoryAccess = { verify: verify, authorize: authorize, host: host };
    ServerEvents.tick(function () {
        if (!rt() || !rt().contextId || !rt().server() || (++tick % 60)) return;
        // An unavailable authority must deny Story requests without preventing
        // other tick listeners from publishing connection/runtime snapshots.
        try { host(); } catch (unavailable) { reportHostUnavailable(); return; }
        var p;
        try { p = policy(); } catch (invalid) { p = { devices: {}, allow: [], deny: Object.keys(observed) }; }
        try { refreshIssuers(p); hostUnavailable = false; } catch (unavailable) { reportHostUnavailable(); return; }
        Object.keys(observed).forEach(function (id) {
            var grant = p.devices[id], delegated = observed[id].access_kind === 'delegated';
            var denied = p.deny.indexOf(id) >= 0 || (p.allow.length && p.allow.indexOf(id) < 0) || (grant && grant.revoked)
                || (delegated && (!grant || !Array.isArray(grant.permissions) || grant.permissions.indexOf('play') < 0));
            if (!denied && delegated && p.revoke_when_op_removed !== false) {
                try {
                    var Profile = Java.loadClass('com.mojang.authlib.GameProfile'), UUID = Java.loadClass('java.util.UUID');
                    denied = !issuerIsOp(grant.operator_uuid);
                } catch (error) { denied = true; }
            }
            if (denied) {
                if (typeof globalThis.cchatStoryAccess.onRevoked === 'function') globalThis.cchatStoryAccess.onRevoked(observed[id]);
            }
        });
    });
    ServerEvents.commandRegistry(function (event) {
        var C = event.commands, A = event.arguments, Component = Java.loadClass('net.minecraft.network.chat.Component');
        function command(fn) { return function (ctx) { try { var result = fn(ctx); ctx.source.sendSuccess(function () { return Component.literal(result); }, false); return 1; } catch (error) { ctx.source.sendFailure(Component.literal(String(error.message || error))); return 0; } }; }
        var registerSub = function(name, builder) {
            if (typeof globalThis.registerCchatScriptSubcommand === 'function') {
                globalThis.registerCchatScriptSubcommand(name, builder);
            } else {
                globalThis.cchatScriptSubcommandBuilders = globalThis.cchatScriptSubcommandBuilders || [];
                globalThis.cchatScriptSubcommandBuilders.push({ name: name, builder: builder });
            }
        };
        registerSub('story_device', function (rootNode, C, A, ev) {
            rootNode.then(C.literal('story_device').requires(function (s) { return s.hasPermission(4); })
                .then(C.literal('bind').then(C.argument('code', A.STRING.create(event)).executes(command(function (ctx) {
                    if (!ctx.source.player) throw new Error('ADMIN_PLAYER_REQUIRED');
                    var code = String(A.STRING.getResult(ctx, 'code')); if (!/^[a-f0-9]{12}$/.test(code)) throw new Error('INVALID_BIND_CODE');
                    var pending = read('pending/' + code + '.json');
                    if (!pending || pending.expires_at <= Date.now() || pending.consumed) throw new Error('BIND_CODE_EXPIRED');
                    var p = policy(); if (p.deny.indexOf(pending.id) >= 0) throw new Error('STORY_DEVICE_REVOKED');
                    p.devices[pending.id] = { creator_id: pending.creator_id, operator_uuid: rt().entityId(ctx.source.player), permissions: ['play','publish','restore','manage'], created_at: Date.now(), revoked: false };
                    write('policy.json', p); pending.consumed = true; write('pending/' + code + '.json', pending);
                    return '设备已持久授权：' + pending.creator_id + ' / ' + pending.id;
                }))))
                .then(C.literal('revoke').then(C.argument('device', A.STRING.create(event)).executes(command(function (ctx) {
                    var id = String(A.STRING.getResult(ctx, 'device')), p = policy(); if (!/^[a-f0-9]{32}$/.test(id)) throw new Error('INVALID_DEVICE_ID');
                    if (p.deny.indexOf(id) < 0) p.deny.push(id); write('policy.json', p); return '已撤销设备：' + id;
                })))));
        });
    });
})(typeof global !== 'undefined' ? global : globalThis);
