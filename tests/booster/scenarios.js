// Shared Node / installed-Rhino regression fixtures; no Minecraft world is started.
var Java, NetworkEvents, ServerEvents, ClientEvents, PlayerEvents, global, console;
var cases = 0;
function assert(value, message) { if (!value) throw new Error(message); }
function test(name, fn) {
    try { fn(); cases++; } catch (error) { throw new Error(name + ': ' + error); }
}
function vector(x, y, z) {
    return { x: x, y: y, z: z,
        scale: function(n) { return vector(x * n, y * n, z * n); },
        add: function(v) { return vector(x + v.x, y + v.y, z + v.z); }
    };
}
function nativeVector(x, y, z) {
    if (typeof REAL_VEC !== 'undefined') return new REAL_VEC(x, y, z);
    return { x: function() { return x; }, y: function() { return y; }, z: function() { return z; },
        lengthSqr: function() { return x * x + y * y + z * z; },
        dot: function(v) { return x * v.x() + y * v.y() + z * v.z(); },
        scale: function(n) { return nativeVector(x * n, y * n, z * n); },
        add: function(v) { return nativeVector(x + v.x(), y + v.y(), z + v.z()); }
    };
}
function runtime(script, side, logMode) {
    var global = {};
    var state = {
        alive: true, spectator: false, passenger: false, ground: false,
        water: false, climbing: false, gliding: false, usableElytra: true,
        levitating: false, veto: false, missingCurios: false, missingSlot: false,
        empty: false, tries: 0, moves: 0, scans: 0, clicks: 0, warnings: [],
        packets: [], events: [], commands: [], callbacks: {}, focus: true,
        abilityUpdates: [], loadedClasses: [], nbt: { Active: 0 }, velocity: vector(0.4, -0.2, 0.6),
        look: vector(0, 0, 1), entityId: 1, spirit: 100, spiritSpent: 0
    };
    var abilities = { flying: false };
    state.mayfly = false;
    Object.defineProperty(abilities, 'mayfly', {
        get: function() { return state.mayfly; },
        set: function() { throw new Error('Booster must preserve mayfly'); }
    });
    var stack = {
        id: 'kubejs:booster_standard',
        isEmpty: function() { return state.empty; },
        getNbt: function() { return state.nbt; },
        setNbt: function(nbt) { state.nbt = nbt; state.events.push('active:' + Number(nbt.Active)); }
    };
    var player = {
        abilities: abilities, persistentData: {}, uuid: 'booster-player',
        getId: function() { return state.entityId; },
        isAlive: function() { return state.alive; },
        isSpectator: function() { return state.spectator; },
        isPassenger: function() { return state.passenger; },
        onGround: function() { return state.ground; },
        isInWater: function() { return state.water; },
        onClimbable: function() { return state.climbing; },
        isFallFlying: function() { return state.gliding; },
        startFallFlying: function() { throw new Error('Use the native checked entry point'); },
        tryToStartFallFlying: function() {
            state.tries++; state.events.push('tryGlide');
            if (state.ground || state.water || state.levitating || state.veto
                || !state.usableElytra || state.gliding) return false;
            state.gliding = !state.noGlideFlag;
            return true;
        },
        onUpdateAbilities: function() {
            state.abilityUpdates.push(abilities.flying);
            state.events.push('abilities:' + abilities.flying);
            if (side === 'client') state.packets.push({ kind: 'abilities', flying: abilities.flying });
        },
        runCommandSilent: function(command) { state.commands.push(command); },
        sendData: function(channel, data) {
            state.events.push(side === 'server' ? 'exact' : 'request');
            state.packets.push({ kind: side === 'server' ? 'exact' : 'request', channel: channel, data: data });
        },
        getLookAngle: function() { return nativeVector(state.look.x, state.look.y, state.look.z); },
        getDeltaMovement: function() { return nativeVector(state.velocity.x, state.velocity.y, state.velocity.z); },
        setDeltaMovement: function(v, y, z) {
            assert(arguments.length === 1, 'Use the vector overload exposed in production Rhino');
            state.moves++;
            state.velocity = typeof v === 'number' ? vector(v, y, z) : vector(Number(v.x()), Number(v.y()), Number(v.z()));
        },
        connection: { send: function(packet) { state.events.push(packet.kind); state.packets.push(packet); } }
    };
    var stacks = {
        getStackInSlot: function(index) { assert(index === 0, 'Booster slot index'); return stack; },
        setStackInSlot: function(index, value) { assert(index === 0 && value === stack, 'Preserve equipped stack'); }
    };
    var curios = { getCurios: function() { return { get: function(slot) {
        assert(slot === 'booster', 'Only read booster accessories');
        return state.missingSlot ? null : { getStacks: function() { return stacks; } };
    } }; } };
    var mc = {
        player: player, level: {}, screen: null,
        isPaused: function() { return !!state.paused; },
        isWindowActive: function() { return state.focus; }
    };
    var classes = {
        'top.theillusivec4.curios.api.CuriosApi': { getCuriosHelper: function() {
            return { getCuriosHandler: function(p) {
                assert(p === player, 'Only inspect requesting player'); state.scans++;
                if (state.curiosError) throw new Error('Curios failure');
                return { resolve: function() { return { orElse: function() { return state.missingCurios ? null : curios; } }; } };
            } };
        } },
        'net.minecraft.client.Minecraft': { getInstance: function() { return mc; } },
        'net.minecraft.world.phys.Vec3': function(x, y, z) { return nativeVector(x, y, z); },
        'net.minecraft.network.protocol.game.ServerboundPlayerCommandPacket': function(p, action) {
            assert(p === player && action === 'START_FALL_FLYING', 'Native glide packet'); this.kind = 'glide';
        },
        'net.minecraft.network.protocol.game.ServerboundPlayerCommandPacket$Action': { START_FALL_FLYING: 'START_FALL_FLYING' },
        'net.minecraft.network.protocol.game.ClientboundSetEntityMotionPacket': function(p) {
            assert(p === player, 'Motion packet targets boosted player'); this.kind = 'motion';
            function cap(n) { return Math.trunc(Math.max(-3.9, Math.min(3.9, n)) * 8000) / 8000; }
            this.velocity = vector(cap(state.velocity.x), cap(state.velocity.y), cap(state.velocity.z));
        }
    };
    Java = { loadClass: function(name) {
        // Actual client.log: KubeJS blocks ScriptType before the tick listener registers.
        if (name.indexOf('dev.latvian.mods.kubejs.') === 0) throw new Error('Class is not allowed by class filter! ' + name);
        assert(!!classes[name], 'Unexpected Java class ' + name);
        state.loadedClasses.push(name); return classes[name];
    } };
    NetworkEvents = { dataReceived: function(channel, fn) {
        assert(channel === (side === 'client' ? 'global.booster.velocity' : 'global.boosterKey.press'), 'Expected Booster channel');
        state.callbacks[side === 'client' ? 'velocity' : 'request'] = fn;
    } };
    ServerEvents = { tick: function(fn) { state.callbacks.tick = fn; }, unloaded: function(fn) { state.callbacks.unloaded = fn; } };
    PlayerEvents = { loggedOut: function(fn) { state.callbacks.logout = fn; } };
    ClientEvents = { tick: function(fn) { state.callbacks.clientTick = fn; } };
    if (side === 'server') global.yhSpirit = {
        canSpendAction: function(p, action, scale) {
            assert(p === player && action === 'boost' && scale === 1 / 20, 'Authoritative per-tick boost price');
            return state.creative || state.spirit >= 20 * scale;
        },
        spendAction: function(p, action, scale) {
            if (!this.canSpendAction(p, action, scale)) return false;
            if (!state.creative) { state.spirit -= 20 * scale; state.spiritSpent += 20 * scale; }
            return true;
        },
        isFree: function() { return !!state.creative; },
        get: function() { return state.spirit; }
    };
    if (side === 'client') global = { boosterKey: { consumeClick: function() {
        if (state.clicks === 0) return false;
        state.clicks--; return true;
    } } };
    if (side === 'client') console = logMode === 'missing' ? undefined : logMode === 'noWarn' ? {} : {
        warn: function(message) {
            if (state.logThrows) throw new Error('Console failure');
            state.warnings.push(message);
        }
    };
    eval('(function(){\n' + script + '\n})();');
    state.player = player; state.stack = stack; state.mc = mc;
    state.global = global;
    state.reload = function() { eval('(function(){\n' + script + '\n})();'); };
    state.receive = function(data) { state.callbacks.velocity({ getData: function() { return { getString: function() { return JSON.stringify(data); } }; } }); };
    state.request = function() { state.callbacks.request({ player: player }); };
    state.tick = function() { state.callbacks.tick({ server: { players: [player] } }); };
    state.press = function() { state.clicks++; state.callbacks.clientTick({ player: mc.player }); };
    return state;
}
function server() { return runtime(SERVER_SCRIPT, 'server'); }
function client(logMode) { return runtime(CLIENT_SCRIPT, 'client', logMode); }
function active(s) { return Number(s.nbt && s.nbt.Active) === 1; }
function noActivation(s) {
    s.tick(); assert(!active(s) && s.moves === 0, 'Rejected start must not activate or thrust');
    assert(s.commands.join('|').indexOf('playsound') === -1, 'Rejected start must not play success sound');
}
function flush(c, s) {
    c.packets.forEach(function(packet) {
        if (packet.kind === 'abilities') s.player.abilities.flying = packet.flying;
        else if (packet.kind === 'glide') s.player.tryToStartFallFlying();
        else if (packet.kind === 'request') s.request();
        else throw new Error('Unexpected client packet ' + packet.kind);
    });
    c.packets = [];
}
function flushVelocity(s, c) {
    s.packets.forEach(function(packet) {
        if (packet.kind === 'motion') c.velocity = packet.velocity;
        else if (packet.kind === 'exact') {
            assert(packet.channel === 'global.booster.velocity', 'Expected full precision channel');
            c.receive(JSON.parse(packet.data.json));
        } else throw new Error('Unexpected server packet ' + packet.kind);
    });
    s.packets = [];
}

