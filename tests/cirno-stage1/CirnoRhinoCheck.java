import dev.latvian.mods.rhino.Context;
import dev.latvian.mods.rhino.Scriptable;
import dev.latvian.mods.rhino.util.RemapForJS;
import java.nio.file.*;
import java.util.*;
import java.util.regex.*;

/** Real installed Rhino with Java API doubles; not a Forge world test. */
public class CirnoRhinoCheck {
    public static class Data {
        public final Map<String, Object> values = new HashMap<>();
        public boolean getBoolean(String k) { return Boolean.TRUE.equals(values.get(k)); }
        public void putBoolean(String k, boolean v) { values.put(k, v); }
        public long getLong(String k) { return ((Number) values.getOrDefault(k, 0L)).longValue(); }
        public void putLong(String k, long v) { values.put(k, v); }
        public String getString(String k) { return (String) values.getOrDefault(k, ""); }
        public void putString(String k, String v) { values.put(k, v); }
        public boolean contains(String k) { return values.containsKey(k); }
        public void remove(String k) { values.remove(k); }
    }
    public static class Vec {
        // Production Vec3 fields are remapped to the same JS names as its methods.
        @RemapForJS("x") public final double fieldX;
        @RemapForJS("y") public final double fieldY;
        @RemapForJS("z") public final double fieldZ;
        public Vec(double x, double y, double z) { fieldX=x; fieldY=y; fieldZ=z; }
        public double x() { return fieldX; }
        public double y() { return fieldY; }
        public double z() { return fieldZ; }
    }
    public static class Player {
        public double x, y, z;
        public boolean alive=true, spectator=false, creative=false, inventoryFull=false;
        public final List<String> given = new ArrayList<>();
        public final List<String> dropped = new ArrayList<>();
        public final List<String> messages = new ArrayList<>();
        private final UUID uuid=UUID.randomUUID();
        public Player(double x, double y, double z) { this.x=x; this.y=y; this.z=z; }
        public double getX() { return x; }
        public double getY() { return y; }
        public double getZ() { return z; }
        @RemapForJS("getUuid") public UUID getUUID() { return uuid; }
        public boolean isAlive() { return alive; }
        public boolean isSpectator() { return spectator; }
        public boolean isCreative() { return creative; }
    }
    public static class Area {
        public final Data data = new Data();
        public final Set<String> tags = new HashSet<>();
        private final UUID uuid = UUID.randomUUID();
        private final Vec origin;
        public Area(String id, double x, double y, double z) {
            origin = new Vec(x,y,z);
            tags.add("yh_cirno_stage1"); tags.add("yh_cirno_trigger_"+id);
        }
        public Data getAttachedData() { return data; }
        public Data getOrCreateAttachedData() { return data; }
        public Set<String> getTags() { return tags; }
        public UUID getUuid() { return uuid; }
        public Vec getOrigin() { return origin; }
    }
    public static class Manager {
        public final List<Area> items = new ArrayList<>();
        public int dirty;
        public List<Area> areas() { return items; }
        public void setDirty() { dirty++; }
    }
    public static class Level {
        public final String dimension;
        public final List<Player> players = new ArrayList<>();
        public final Manager manager = new Manager();
        public final List<Entity> entities = new ArrayList<>();
        public long time;
        public Level(String d) { dimension=d; }
        // Installed KubeJS LevelMixin renames Minecraft's game clock for scripts.
        @RemapForJS("getTime") public long getGameTime() { return time; }
        public List<Entity> getEntities() { return entities; }
    }
    public static class Entity {
        public final String type, dimension;
        public Level level;
        public double x,y,z;
        public final Set<String> tags;
        public boolean alive=true, beaten=false, persistent=false;
        public int targetChanges, angerStarts, angerTime;
        private Player target;
        private UUID angerTarget;
        public Entity(String type, String d, double x, double y, double z, Set<String> tags) {
            this.type=type;dimension=d;this.x=x;this.y=y;this.z=z;this.tags=tags;
        }
        public double getX() { return x; }
        public double getY() { return y; }
        public double getZ() { return z; }
        public Set<String> getTags() { return tags; }
        public boolean isAlive() { return alive; }
        public boolean isPersistenceRequired() { return persistent; }
        public void setPersistenceRequired() { persistent=true; }
        public boolean isBeaten() { return beaten; }
        public Player getTarget() { return target; }
        public void setTarget(Player player) { target=player; targetChanges++; }
        public UUID getPersistentAngerTarget() { return angerTarget; }
        public void setPersistentAngerTarget(UUID id) { angerTarget=id; }
        public int getRemainingPersistentAngerTime() { return angerTime; }
        public void setRemainingPersistentAngerTime(int ticks) { angerTime=ticks; }
        public void startPersistentAngerTimer() { angerTime=600; angerStarts++; }
    }
    public static class Server {
        public final List<Level> levels = new ArrayList<>();
        public final List<Entity> entities = new ArrayList<>();
        public final List<String> commands = new ArrayList<>();
        public int failSlot=-1, failedAttempts, damage, speech, summonAttempts, giveAttempts;
        public String failGivePlayer="";
        public List<Level> getAllLevels() { return levels; }
        public int runCommandSilent(String cmd) {
            commands.add(cmd);
            Matcher summon = Pattern.compile("execute in (\\S+) positioned (\\S+) (\\S+) (\\S+) summon (\\S+) run tag @s add (\\S+)").matcher(cmd);
            if(summon.matches()) {
                summonAttempts++;
                Set<String> tags = new HashSet<>(Set.of(summon.group(6), "mod_initialization_tag"));
                if(failSlot>=0 && tags.stream().anyMatch(v->v.endsWith("_spawn_"+failSlot))) { failedAttempts++; return 0; }
                Entity entity=new Entity(summon.group(5),summon.group(1),Double.parseDouble(summon.group(2)),Double.parseDouble(summon.group(3)),Double.parseDouble(summon.group(4)),tags);
                entities.add(entity);
                entity.level=levels.stream().filter(l->l.dimension.equals(entity.dimension)).findFirst().orElseThrow();
                entity.level.entities.add(entity);
                return 1;
            }
            Matcher tagging = Pattern.compile("execute in (\\S+) run tag @e\\[tag=([^\\]]+)] add (\\S+)").matcher(cmd);
            if(tagging.matches()) {
                int changed=0;
                for(Entity e:entities) if(e.dimension.equals(tagging.group(1)) && e.tags.contains(tagging.group(2))) {
                    if(e.tags.add(tagging.group(3))) changed++;
                }
                return changed;
            }
            // EntityArgument.players rejects bare UUIDs; old fixture incorrectly accepted them.
            if(cmd.matches("give [0-9a-fA-F-]{36} .*")) return 0;
            Matcher give=Pattern.compile("execute in (\\S+) as (\\S+) run give @s (\\S+) 1").matcher(cmd);
            if(give.matches()) {
                giveAttempts++;
                for(Level level:levels) for(Player player:level.players) {
                    if(!level.dimension.equals(give.group(1)) || !player.getUUID().toString().equals(give.group(2))) continue;
                    if(failGivePlayer.equals(give.group(2))) return 0;
                    if(player.inventoryFull) player.dropped.add(give.group(3));
                    else player.given.add(give.group(3));
                    return 1;
                }
                return 0;
            }
            Matcher tellraw=Pattern.compile("execute in (\\S+) as (\\S+) run tellraw @s (.+)").matcher(cmd);
            if(tellraw.matches()) {
                String message=com.google.gson.JsonParser.parseString(tellraw.group(3)).getAsJsonObject().get("text").getAsString();
                for(Level level:levels) for(Player player:level.players) {
                    if(!level.dimension.equals(tellraw.group(1)) || !player.getUUID().toString().equals(tellraw.group(2))) continue;
                    player.messages.add(message);
                    return 1;
                }
                return 0;
            }
            if(cmd.contains(" run damage ")) { damage++; return 0; }
            if(cmd.contains(" run say ")) { speech++; return 1; }
            if(cmd.contains(" if entity @e[")) {
                Set<String> required = new HashSet<>();
                Matcher tag = Pattern.compile("tag=([^,\\]]+)").matcher(cmd);
                while(tag.find()) required.add(tag.group(1));
                return (int)entities.stream().filter(e->e.tags.containsAll(required)).count();
            }
            if(cmd.contains(" if entity @p[distance=..30]")) {
                String[] p=cmd.split(" ");
                Vec center=new Vec(Double.parseDouble(p[4]),Double.parseDouble(p[5]),Double.parseDouble(p[6]));
                for(Level l:levels) if(l.dimension.equals(p[2])) for(Player pl:l.players) {
                    double dx=pl.x-center.x(),dy=pl.y-center.y(),dz=pl.z-center.z();
                    if(dx*dx+dy*dy+dz*dz<=900) return 1;
                }
                return 0;
            }
            throw new AssertionError("Unexpected command: "+cmd);
        }
    }
    public static class Host {
        public Server server() { return new Server(); }
        public Level level(String dimension) { return new Level(dimension); }
        public Area area(String id,double x,double y,double z) { return new Area(id,x,y,z); }
        public Player player(double x,double y,double z) { return new Player(x,y,z); }
        public void tickAi(Level level) {
            for(Entity entity:level.entities) {
                if(entity.angerTime>0) entity.angerTime--;
                if(entity.target!=null && !entity.target.alive) entity.target=null;
            }
        }
        public Manager manager(Level level) { return level.manager; }
        public void print(String s) { System.out.println(s); }
    }
    public static void main(String[] args) throws Exception {
        Context cx=Context.enter();
        Scriptable scope=cx.initStandardObjects();
        // Negative control: a field-only or unmapped double concealed the live failure.
        cx.addToScope(scope,"VecBindingProbe",new Vec(12.5,-3.25,7.75));
        boolean collisionReproduced=false;
        try {
            cx.evaluateString(scope,"Number(VecBindingProbe.x)","vec3-binding-negative-control",1,null);
        } catch (NullPointerException expected) {
            collisionReproduced=Arrays.stream(expected.getStackTrace()).anyMatch(frame ->
                frame.getClassName().equals("dev.latvian.mods.rhino.FieldAndMethods")
                    && frame.getMethodName().equals("getDefaultValue"));
            if (!collisionReproduced) throw expected;
        }
        if (!collisionReproduced) throw new AssertionError("Expected installed Rhino remapped field/method collision; recheck binding fixture.");
        Object coordinates=cx.evaluateString(scope,
            "[Number(VecBindingProbe.x()),Number(VecBindingProbe.y()),Number(VecBindingProbe.z())].join(',')",
            "vec3-binding-methods",1,null);
        if (!"12.5,-3.25,7.75".equals(String.valueOf(coordinates)))
            throw new AssertionError("Explicit Vec3 method coordinates: "+coordinates);
        System.out.println("PASS remapped Vec3 negative control reproduces FieldAndMethods NPE; explicit methods work.");
        Level clockProbe=new Level("dynamicstage:stg_stage");
        clockProbe.time=123456L;
        cx.addToScope(scope,"ClockBindingProbe",clockProbe);
        Object clock=cx.evaluateString(scope,
            "typeof ClockBindingProbe.getGameTime + ':' + Number(ClockBindingProbe.getTime())",
            "kubejs-level-clock-binding",1,null);
        if (!"undefined:123456".equals(String.valueOf(clock)))
            throw new AssertionError("Expected installed KubeJS getTime clock binding: "+clock);
        System.out.println("PASS KubeJS clock mapping hides getGameTime and exposes getTime.");
        Player uuidProbe=new Player(0,0,0);
        cx.addToScope(scope,"UuidBindingProbe",uuidProbe);
        Object uuid=cx.evaluateString(scope,
            "typeof UuidBindingProbe.getUUID + ':' + String(UuidBindingProbe.getUuid())",
            "kubejs-entity-uuid-binding",1,null);
        if (!("undefined:"+uuidProbe.getUUID()).equals(String.valueOf(uuid)))
            throw new AssertionError("Expected installed KubeJS getUuid binding: "+uuid);
        System.out.println("PASS KubeJS UUID mapping hides getUUID and exposes getUuid.");
        cx.addToScope(scope,"Host",new Host());
        cx.addToScope(scope,"STAGE_SOURCE",Files.readString(Path.of(args[0])));
        cx.evaluateString(scope,Files.readString(Path.of(args[1])),args[1],1,null);
        System.out.println("PASS installed Rhino + Java API doubles. Forge world acceptance still required.");
    }
}
