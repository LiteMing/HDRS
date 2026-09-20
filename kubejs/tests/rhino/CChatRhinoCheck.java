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
        public List<Object> list(Object item) { return new ArrayList<>(List.of(item)); }
        public List<Object> emptyList() { return new ArrayList<>(); }
        public void print(String message) { System.out.println(message); }
    }

    public static void main(String[] args) throws Exception {
        if (args.length < 4) throw new IllegalArgumentException("suite, routine, adventure, scripts...");
        Context cx = Context.enter();
        int failures = 0;
        for (int i = 3; i < args.length; i++) {
            Path file = Path.of(args[i]);
            try {
                cx.compileString(Files.readString(file), file.toString(), 1, null);
                System.out.println("COMPILE PASS " + file.getFileName());
            } catch (Exception error) {
                failures++;
                System.err.println("COMPILE FAIL " + file + ": " + error);
            }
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
