// priority: 92
// SPDX-License-Identifier: AGPL-3.0-or-later
// Per-asset scheduler. Character data and storage paths belong to the adapter.
(function () {
    // Condition mounts have an edge latch, independent of the daily clock.
    // A completed/failed run waits for a false -> true entry edge; stopping a
    // mount disables it, so it cannot immediately reacquire the actor.
    global.createCchatConditionEngine = function (runtime, host) {
        var asset = null, activeRun = null, armed = true, manual = false, phase = 'waiting_condition';
        function halt(reason) { if (activeRun) runtime.cancel(activeRun, reason); activeRun = null; manual = true; phase = 'disabled'; }
        return {
            load: function (value) {
                runtime.validate(value, value.entry);
                if (!value.lifecycle || !value.lifecycle.entry_condition) throw new Error('CONDITION_MOUNT_REQUIRES_ENTRY');
                asset = JSON.parse(JSON.stringify(value));
            },
            tick: function () {
                if (!asset || manual) return;
                if (asset.behavior_mode && asset.behavior_mode.active !== true) { phase = 'inactive_mode'; return; }
                var bindings = host.bindings(asset), matches = runtime.matchesEntry(asset, bindings), run = activeRun && runtime.get(activeRun);
                if (!matches) armed = true;
                if (run && (run.status === 'running' || run.status === 'paused')) {
                    if (run.status === 'paused' && !matches) {
                        runtime.cancel(activeRun, 'ENTRY_CONDITION_LOST'); activeRun = null; phase = 'waiting_condition'; return;
                    }
                    if (run.status === 'paused' && !runtime.resume(activeRun)) { phase = 'waiting_resource'; return; }
                    phase = 'running'; return;
                }
                activeRun = null;
                if (!matches) { phase = 'waiting_condition'; return; }
                if (!armed) { phase = 'waiting_reset'; return; }
                activeRun = runtime.start(asset, asset.entry, bindings, { label: host.name, priority: host.priority, auto_resume: true });
                armed = false; phase = 'running';
                if (host.onAdmitted) host.onAdmitted(activeRun);
            },
            state: function () { return { run_id: activeRun, phase: phase }; },
            yield: function (reason) { if (activeRun) runtime.suspend(activeRun, reason); phase = 'blocked'; },
            halt: halt,
            dispose: function () { halt('CONTEXT_CLOSED'); asset = null; }
        };
    };
    global.createCchatScheduleEngine = function (runtime, host) {
        var asset = null, generation = 0, hash = '', activeRun = null;
        var manual = false, scheduleToken = null, day = null, scheduledRuns = {}, activeEntry = null;
        function stop(reason) {
            if (activeRun) runtime.cancel(activeRun, reason);
            Object.keys(scheduledRuns).forEach(function (key) { runtime.cancel(scheduledRuns[key], reason); });
            scheduledRuns = {}; activeRun = null; activeEntry = null;
        }
        function load(data) {
            if (!data) throw new Error('未找到已发布资产');
            if (['actions-1', 'actions-2'].indexOf(data.runtimeVersion) < 0) throw new Error('旧动作协议，请在新版 Editor 校验后重新发布');
            if (!Number.isSafeInteger(data.generation) || data.generation < 1 || !/^sha256:[a-f0-9]{64}$/.test(data.hash || '')) throw new Error('版本或摘要无效');
            if (data.generation < generation || (data.generation === generation && hash && data.hash !== hash)) throw new Error('版本倒退或同版本内容冲突');
            if (data.withdrawn === true && !Object.keys(data.stages || {}).length) { stop('DEPLOYMENT_WITHDRAWN'); asset = null; generation = data.generation; hash = data.hash; return { success: true, generation: generation, hash: hash }; }
            runtime.validate(data, data.entry || Object.keys(data.stages || {})[0]);
            if (data.generation !== generation || data.hash !== hash) {
                stop('HOTSWAP'); asset = JSON.parse(JSON.stringify(data)); generation = data.generation; hash = data.hash;
                scheduleToken = null; manual = false;
            }
            return { success: true, generation: generation, hash: hash };
        }
        function begin(key, observer) {
            if (!asset || !asset.stages[key]) throw new Error('阶段不存在');
            var bindings = host.bindings(asset, observer, key), group = (asset.groups || []).find(function (g) { return g.id === asset.stages[key].category; });
            activeRun = runtime.start(asset, key, bindings, { label: asset.stages[key].phase_title || key, priority: group ? group.priority : 50, auto_resume: !manual });
            return activeRun;
        }
        function tick(time) {
            if (!asset || manual) return;
            var localTime = ((time % 24000) + 24000) % 24000, entry = null, best = -Infinity;
            Object.keys(asset.stages).forEach(function (key) {
                var stage = asset.stages[key], sch = stage.schedule;
                var partition = Object.keys(asset.execution_graphs || {}).map(function (id) { return asset.execution_graphs[id]; }).filter(function (graph) { return graph.stage_keys.indexOf(key) >= 0; })[0];
                if ((partition && partition.behavior_mode && partition.behavior_mode.active !== true) || (asset.behavior_mode && asset.behavior_mode.active !== true)) return;
                if (!sch || !sch.is_active || stage.is_passive_hook || stage.is_fallback_branch || localTime < sch.start_tick || localTime >= sch.end_tick) return;
                var group = (asset.groups || []).find(function (g) { return g.id === stage.category; }), priority = group ? group.priority : 50;
                if (priority > best) { entry = key; best = priority; }
            });
            var newDay = Math.floor(time / 24000), token = newDay + ':' + (entry || '');
            if (token === scheduleToken) {
                var current = activeRun && runtime.get(activeRun);
                if (current && current.status === 'paused' && !runtime.resume(activeRun)) throw new Error('SCHEDULE_RESUME_BUSY');
                if (current && current.status === 'cancelled' && current.cleanup_status === 'confirmed' && runtime.restartSafe && runtime.restartSafe(asset, entry)) {
                    delete scheduledRuns[token]; activeRun=null; scheduleToken=null;
                } else return;
            }
            // Some authored flows have their own time-bound exit and cleanup
            // states. Allow those to finish instead of pausing the wake state
            // on the very tick that the entry window ends.
            if (!entry && activeRun) {
                var admittedStage = asset.stages[activeEntry];
                if (admittedStage && admittedStage.schedule.window_end_policy === 'finish') { scheduleToken = token; return; }
            }
            if (activeRun) runtime.suspend(activeRun, 'SCHEDULE_YIELD');
            if (day !== newDay) {
                Object.keys(scheduledRuns).forEach(function (key) { runtime.cancel(scheduledRuns[key], 'DAY_CHANGED'); });
                scheduledRuns = {}; day = newDay;
            }
            // Commit the token only after successful admission. A busy actor may
            // retry next tick; it must not lose the entire day's eligible window.
            activeRun = scheduledRuns[token] || null;
            activeEntry = entry;
            if (activeRun) {
                var previous = runtime.get(activeRun);
                if (previous && previous.status === 'paused' && !runtime.resume(activeRun)) throw new Error('SCHEDULE_RESUME_BUSY');
            } else if (entry && !(host.didRun && host.didRun(newDay, entry))) {
                begin(entry, null); scheduledRuns[token] = activeRun;
                if (host.onAdmitted) {
                    try { host.onAdmitted(newDay, entry, activeRun); }
                    catch (error) { runtime.cancel(activeRun, 'SCHEDULE_RECEIPT_FAILED'); delete scheduledRuns[token]; activeRun = null; throw error; }
                }
            }
            scheduleToken = token;
        }
        function state() {
            var run = activeRun ? runtime.get(activeRun) : null;
            return { asset: asset, generation: generation, hash: hash, manual: manual, run_id: activeRun, run: run,
                run_ids: Object.keys(scheduledRuns).map(function (key) { return scheduledRuns[key]; }).concat(activeRun ? [activeRun] : []).filter(function (id, index, all) { return all.indexOf(id) === index; }),
                active_stage_key: run && run.status === 'running' ? run.stage_key : null };
        }
        return { load: load, tick: tick, state: state, stop: stop,
            yield: function (reason) { if (activeRun) runtime.suspend(activeRun, reason); },
            halt: function (reason) { stop(reason || 'MANUAL_STOP'); manual = true; },
            trigger: function (key, observer) { stop('MANUAL_TRIGGER'); manual = true; return begin(key, observer); },
            resume: function () { stop('RESUME_SCHEDULE'); manual = false; scheduleToken = null; },
            dispose: function () { stop('CONTEXT_CLOSED'); asset = null; generation = 0; hash = ''; manual = false; scheduleToken = null; day = null; }
        };
    };
})();
