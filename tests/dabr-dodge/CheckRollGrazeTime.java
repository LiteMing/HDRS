import dev.latvian.mods.rhino.Context;
import dev.latvian.mods.rhino.NativeJavaClass;
import io.github.suel_ki.timeclock.core.data.TimeData;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.UUID;

/** Drive the installed Rhino scripts and TimeClock's virtual axis without loading a world. */
public class CheckRollGrazeTime {
    public static final TimeData CLOCK = new TimeData(null);
    public static final TimeData OTHER_CLOCK = new TimeData(null);
    public static final UUID PLAYER = UUID.fromString("d6596f3a-adfd-433e-932c-c2af2591e74f");
    public static final UUID OTHER_PLAYER = UUID.fromString("7295bfd5-472d-4769-a85b-4cc4e57ae875");

    private static void checkTimeClockAxis() {
        var data = new TimeData(null);
        data.setVirtualTickrate(10);
        data.clientTick();
        if (data.shouldTriggerVirtualTick() || data.getVirtualPartialTick(.5f) != .75f) {
            throw new AssertionError("At 10 virtual TPS the first base tick only advances the render axis");
        }
        data.clientTick();
        if (!data.shouldTriggerVirtualTick() || data.getVirtualPartialTick(.5f) != .25f) {
            throw new AssertionError("The second base tick advances simulation and starts the next segment");
        }
        data.setVirtualTickrate(14);
        data.clientTick();
        if (data.shouldTriggerVirtualTick() || data.getVirtualPartialTick(.75f) >= data.getVirtualPartialTick(0f)) {
            throw new AssertionError("The raw fractional clock can wrap between simulation steps at 14 virtual TPS");
        }
    }