[
    ['kubejs:booster_standard', 0.5, 0.85],
    ['kubejs:booster_fast', 0.6, 1.7],
    ['kubejs:booster_slow', 0.4, 0.46],
    ['kubejs:windcut', 0.5, 0.85]
].forEach(function(data) {
    test('airborne activation and unchanged velocity: ' + data[0], function() {
        var s = server(); s.stack.id = data[0]; s.request();
        assert(active(s) && s.gliding && s.tries === 1, 'Start native glide before activation');
        assert(s.events.indexOf('tryGlide') < s.events.indexOf('active:1'), 'Entry ordering');
        s.tick();
        assert(s.moves === 2 && Math.abs(s.velocity.z - (0.6 * (1 - data[1]) + data[2])) < 1e-9, 'Original forward propulsion formula after one transition cleanup');
        assert(s.velocity.x === 0 && s.velocity.y === 0, 'Activation clears transverse velocity');
        assert(s.player.hasImpulse && !s.player.hurtMarked && s.packets[0].kind === 'motion', 'Native sync without duplicate self packet');
    });
});
test('creative hover switches and syncs without changing permission', function() {
    var s = server(); s.mayfly = true; s.player.abilities.flying = true; s.request(); s.tick();
    assert(s.mayfly && !s.player.abilities.flying && s.gliding && s.moves === 2, 'Hover becomes glide with one cleanup');
    assert(s.abilityUpdates.join(',') === 'false', 'Sync leaving hover');
});
['ground', 'water', 'climbing', 'passenger', 'spectator', 'levitating', 'veto'].forEach(function(flag) {
    test('server rejects ' + flag, function() { var s = server(); s[flag] = true; s.request(); noActivation(s); });
});
test('server rejects dead player', function() { var s = server(); s.alive = false; s.request(); noActivation(s); });
test('missing or broken flight equipment rejects and restores hover', function() {
    var s = server(); s.usableElytra = false; s.mayfly = true; s.player.abilities.flying = true;
    s.request(); noActivation(s);
    assert(s.player.abilities.flying && s.mayfly && s.abilityUpdates.join(',') === 'false,true', 'Rollback and synchronize hover');
});
test('already gliding enables without restarting', function() {
    var s = server(); s.gliding = true; s.request(); s.tick();
    assert(active(s) && s.moves === 2 && s.tries === 0, 'Reuse existing glide');
});
test('boxed NBT active value toggles off without entering glide', function() {
    var s = server(); s.nbt.Active = typeof REAL_BYTE === 'undefined' ? new Number(1) : REAL_BYTE.valueOf('1');
    s.request(); s.tick(); assert(!active(s) && s.tries === 0 && s.moves === 1 && s.velocity.x === 0 && s.velocity.y === 0, 'Turn off and clean once, never enter glide');
});
['ground', 'water', 'climbing', 'passenger', 'spectator', 'hover', 'landed', 'dead'].forEach(function(flag) {
    test('stop thrust when glide becomes invalid: ' + flag, function() {
        var s = server(); s.request();
        if (flag === 'hover') s.player.abilities.flying = true;
        else if (flag === 'landed') s.gliding = false;
        else if (flag === 'dead') s.alive = false;
        else s[flag] = true;
        s.tick(); assert(!active(s) && s.moves === 2 && s.tries === 1 && s.velocity.x === 0 && s.velocity.y === 0, 'Clean activation and deactivation without extra thrust or forced glide');
    });
});
['missingCurios', 'missingSlot', 'empty', 'unsupported'].forEach(function(flag) {
    test('no equipped booster does not change flight: ' + flag, function() {
        var c = client(), s = server();
        if (flag === 'unsupported') { c.stack.id = 'kubejs:booster_empty'; s.stack.id = c.stack.id; }
        else { c[flag] = true; s[flag] = true; }
        c.player.abilities.flying = true; s.player.abilities.flying = true;
        c.press(); flush(c, s); noActivation(s);
        assert(c.tries === 0 && s.tries === 0 && c.player.abilities.flying && s.player.abilities.flying, 'No flight mutation');
    });
});
test('client sends abilities, glide, then booster request', function() {
    var c = client(), s = server(); c.mayfly = true; s.mayfly = true;
    c.player.abilities.flying = true; s.player.abilities.flying = true;
    c.press(); assert(c.packets.map(function(p) { return p.kind; }).join(',') === 'abilities,glide,request', 'Vanilla packet ordering');
    flush(c, s); s.tick();
    assert(c.gliding && s.gliding && active(s) && s.moves === 2 && c.mayfly && s.mayfly, 'Both sides glide before thrust');
});
test('server independently revalidates client prediction', function() {
    var c = client(), s = server(); s.veto = true; c.press(); flush(c, s); noActivation(s);
    assert(c.gliding && !s.gliding, 'Client prediction cannot override server veto');
});
test('client failed native start restores and syncs hover', function() {
    var c = client(); c.usableElytra = false; c.mayfly = true; c.player.abilities.flying = true; c.press();
    assert(c.player.abilities.flying && c.mayfly && !c.gliding, 'Failed start rollback');
    assert(c.abilityUpdates.join(',') === 'false,true', 'Rollback packet');
    assert(c.packets[c.packets.length - 1].kind === 'request' && c.packets.length === 3, 'Only abilities and authoritative request');
});
test('native true without glide flag cannot start boost', function() {
    var c = client(), s = server(); c.noGlideFlag = true; s.noGlideFlag = true;
    c.press(); assert(c.packets.length === 1 && c.packets[0].kind === 'request', 'Verify actual glide flag');
    flush(c, s); noActivation(s);
});
test('client toggle off never starts glide', function() {
    var c = client(), s = server();
    var one = typeof REAL_BYTE === 'undefined' ? new Number(1) : REAL_BYTE.valueOf('1');
    c.nbt.Active = one; s.nbt.Active = one;
    c.press(); flush(c, s); assert(c.tries === 0 && s.tries === 0 && !active(s), 'Toggle off');
});
test('already gliding client sends only booster request', function() {
    var c = client(); c.gliding = true; c.press();
    assert(c.tries === 0 && c.packets.length === 1 && c.packets[0].kind === 'request', 'No redundant glide packet');
});
['ground', 'water', 'climbing', 'passenger', 'spectator'].forEach(function(flag) {
    test('client skips impossible glide: ' + flag, function() {
        var c = client(); c[flag] = true; c.press();
        assert(c.tries === 0 && c.packets.length === 1, 'Let server give feedback without changing client flight');
    });
});
['menu', 'paused', 'focus', 'noPlayer', 'noLevel', 'dead'].forEach(function(flag) {
    test('ignore unavailable gameplay context: ' + flag, function() {
        var c = client();
        if (flag === 'menu') c.mc.screen = {};
        else if (flag === 'paused') c.paused = true;
        else if (flag === 'focus') c.focus = false;
        else if (flag === 'noPlayer') c.mc.player = null;
        else if (flag === 'noLevel') c.mc.level = null;
        else c.alive = false;
        c.press(); assert(c.packets.length === 0 && c.scans === 0 && c.tries === 0, 'No gameplay effect');
    });
});
test('idle client ticks do not scan Curios', function() {
    var c = client(); for (var i = 0; i < 100; i++) c.callbacks.clientTick({ player: c.player });
    assert(c.scans === 0 && c.packets.length === 0, 'No extra per-tick equipment work');
});
test('prediction failure logs once and retains server request', function() {
    var c = client(); c.curiosError = true; c.press(); c.press();
    assert(c.warnings.length === 1 && c.packets.length === 2, 'Prediction errors do not swallow requests');
});
test('restricted class loading still registers and runs the key listener', function() {
    var c = client();
    assert(typeof c.callbacks.clientTick === 'function' && c.loadedClasses.length === 5, 'Only the five allowed gameplay classes are loaded');
    c.press(); assert(c.gliding && c.packets[c.packets.length - 1].kind === 'request', 'Key still requests activation');
});
['missing', 'noWarn', 'throws', 'replaced'].forEach(function(mode) {
    test('optional logging cannot swallow key input: ' + mode, function() {
        var c = client(mode); c.curiosError = true;
        if (mode === 'throws') c.logThrows = true;
        if (mode === 'replaced') console = { warn: function() { throw new Error('AUI console'); } };
        c.press(); c.press();
        assert(c.packets.length === 2 && c.packets[0].kind === 'request', 'Always reach authoritative request');
    });
});
test('toggle off removes a large banked side delta once and preserves forward', function() {
    var s = server(); s.request(); s.velocity = vector(7.5, -6, 1.2); s.request();
    assert(!active(s) && s.velocity.x === 0 && s.velocity.y === 0 && s.velocity.z === 1.2, 'Clear full transverse plane');
    var writes = s.moves; s.velocity = vector(0.3, -0.4, 1.2);
    for (var i = 0; i < 5; i++) s.tick();
    assert(s.moves === writes && s.velocity.x === 0.3 && s.velocity.y === -0.4, 'No continuous off-state controller');
});
test('activation projects along a non-axis-aligned non-unit look vector', function() {
    var s = server(); s.look = vector(1, 2, 2); s.velocity = vector(9, -6, 3); s.request();
    assert(Math.abs(s.velocity.x - 1 / 3) < 1e-9 && Math.abs(s.velocity.y - 2 / 3) < 1e-9
        && Math.abs(s.velocity.z - 2 / 3) < 1e-9, 'Preserve dot projection, including pitch, rather than zero all motion');
});
['missingCurios', 'missingSlot', 'empty', 'unsupported', 'nbtOff', 'swap'].forEach(function(flag) {
    test('external Booster transition clears residual velocity once: ' + flag, function() {
        var s = server(); s.request(); s.velocity = vector(7.5, 4, 1.2);
        if (flag === 'unsupported') s.stack.id = 'kubejs:booster_empty';
        else if (flag === 'nbtOff') s.nbt.Active = 0;
        else if (flag === 'swap') s.stack.id = 'kubejs:booster_slow';
        else s[flag] = true;
        s.tick(); assert(s.velocity.x === 0 && s.velocity.y === 0, 'Observe actual equipment state');
        var writes = s.moves; s.velocity = vector(1, 0.5, s.velocity.z); s.tick();
        if (flag === 'swap') {
            assert(s.moves === writes + 1 && Math.abs(s.velocity.x - 0.6) < 1e-9, 'Only original thrust damping on steady active state');
        } else assert(s.moves === writes && s.velocity.x === 1, 'Off state does not repeatedly clear unrelated motion');
    });
});
test('external activation clears once and same Booster ticks retain ordinary drift damping', function() {
    var s = server(); s.tick(); s.nbt.Active = 1; s.gliding = true; s.velocity = vector(7.5, -2, 1.2);
    s.tick(); assert(s.velocity.x === 0 && s.velocity.y === 0, 'NBT off to on observed');
    s.velocity = vector(7.5, -2, 1.2); s.tick();
    assert(s.velocity.x === 3.75 && s.velocity.y === -1, 'Steady tick does not clean a legitimate dodge');
});
test('script reload preserves active transition state without wiping a dodge', function() {
    var s = server(); s.request(); s.velocity = vector(7.5, 2, 1.2); s.reload(); s.tick();
    assert(s.velocity.x === 3.75 && s.velocity.y === 1, 'Reload only continues original friction');
    s.callbacks.logout({ player: s.player }); assert(Object.keys(s.global.yhBoosterTransitions).length === 0, 'Logout releases state');
    s.tick(); s.callbacks.unloaded(); assert(Object.keys(s.global.yhBoosterTransitions).length === 0, 'Unload releases state');
});
test('high-speed native packet is followed by an uncapped authoritative snapshot', function() {
    var c = client(), s = server(); s.stack.id = 'kubejs:booster_slow'; s.request(); flushVelocity(s, c);
    s.velocity = vector(7.5, -7.5, 1.2); s.tick();
    assert(s.packets[0].kind === 'motion' && s.packets[0].velocity.x === 3.9, 'Model verified vanilla packet cap');
    assert(s.packets[1].kind === 'exact', 'Repair arrives after native packet');
    flushVelocity(s, c);
    assert(c.velocity.x === 4.5 && c.velocity.y === -4.5, 'Both large components reach client in full');
    s.tick(); flushVelocity(s, c);
    assert(Math.abs(c.velocity.x - 2.7) < 0.000126, 'Below cap, resume ordinary native sync');
    assert(!s.player.hurtMarked, 'No self-directed capped packet queued for entity tracker');
});
test('transition cleanup preserves and synchronizes high forward speed', function() {
    var c = client(), s = server(); s.request(); flushVelocity(s, c);
    s.velocity = vector(7.5, -3, 8); s.request(); flushVelocity(s, c);
    assert(!active(s) && c.velocity.x === 0 && c.velocity.y === 0 && c.velocity.z === 8, 'Forward preserved without vanilla cap during stop');
});
test('large-speed correction rejects non-finite or wrong-entity data', function() {
    var c = client(); var before = c.moves;
    c.receive({ entity_id: 2, x: 7.5, y: 0, z: 1 });
    c.receive({ entity_id: 1, x: 'nan', y: 0, z: 1 });
    assert(c.moves === before, 'Do not write wrong or invalid motion');
    c.mc.player = null; c.receive({ entity_id: 1, x: 7.5, y: 0, z: 1 });
    assert(c.moves === before, 'Late packet after logout ignored');
});
test('velocity synchronization preserves a pre-existing native hurt marker', function() {
    var s = server(); s.player.hurtMarked = true; s.request(); s.tick();
    assert(s.player.hurtMarked === true, 'Do not erase real knockback or damage synchronization');
});
test('Windcut client entry and server propulsion share the existing key', function() {
    var c = client(), s = server(); c.stack.id = 'kubejs:windcut'; s.stack.id = c.stack.id;
    c.press(); flush(c, s); s.tick();
    assert(c.gliding && s.gliding && active(s) && s.spiritSpent === 1, 'One paid Windcut thrust tick');
});
test('insufficient spirit rejects activation before changing hover', function() {
    var s = server(); s.spirit = 0; s.player.abilities.flying = true; s.request();
    assert(!active(s) && s.tries === 0 && s.player.abilities.flying && s.spiritSpent === 0, 'No flight mutation or charge');
});
test('exhaustion stops thrust but preserves native glide and forward velocity', function() {
    var s = server(); s.spirit = 2; s.request(); s.tick(); assert(active(s), 'First paid tick');
    s.tick(); assert(!active(s) && s.gliding && s.spirit === 0 && s.spiritSpent === 2 && s.velocity.z > 0, 'Paid final tick then stop');
    var writes = s.moves; s.tick(); assert(s.moves === writes && s.spiritSpent === 2, 'No unpaid follow-up thrust');
});
test('manual stop remains available with no spirit', function() {
    var s = server(); s.request(); s.spirit = 0; s.request();
    assert(!active(s) && s.spiritSpent === 0, 'Turning off never costs spirit');
});
test('client avoids forced glide when synchronized spirit is insufficient', function() {
    var c = client(); c.global.yhSpiritClient = { canBoost: function() { return false; } };
    c.player.abilities.flying = true; c.press();
    assert(c.tries === 0 && c.player.abilities.flying && c.packets.length === 1, 'Only authoritative request, no flight prediction');
});
test('missing resource service cannot silently authorize free propulsion', function() {
    var s = server(); delete s.global.yhSpirit; s.request(); assert(!active(s) && s.tries === 0, 'Fail closed');
});
var TEST_RESULT = 'Booster regression: ' + cases + ' scenarios passed';
