// SPDX-FileCopyrightText: 2026 LiteMing
// SPDX-License-Identifier: AGPL-3.0-or-later
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import dev.latvian.mods.rhino.Context;
import dev.latvian.mods.rhino.NativeJavaClass;
import dev.latvian.mods.rhino.Scriptable;
import dev.latvian.mods.rhino.mod.util.JsonUtils;
import java.nio.file.Files;
import java.nio.file.Path;

/** Real installed Rhino/Gson and JSON conversions; only file IO is replaced. */
public class LlmLogRhinoCheck {
    static class BoundedContext extends Context {
        int remaining;
        BoundedContext() { setInstructionObserverThreshold(100000); }
        @Override protected void observeInstructionCount(int count) {
            remaining -= count;
            if (remaining <= 0) throw new AssertionError("Logger exceeded instruction budget (possible infinite loop)");
        }
        void run(Scriptable scope, String script, String name) {
            remaining = 1000000;
            evaluateString(scope, script, name, 1, null);
        }
    }

    public static class MemoryIO {
        JsonElement input;
        JsonObject output;
        boolean failWrite;
        int writes;
        public void dir(String path) { }
        public JsonElement readJson(String path) { return input; }
        public void write(String path, JsonObject root) {
            if (failWrite) throw new IllegalStateException("disk unavailable");
            output = root.deepCopy();
            input = output;
            writes++;
        }
    }

    static void check(boolean pass, String detail) {
        if (!pass) throw new AssertionError(detail);
    }

    public static void main(String[] args) throws Exception {
        BoundedContext cx = new BoundedContext();
        // BuiltinKubeJSPlugin registers JsonElement -> JsonIO.of. For the actual
        // JsonElement/number/string values here this delegates to JsonUtils.of.
        cx.getTypeWrappers().registerSimple(JsonElement.class, JsonUtils::of);
        Scriptable scope = cx.initStandardObjects();
        MemoryIO io = new MemoryIO();
        cx.addToScope(scope, "IO", io);
        scope.put(cx, "JsonArrayClass", scope, new NativeJavaClass(cx, scope, JsonArray.class));
        scope.put(cx, "JsonObjectClass", scope, new NativeJavaClass(cx, scope, JsonObject.class));
        cx.run(scope, """
            var global = {}, failures = [];
            var console = { error: function (s) { failures.push(String(s)); } };
            var Java = { loadClass: function (name) {
                if (name === 'com.google.gson.JsonArray') return JsonArrayClass;
                if (name === 'com.google.gson.JsonObject') return JsonObjectClass;
                return IO;
            }};
            var probe = new JsonArrayClass();
            probe['add(com.google.gson.JsonElement)'](new JsonObjectClass());
            var removed = probe.remove(0);
            if (probe.size() !== 1 || removed !== false) throw new Error('overload reproduction changed');
            """, "logger-host");
        System.out.println("REPRODUCED: remove(0) chooses remove(JsonElement), returns false; size stays 1");
        cx.run(scope, Files.readString(Path.of(args[0])), args[0]);
        for (int count : new int[] {256, 0, 255, 400}) {
            JsonObject root = new JsonObject();
            JsonArray entries = new JsonArray();
            for (int i = 0; i < count; i++) {
                JsonObject entry = new JsonObject();
                entry.addProperty("tag", "old-" + i);
                entries.add(entry);
            }
            root.add("entries", entries);
            io.input = root;
            io.output = null;
            cx.run(scope, "global.llmLogError('LATEST', 'message');", "log-" + count);
            check(io.output != null, "missing write for " + count);
            JsonArray result = io.output.getAsJsonArray("entries");
            check(result.size() == Math.min(count + 1, 256), "wrong history bound for " + count);
            check(result.get(result.size() - 1).getAsJsonObject().get("tag").getAsString().equals("LATEST"),
                "latest entry lost or serialized as a string");
            if (count > 0) check(result.get(0).getAsJsonObject().get("tag").getAsString()
                .equals("old-" + Math.max(0, count - 255)), "wrong retained oldest entry");
            check(entries.size() == count, "logger mutated input history");
        }
        for (int i = 0; i < 300; i++) {
            cx.run(scope, "global.llmLogError('REPEAT', 'message');", "repeated-log");
        }
        check(io.output.getAsJsonArray("entries").size() == 256, "repeated logging grew history");
        io.failWrite = true;
        int writes = io.writes;
        cx.run(scope, "global.llmLogError('FAIL', 'message');", "io-failure");
        check(io.writes == writes, "unexpected write after IO failure");
        cx.run(scope, """
            if (failures[failures.length - 1].indexOf('Failed to write') < 0)
                throw new Error('IO failure was not reported');
            """, "check-failure");
        System.out.println("PASS: empty/255/256/400 history, newest 256 retained, repeated logging, IO failure");
    }
}