    public static void main(String[] args) throws Exception {
        checkTimeClockAxis();
        var cx = Context.enter();
        var scope = cx.initStandardObjects();
        cx.addToScope(scope, "API", new NativeJavaClass(cx, scope, CheckRollGrazeTime.class));
        cx.addToScope(scope, "global", new java.util.HashMap<String, Object>());
        cx.evaluateString(scope, """
            var at = 100, serverTick, loaded, logout, unload, flying = true, alive = true, callback, protectedCallback;
            var titles = [], sounds = [], warnings = [], preview, logs = [], protections = [], clears = [], syncs = [], saved = {};
            var config = {entity_ownership_bypass: false};
            var level = {dimension: 'overworld', isClientSide: function () { return false; }};
            var other = {dimension: 'other', isClientSide: function () { return false; }};
            var server = {getTickCount: function () { return at; }, getAllLevels: function () { return [level, other]; }, persistentData: {
              putFloat: function (key, value) { saved[key] = value; }, getFloat: function (key) { return saved[key] || 0; },
              remove: function (key) { delete saved[key]; }
            }};
            function dataFor(clock, expectedLevel) {
              return {
                getTickrate: function () { return clock.getTickrate(); },
                isTimePaused: function () { return clock.isTimePaused(); },
                getTimeScale: function () { return clock.getTimeScale(); },
                setVirtualTickrate: function (rate) { clock.setVirtualTickrate(rate); },
                getWhitelist: function () { return clock.getWhitelist(); }, getFreezeList: function () { return clock.getFreezeList(); },
                getTimeBoxManager: function () { return clock.getTimeBoxManager(); },
                sync: function (target) { check(target === expectedLevel, 'sync only targets the current dimension'); syncs.push(clock.getTimeScale()); }
              };
            }
            var data = dataFor(API.CLOCK, level), otherData = dataFor(API.OTHER_CLOCK, other);
            var console = {warn: function (error) { warnings.push(error); }, log: function () {},
              info: function (line) { logs.push(line); }};
            var Text = {of: function (value) { return value; }};
            var Java = {loadClass: function (name) {
              switch (name.split('.').pop()) {
                case 'TimeData': return {get: function (world) { return {orElse: function () { return world === level ? data : otherData; }}; }};
                case 'TCConfig': return {server: function () { return {entity: config}; }};
                case 'YHStg': return {grantDanmakuProtection: function (p, src, ticks) {
                  check(p === player && src === 'kubejs:roll_graze_slow', 'use an independent source for the protected attack window');
                  protections.push(ticks);
                }, clearDanmakuProtection: function (p, src) {
                  check(p === player && src === 'kubejs:roll_graze_slow', 'clear only the slowdown protection'); clears.push(at);
                }};
                default: return name;
              }
            }};
            function command(name) {
              return {requires: function () { return this; }, then: function () { return this; },
                executes: function (fn) { if (name === 'test') preview = fn; return this; }};
            }
            var ServerEvents = {tick: function (fn) { serverTick = fn; }, loaded: function (fn) { loaded = fn; },
              unloaded: function (fn) { unload = fn; }, commandRegistry: function (fn) {
                fn({getCommands: function () { return {literal: command}; }, register: function () {}});
              }};
            var PlayerEvents = {loggedOut: function (fn) { logout = fn; }};
            var ForgeEvents = {onEvent: function (type, fn) {
              if (type.endsWith('DanmakuGrazeEvent')) callback = fn;
              if (type.endsWith('DanmakuProtectedGrazeEvent')) protectedCallback = fn;
            }};
            var points = 0, player = {server: server, level: level, getUuid: function () { return API.PLAYER; },
              getId: function () { return 12; }, isAlive: function () { return alive; }, isRemoved: function () { return false; },
              isFallFlying: function () { return flying; }, runCommandSilent: function (line) { sounds.push(line); },
              displayClientMessage: function (line, overlay) { check(overlay, 'show actionbar feedback'); titles.push(line); },
              giveExperiencePoints: function (value) { points += value; }};
            function check(pass, message) { if (!pass) throw Error(message); }
            var virtual = {getId: function () { return 41; }};
            function graze(protectedGraze) {
              (protectedGraze ? protectedCallback : callback)({getEntity: function () { return player; },
                getDanmaku: function () { return virtual; }});
            }
            function roll(ticks) { global.yhRollGrazeTime.roll(player, ticks); }
            function tick(time) { at = time; serverTick({server: server}); }
            function scale() { return Number(data.getTimeScale()); }
            function near(a, b) { return Math.abs(a - b) < 0.00001; }
            var key = 'kubejs:roll_graze_slow/overworld';
            """, "TimeClock fixture", 1, null);
        for (String file : args) cx.evaluateString(scope, Files.readString(Path.of(file)), file, 1, null);
        cx.evaluateString(scope, """
            saved[key] = 4; data.setVirtualTickrate(4);
            data.getWhitelist().put(API.PLAYER, 'kubejs:roll_graze_slow');
            data.getFreezeList().put(API.OTHER_PLAYER, 'kubejs:roll_graze');
            loaded({server: server});
            check(config.entity_ownership_bypass && scale() === 1 && !saved[key]
              && !data.getWhitelist().containsKey(API.PLAYER) && !data.getFreezeList().containsKey(API.OTHER_PLAYER),
              'recover an interrupted slowdown and clear legacy state');
            graze(false); tick(101);
            check(points === 1 && scale() === 1 && sounds.length === 0, 'ordinary graze only rewards XP');
            roll(0); graze(true); tick(102);
            check(scale() === 1 && protections.length === 0, 'depleted roll does not unlock slowdown immunity');
            tick(110); roll(8); tick(111);
            check(scale() === 1 && points === 1, 'the roll alone leaves time unchanged');
            graze(true); check(scale() === 1, 'apply the new clock at the server tick boundary'); tick(111);
            check(near(scale(), .2) && otherData.getTimeScale() === 1 && points === 1
              && data.getWhitelist().containsKey(API.PLAYER) && !data.getWhitelist().containsKey(API.OTHER_PLAYER)
              && protections[0] === 151 && sounds.length === 1 && titles.length === 1,
              'protected graze slows the whole current dimension and protects the active player');
            var advances = 0;
            for (var i = 0; i < 20; i++) { API.CLOCK.clientTick(); if (API.CLOCK.shouldTriggerVirtualTick()) advances++; }
            check(advances === 4, 'installed TimeClock actually advances four virtual ticks per second');
            flying = false; tick(231);
            check(near(scale(), .2) && clears.length === 0, 'hold a full six seconds even after landing');
            var previous = scale(), rampSteps = 0;
            for (var t = 232; t < 261; t++) {
              tick(t); var current = scale();
              check(current >= previous && current < 1 && clears.length === 0, 'ease out monotonically with protection');
              if (current > previous) rampSteps++;
              previous = current;
            }
            check(rampSteps === 14 && near(previous, 0.9898074), 'synchronize the eased recovery in multiple steps');
            tick(261);
            check(scale() === 1 && clears[0] === 261 && !saved[key] && !data.getWhitelist().containsKey(API.PLAYER),
              'restore the rate, exemption and immunity at the deadline');
            var context = {source: {playerOrException: player, sendFailure: function () {}}};
            data.setVirtualTickrate(10);
            check(preview(context) === 0 && near(scale(), .5), 'preview preserves an external slowdown');
            data.setVirtualTickrate(20); data.getWhitelist().put(API.PLAYER, 'external');
            check(preview(context) === 1 && near(scale(), .2), 'preview exercises the actual slowdown');
            data.setVirtualTickrate(12); tick(262);
            check(near(scale(), .6) && clears[1] === 262 && String(data.getWhitelist().get(API.PLAYER)) === 'external',
              'external rate changes and preexisting whitelist are preserved');
            data.setVirtualTickrate(20); data.getWhitelist().remove(API.PLAYER);
            check(preview(context) === 1, 'can start again after external ability ends');
            logout({player: player});
            check(scale() === 1 && !saved[key] && !data.getWhitelist().containsKey(API.PLAYER), 'logout cleans the dimension');
            check(preview(context) === 1, 'start for dimension change'); player.level = other; tick(263);
            check(scale() === 1 && otherData.getTimeScale() === 1 && !saved[key], 'moving dimensions ends the old effect');
            check(warnings.length === 0, 'no scripted runtime failures');
            unload();
            """, "TimeClock cases", 1, null);
        System.out.println("Roll graze world slowdown, native TimeClock axis and Rhino checks passed");
    }
}
