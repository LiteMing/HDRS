// SPDX-FileCopyrightText: 2026 LiteMing
// SPDX-License-Identifier: AGPL-3.0-or-later
import dev.latvian.mods.rhino.Context;
import dev.latvian.mods.rhino.Scriptable;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.EnumSet;
import java.util.List;

/** Installed KubeJS Rhino fork; Minecraft/KubeJS host objects are test doubles. */
public class CChatRhinoCheck {
    public enum Flag { MOVE }

    public static class Selector {
        private final EnumSet<Flag> disabled = EnumSet.noneOf(Flag.class);
        public void disableControlFlag(Flag flag) { disabled.add(flag); }
        public void enableControlFlag(Flag flag) { disabled.remove(flag); }
        public boolean isMoveDisabled() { return disabled.contains(Flag.MOVE); }
        public List<Object> getAvailableGoals() { return new ArrayList<>(); }
        public List<Object> getAvailableGoals(Object ignored) { return new ArrayList<>(); }
    }

    public static class Data {
        private final java.util.Map<String, String> values = new java.util.HashMap<>();
        public boolean contains(String key) { return values.containsKey(key); }
        public String getString(String key) { return values.getOrDefault(key, ""); }
        public void putString(String key, String value) { values.put(key, value); }
        public Compound getCompound(String key) { return new Compound(); }
    }

    public static class Compound {
        public String getString(String key) { return key.equals("name") ? "shrine" : "minecraft:overworld"; }
        public int getInt(String key) { return key.equals("x") ? 100 : key.equals("y") ? 64 : 0; }
        public boolean getBoolean(String key) { return false; }
    }

    public static class Navigation {
        public boolean accepted = true;
        public int calls;
        public int followCalls;
        public boolean stopped;
        public boolean moveTo(double x, double y, double z, double speed) {
            calls++;
            stopped = false;
            return accepted;
        }
        public boolean moveTo(Object target, double speed) {
            followCalls++;
            stopped = false;
            return accepted;
        }
        public void stop() { stopped = true; }
        public void setCanOpenDoors(boolean value) {}
        public boolean isDone() { return stopped; }
    }

    public static class Vec3 {
        public final double x, y, z;
        public Vec3(double x, double y, double z) { this.x = x; this.y = y; this.z = z; }
        public double x() { return x; }
        public double y() { return y; }
        public double z() { return z; }
    }

    public static class Host {
        private final String routine;
        private final String adventure;
        private final Path scripts;
        private final String prefix;
        Host(Path routine, Path adventure) throws Exception {
            this.routine = Files.readString(routine);
            this.adventure = Files.readString(adventure);
            this.scripts = routine.getParent();
            this.prefix = routine.getFileName().toString().startsWith("creaturechat_") ? "creaturechat_" : "";
        }
        public String routine() { return routine; }
        public String adventure() { return adventure; }
        private Path scriptPath(String name) {
            String[] candidates = {
                prefix + name + ".js",
                "creaturechat_" + name + ".js",
                "reimu_" + name + ".js"
            };
            for (String candidate : candidates) {
                Path path = scripts.resolve(candidate);
                if (Files.isRegularFile(path)) return path;
            }
            throw new IllegalArgumentException("Missing script " + name + " under " + scripts);
        }
        public boolean hasScript(String name) {
            try { scriptPath(name); return true; }
            catch (RuntimeException missing) { return false; }
        }
        public String script(String name) throws Exception {
            return Files.readString(scriptPath(name));
        }
        public Flag moveFlag() { return Flag.MOVE; }
        public Selector selector() { return new Selector(); }
        public Navigation navigation() { return new Navigation(); }
        public Vec3 vec3(double x, double y, double z) { return new Vec3(x, y, z); }
        public List<Object> list(Object... items) { return new ArrayList<>(List.of(items)); }
        public List<Object> emptyList() { return new ArrayList<>(); }
        public void print(String message) { System.out.println(message); }
    }

    public static void main(String[] args) throws Exception {
        boolean compileOnly = args.length > 0 && args[0].equals("--compile-only");
        int firstScript = compileOnly ? 1 : 3;
        if (args.length <= firstScript)
            throw new IllegalArgumentException("--compile-only scripts... or suite, routine, adventure, scripts...");
        Context cx = Context.enter();
        int failures = 0;
        for (int i = firstScript; i < args.length; i++) {
            Path file = Path.of(args[i]);
            try {
                cx.compileString(Files.readString(file), file.toString(), 1, null);
                System.out.println("COMPILE PASS " + file.getFileName());
            } catch (Exception error) {
                failures++;
                System.err.println("COMPILE FAIL " + file + ": " + error);
            }
        }
        if (compileOnly) {
            System.out.println("Rhino compile files=" + (args.length - firstScript) + ", failures=" + failures);
            if (failures != 0) System.exit(1);
            return;
        }
        Scriptable scope = cx.initStandardObjects();
        cx.addToScope(scope, "Host", new Host(Path.of(args[1]), Path.of(args[2])));
        try {
            cx.evaluateString(scope, Files.readString(Path.of(args[0])), args[0], 1, null);
        } catch (Exception error) {
            failures++;
            System.err.println("SCENARIO FAIL " + error);
        }
        Scriptable interactionScope = cx.initStandardObjects();
        cx.addToScope(interactionScope, "Host", new Host(Path.of(args[1]), Path.of(args[2])));
        Path interactionSuite = Path.of(args[0]).resolveSibling("reimu_interaction.js");
        try {
            cx.evaluateString(interactionScope, Files.readString(interactionSuite), interactionSuite.toString(), 1, null);
        } catch (Exception error) {
            failures++;
            System.err.println("INTERACTION FAIL " + error);
        }
        System.out.println("Rhino compile files=" + (args.length - 3) + ", failure groups=" + failures);
        System.out.println("Scope: installed Rhino + host doubles. NOT a Forge world/pathfinding test.");
        if (failures != 0) System.exit(1);
    }
}
