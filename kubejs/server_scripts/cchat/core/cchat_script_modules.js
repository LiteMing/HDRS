// priority: 108
// SPDX-License-Identifier: AGPL-3.0-or-later
// Factories build implementations only: no event/command registration or world
// effects during construction. State identity and its declared version persist.
(function (root) {
    function createModules(target) {
        var modules = {}, capture = null, constructing = false;
        function keys(value) { return Object.keys(value || {}).sort(); }
        function shape(value) {
            if (!value || typeof value !== 'object') return typeof value;
            if (Array.isArray(value)) return 'array';
            var result = {};
            keys(value).forEach(function (key) { result[key] = shape(value[key]); });
            return result;
        }
        function manifest(spec) {
            if (!spec || !/^[a-z][a-z0-9_]*$/.test(spec.id || '') ||
                !/^server_scripts\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_.-]+\.js$/.test(spec.file || '') ||
                !Number.isInteger(spec.state_version) || spec.state_version < 1)
                throw Error('SCRIPT_MODULE_MANIFEST_INVALID');
            return { id: spec.id, file: spec.file, state_version: spec.state_version };
        }
        function prepare(spec, factory, previous) {
            spec = manifest(spec);
            if (typeof factory !== 'function') throw Error('SCRIPT_MODULE_FACTORY_REQUIRED');
            if (previous && (JSON.stringify(previous.spec) !== JSON.stringify(spec))) throw Error('SCRIPT_MODULE_CONTRACT_CHANGED_RELOAD_REQUIRED');
            var state = previous ? previous.state : {}, value;
            constructing = true;
            try { value = factory(target, state); } finally { constructing = false; }
            if (!value || !value.globals || !value.source_adapters || !Array.isArray(value.capabilities)) throw Error('SCRIPT_MODULE_EXPORTS_INVALID');
            var capabilities = {}, registry = target.cchatCapabilities;
            value.capabilities.forEach(function (entry) {
                var descriptor = target.CchatCapabilityContract.checkDescriptor(entry.descriptor);
                if (capabilities[descriptor.id]) throw Error('SCRIPT_MODULE_DUPLICATE_CAPABILITY');
                var executor = entry.executor;
                if (!executor || ['start','tick','cleanup'].some(function (key) { return typeof executor[key] !== 'function'; })) throw Error('SCRIPT_MODULE_EXECUTOR_INVALID');
                var installed = registry.get(descriptor.id);
                if (previous ? !installed || JSON.stringify(installed.descriptor) !== JSON.stringify(descriptor) : !!installed)
                    throw Error('SCRIPT_MODULE_CAPABILITY_CHANGED_RELOAD_REQUIRED:' + descriptor.id);
                capabilities[descriptor.id] = { descriptor: descriptor, executor: executor };
            });
            // A full KubeJS reload retains global. Explicit module exports
            // reclaim their declared names; two current modules may not share them.
            keys(value.globals).forEach(function (key) {
                if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(key) || ['cchatCapabilities','cchatScriptModules','cchatSourceAdapters'].indexOf(key) >= 0)
                    throw Error('SCRIPT_MODULE_EXPORT_NAME_INVALID');
                keys(modules).forEach(function (id) {
                    if (id !== spec.id && Object.prototype.hasOwnProperty.call(modules[id].value.globals, key)) throw Error('SCRIPT_MODULE_EXPORT_ALREADY_OWNED:' + key);
                });
            });
            keys(value.source_adapters).forEach(function (key) {
                keys(modules).forEach(function (id) {
                    if (id !== spec.id && Object.prototype.hasOwnProperty.call(modules[id].value.source_adapters, key)) throw Error('SCRIPT_MODULE_ADAPTER_ALREADY_OWNED:' + key);
                });
            });
            var contract = JSON.stringify({ globals: shape(value.globals), adapters: shape(value.source_adapters), capabilities: keys(capabilities) });
            if (previous && previous.contract !== contract) throw Error('SCRIPT_MODULE_EXPORTS_CHANGED_RELOAD_REQUIRED');
            return { spec: spec, state: state, value: value, capabilities: capabilities, contract: contract, generation: previous ? previous.generation + 1 : 1, source_hash: null };
        }
        function commit(module, previous) {
            keys(module.capabilities).forEach(function (id) {
                var entry = module.capabilities[id];
                if (previous) target.cchatCapabilities.replaceExecutor(entry.descriptor, entry.executor);
                else target.cchatCapabilities.register(entry.descriptor, entry.executor);
            });
            keys(module.value.globals).forEach(function (key) { target[key] = module.value.globals[key]; });
            target.cchatSourceAdapters = target.cchatSourceAdapters || {};
            keys(module.value.source_adapters).forEach(function (key) { target.cchatSourceAdapters[key] = module.value.source_adapters[key]; });
            modules[module.spec.id] = module;
            return summary(module);
        }
        function summary(module) { return Object.assign({}, module.spec, { generation: module.generation, source_hash: module.source_hash }); }
        var api = {
            define: function (spec, factory) {
                if (constructing) throw Error('SCRIPT_MODULE_REENTRANT_LOAD');
                if (capture) { capture.push({ spec: spec, factory: factory }); return; }
                spec = manifest(spec);
                if (modules[spec.id]) throw Error('SCRIPT_MODULE_ALREADY_DEFINED:' + spec.id);
                return commit(prepare(spec, factory, null), null);
            },
            list: function () { return keys(modules).map(function (id) { return summary(modules[id]); }); },
            apply: function (request, evaluate, hash) {
                if (capture || constructing) throw Error('SCRIPT_MODULE_REENTRANT_LOAD');
                var previous = modules[request.module_id];
                if (!previous || previous.spec.file !== request.file) throw Error('SCRIPT_MODULE_NOT_LOADED');
                if (previous.generation !== request.expected_generation) throw Error('SCRIPT_MODULE_VERSION_CONFLICT');
                if (typeof request.source !== 'string' || request.source.length > 2097152 || hash(request.source) !== request.sha256) throw Error('SCRIPT_MODULE_SOURCE_HASH_MISMATCH');
                var definitions = [];
                capture = definitions;
                try { evaluate(request.source, target); } finally { capture = null; }
                if (definitions.length !== 1 || definitions[0].spec.id !== request.module_id) throw Error('SCRIPT_MODULE_DEFINITION_REQUIRED');
                var next = prepare(definitions[0].spec, definitions[0].factory, previous);
                next.source_hash = request.sha256;
                return commit(next, previous);
            }
        };
        return api;
    }
    root.createCchatScriptModules = createModules;
    root.cchatScriptModules = createModules(root);
})(typeof global !== 'undefined' ? global : globalThis);
