// priority: 105
// SPDX-License-Identifier: AGPL-3.0-or-later
// Generic deployment lifecycle; author scripts keep their own behavior policy.
(function (root) {
    root.createCchatDeploymentRegistry = function (host) {
        var cached = null, controlCache = null, lastTick = null;
        function entries() {
            var tick = host.tick();
            if (tick !== lastTick || !cached) {
                var document = host.read('kubejs/exported/cchat_deployment_withdrawals.json');
                cached = document && document.version === 1 ? document.entries || {} : {};
                var controls = host.read('kubejs/exported/cchat_deployment_controls.json');
                controlCache = controls && controls.version === 1 ? controls.entries || {} : {}; lastTick = tick;
            }
            return cached;
        }
        function withdrawn(kind, id) { var all = entries(); return !!all[kind + ':' + id] || kind === 'fsm' && Object.keys(all).some(function (key) { return all[key].kind === 'mode' && (all[key].graph_ids || []).indexOf(id) >= 0; }); }
        function controls() { entries(); return controlCache; }
        function disabled(kind, id) {
            var all = controls(), direct = all[kind + ':' + id];
            return !!(direct && direct.enabled === false) || kind === 'fsm' && Object.keys(all).some(function (key) { return all[key].kind === 'mode' && all[key].enabled === false && (all[key].graph_ids || []).indexOf(id) >= 0; });
        }
        function blocked(kind, id) { return withdrawn(kind, id) || disabled(kind, id); }
        function assertDocument(kind, id) {
            if (withdrawn(kind, id)) throw Error('DEPLOYMENT_WITHDRAWN');
            if (disabled(kind, id)) throw Error('DEPLOYMENT_DISABLED');
        }
        function graphId(asset, entry) {
            if (asset.trace_graph_id) return asset.trace_graph_id;
            var graphs = asset.execution_graphs || {};
            return Object.keys(graphs).filter(function (id) { return (graphs[id].stage_keys || []).indexOf(entry) >= 0; })[0] || asset.id || asset.assetId;
        }
        function assertScene(bundle) {
            if(bundle.authoring&&bundle.authoring.source_mode_id)assertDocument('mode',bundle.authoring.source_mode_id);
            assertDocument('scene', bundle.authoring && bundle.authoring.source_scene_id || bundle.assetId);
            (bundle.dependencies.fsms || []).forEach(function(dep){ assertAsset(dep.asset,dep.asset.entry); });
            (bundle.dependencies.scenes || []).forEach(assertScene);
        }
        function assertAsset(asset,entry) {
            var id=graphId(asset,entry),source=asset.authoring&&asset.authoring.scene_projections&&asset.authoring.scene_projections[id];
            assertDocument('fsm',id);if(source)assertDocument('scene',source);
            var graph=(asset.execution_graphs || {})[graphId(asset,entry)], mode=asset.behavior_mode || graph && graph.behavior_mode;
            if(mode)assertDocument('mode',mode.id);
            Object.keys(asset.stages || {}).forEach(function(key){var a=asset.stages[key].action;if(a&&a.type==='invoke_scene')assertScene(JSON.parse(a.call_json).bundle);});
        }
        return { assertScene:assertScene, entries: entries, controls: controls, withdrawn: withdrawn, disabled: disabled, blocked: blocked, assertDocument: assertDocument, graphId: graphId,
            assertAsset: assertAsset
        };
    };
})(typeof global !== 'undefined' ? global : this);
