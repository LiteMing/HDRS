import dev.latvian.mods.rhino.Context;
import dev.latvian.mods.rhino.NativeJavaClass;
import dev.latvian.mods.rhino.Scriptable;
import dev.latvian.mods.rhino.util.RemapForJS;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;

/** Installed Rhino plus Java API doubles, not a running Forge world. */
public class ShrineBarrierRhinoCheck {
    public static class Level {
        public final String dimension = "minecraft:overworld";
        @RemapForJS("getTime") public long getGameTime() { return 40; }
    }
    public static class SpawnEggItem {
        public String getType(String tag) { return tag; }
    }
    public static class Stack {
        public SpawnEggItem getItem() { return new SpawnEggItem(); }
        @RemapForJS("getNbt") public String getTag() { return "youkaishomecoming:small_fairy"; }
    }
    public static class Player {
        public final Level level;
        public final List<String> messages = new ArrayList<>();
        public Player(Level level) { this.level = level; }
        public boolean isPlayer() { return true; }
        public void tell(String message) { messages.add(message); }
    }
    public static class Source {
        private final Player player;
        public Source(Player player) { this.player = player; }
        public Player getEntity() { return player; }
        public Level getLevel() { return player.level; }
    }
    public static class Host {
        public final Level level = new Level();
        public final Player player = new Player(level);
        public Stack stack() { return new Stack(); }
        public Source source() { return new Source(player); }
    }
    public static void main(String[] args) throws Exception {
        Context cx = Context.enter();
        Scriptable scope = cx.initStandardObjects();
        cx.addToScope(scope, "Host", new Host());
        cx.addToScope(scope, "EggClass", new NativeJavaClass(cx, scope, SpawnEggItem.class));
        cx.addToScope(scope, "BARRIER_SOURCE", Files.readString(Path.of(args[0])));
        cx.evaluateString(scope, """
            var handlers = {}, warnings = [], global = {};
            function check(value, label) { if (!value) throw new Error(label); }
            var console = { info: function () {}, warn: function (s) { warnings.push(s); }, error: function (s) { warnings.push(s); } };
            var EntityEvents = { spawned: function (fn) { handlers.spawned = fn; } };
            var ServerEvents = {
                tick: function (fn) { handlers.tick = fn; },
                command: function (fn) { handlers.command = fn; }
            };
            var BlockEvents = { rightClicked: function (fn) { handlers.egg = fn; } };
            var ItemEvents = { rightClicked: function () {}, entityInteracted: function () {} };
            var Java = { loadClass: function (name) {
                if (name === 'net.minecraft.world.item.SpawnEggItem') return EggClass;
                if (name === 'net.minecraft.core.registries.BuiltInRegistries') return { ENTITY_TYPE: { getKey: function (value) { return value; } } };
                return { isInstance: function () { return false; } };
            } };
            check(typeof Host.level.getGameTime === 'undefined', 'Clock fixture must hide the vanilla name');
            check(Number(Host.level.getTime()) === 40, 'Mapped clock must work');
            check(typeof Host.stack().getTag === 'undefined', 'NBT fixture must hide the vanilla name');
            check(String(Host.stack().getNbt()) === 'youkaishomecoming:small_fairy', 'Mapped NBT must work');
            eval(BARRIER_SOURCE);
            global.shrineBarrier.register('minecraft:overworld', 100, 64, 100, null, 'rhino');
            function spawn(id, reason) {
                var canceled = false, exit = {};
                var entity = {
                    type: id, monster: true, x: 110, y: 64, z: 100, level: Host.level,
                    isAlive: function () { return true; }, isPlayer: function () { return false; },
                    getSpawnType: function () { return reason; }
                };
                try {
                    handlers.spawned({ entity: entity, level: Host.level, cancel: function () { canceled = true; throw exit; } });
                } catch (error) { check(error === exit, 'Cancellation must escape unchanged'); }
                check(warnings.length === 0, 'No caught host errors: ' + warnings.join('; '));
                return canceled;
            }
            handlers.egg({ player: Host.player, level: Host.level, item: Host.stack() });
            check(spawn('youkaishomecoming:small_fairy', 'SPAWN_EGG'), 'Fairy egg must be blocked');
            check(Host.player.messages.size() === 1, 'Egg player must receive one warning');
            handlers.command({ input: 'summon minecraft:zombie ~ ~ ~', parseResults: {
                getContext: function () { return { getSource: function () { return Host.source(); } }; }
            } });
            check(spawn('minecraft:zombie', 'NATURAL'), 'Natural hostile spawn stays blocked');
            check(Host.player.messages.size() === 1, 'Natural spawn must not warn');
            check(spawn('minecraft:zombie', 'COMMAND'), 'Command hostile spawn stays blocked');
            check(Host.player.messages.size() === 2, 'Command player must receive a warning');
            check(!spawn('youkaishomecoming:rumia', 'COMMAND'), 'Other YH entities stay allowed');
            check(Host.player.messages.size() === 2, 'Allowed YH spawn must not warn');
            """, "shrine-barrier-java-host-regression", 1, null);
        System.out.println("PASS installed Rhino: mapped clock/NBT, native Java egg instanceof, summon/egg warnings, silent natural spawning and YH exemption.");
        System.out.println("Scope: Java API doubles; not a live Forge world acceptance test.");
    }
}
