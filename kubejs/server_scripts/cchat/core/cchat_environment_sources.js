// priority: 110
// SPDX-License-Identifier: AGPL-3.0-or-later
// Read-only world/dimension adapters. No entity search, scheduling or knowledge writes.
(function (root) {
    var cache = {}, generation = 0;
    // Rebuild on script reload: removed adapters must not survive in a stale
    // global registry. Adapters register after this priority-110 module.
    root.cchatEnvironmentSources = {};
    function copy(value) { return JSON.parse(JSON.stringify(value)); }
    function descriptor(key) {
        var source = root.cchatEnvironmentSources[key];
        if (!source || typeof source.read !== 'function') throw Error('ENVIRONMENT_SOURCE_UNAVAILABLE:' + key);
        var fields = typeof source.fields === 'function' ? source.fields() : source.fields;
        if (!Array.isArray(fields)) throw Error('ENVIRONMENT_FIELDS_UNAVAILABLE:' + key);
        var seen = {};
        fields.forEach(function (field) {
            if (!field || !/^[a-z][a-z0-9_]*$/.test(field.id) || seen[field.id] || !field.name
                || ['enum', 'number', 'boolean', 'string'].indexOf(field.type) < 0) throw Error('ENVIRONMENT_INVALID_FIELD:' + key);
            seen[field.id] = true;
            if (field.type === 'enum' && (!Array.isArray(field.options) || field.options.some(function (option) {
                return !option || typeof option.id !== 'string' || typeof option.name !== 'string';
            }))) throw Error('ENVIRONMENT_INVALID_OPTIONS:' + key + ':' + field.id);
        });
        return { source: source, fields: copy(fields) };
    }
    function catalog() {
        return Object.keys(root.cchatEnvironmentSources).sort().map(function (key) {
            var source = root.cchatEnvironmentSources[key] || {}, result = { id: key, name: source.name || key, scope: 'dimension', fields: [], available: false };
            try {
                result.fields = descriptor(key).fields;
                result.available = typeof source.available !== 'function' || source.available() === true;
                if (source.description) result.description = String(source.description);
                if (!result.available) result.reason = 'ENVIRONMENT_SOURCE_UNAVAILABLE:' + key;
            } catch (error) { result.reason = String(error.message || error); }
            return result;
        });
    }
    function read(key, level, server) {
        var entry = descriptor(key), source = entry.source;
        if (typeof source.available === 'function' && source.available() !== true) throw Error('ENVIRONMENT_SOURCE_UNAVAILABLE:' + key);
        if (!level) throw Error('ENVIRONMENT_DIMENSION_UNAVAILABLE');
        var dimension = String(level.dimension || ''), tick = null;
        if (typeof level.getGameTime === 'function') tick = Number(level.getGameTime());
        else if (typeof level.dayTime === 'function') tick = Number(level.dayTime());
        var cacheKey = key + ':' + dimension, old = cache[cacheKey];
        if (isFinite(tick) && tick !== null && old && old.source === source && old.server === server && old.tick === tick && old.generation === generation) return copy(old.snapshot);
        var snapshot = source.read(level, server);
        if (!snapshot || !snapshot.values || typeof snapshot.values !== 'object' || Array.isArray(snapshot.values)) throw Error('ENVIRONMENT_SNAPSHOT_UNAVAILABLE:' + key);
        snapshot = copy(snapshot);
        snapshot.source = key;
        snapshot.requested_dimension = snapshot.requested_dimension || dimension;
        if (!snapshot.dimension) throw Error('ENVIRONMENT_DIMENSION_UNAVAILABLE:' + key);
        snapshot.fallback = snapshot.dimension !== snapshot.requested_dimension;
        if (isFinite(tick) && tick !== null) cache[cacheKey] = { source: source, server: server, tick: tick, generation: generation, snapshot: snapshot };
        return copy(snapshot);
    }
    function typed(field, value, key) {
        if (value === null || value === undefined || field.available === false) throw Error('ENVIRONMENT_FIELD_UNAVAILABLE:' + key + ':' + field.id);
        var valid = field.type === 'enum' ? typeof value === 'string' && field.options.some(function (option) { return option.id === value; })
            : field.type === 'number' ? typeof value === 'number' && isFinite(value) && (!field.integer || Math.floor(value) === value)
                && (field.min === undefined || value >= field.min) && (field.max === undefined || value <= field.max)
            : typeof value === field.type;
        if (!valid) throw Error('ENVIRONMENT_FIELD_TYPE_MISMATCH:' + key + ':' + field.id);
        return value;
    }
    function matches(condition, level, server) {
        var c = root.CchatFsmContract.condition(condition), entry = descriptor(c.source), snapshot = read(c.source, level, server);
        // Validate every operand before evaluating: a false comparison must not
        // conceal a missing source/field later in the same conjunction.
        var operands = c.checks.map(function (check) {
            var field = entry.fields.find(function (item) { return item.id === check.field; });
            if (!field) throw Error('ENVIRONMENT_FIELD_UNKNOWN:' + c.source + ':' + check.field);
            if (field.type !== 'number' && ['eq', 'ne'].indexOf(check.operator) < 0) throw Error('ENVIRONMENT_OPERATOR_UNSUPPORTED:' + field.id);
            return { actual: typed(field, snapshot.values[check.field], c.source), expected: typed(field, check.value, c.source), operator: check.operator };
        });
        return operands.every(function (pair) {
            if (pair.operator === 'eq') return pair.actual === pair.expected;
            if (pair.operator === 'ne') return pair.actual !== pair.expected;
            if (pair.operator === 'gt') return pair.actual > pair.expected;
            if (pair.operator === 'gte') return pair.actual >= pair.expected;
            if (pair.operator === 'lt') return pair.actual < pair.expected;
            return pair.actual <= pair.expected;
        });
    }
    root.CchatEnvironmentSources = { catalog: catalog, read: read, matches: matches, invalidate: function () { cache = {}; generation++; } };
})(typeof global !== 'undefined' ? global : globalThis);
