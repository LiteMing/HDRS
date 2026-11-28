// priority: 109
// SPDX-License-Identifier: AGPL-3.0-or-later
// Instance-local finite numbers only. No world, NBT, business or expression access.
(function (root) {
    var types = ['numeric_set', 'numeric_operation', 'numeric_compare'];
    function isNumeric(node) { return !!node && types.indexOf(node.type) >= 0; }
    function fields(type) { return type === 'numeric_set' ? ['variable_id','value'] : type === 'numeric_operation' ? ['variable_id','left','operator','right'] : ['left','operator','right']; }
    function validate(node) {
        if (!isNumeric(node)) throw new Error('NUMERIC_INVALID_ACTION');
        var contract = root.CchatFsmContract;
        if (node.type !== 'numeric_compare') contract.variableId(node.variable_id);
        if (node.type === 'numeric_set') contract.numericOperand(node.value);
        else {
            contract.numericOperand(node.left); contract.numericOperand(node.right);
            if ((node.type === 'numeric_operation' ? ['add','subtract','multiply','divide'] : ['eq','ne','lt','lte','gt','gte']).indexOf(node.operator) < 0) throw new Error('NUMERIC_INVALID_OPERATOR');
        }
    }
    function create(initial) {
        var values = {}, released = false;
        function active() { if (released) throw new Error('NUMERIC_RELEASED'); }
        function read(operand) {
            active();
            operand = root.CchatFsmContract.numericOperand(operand);
            if (typeof operand === 'number') return operand;
            if (!Object.prototype.hasOwnProperty.call(values, operand.variable_ref)) throw new Error('NUMERIC_UNDEFINED:' + operand.variable_ref);
            return values[operand.variable_ref];
        }
        function write(id, value) {
            active(); root.CchatFsmContract.variableId(id);
            if (!Number.isFinite(value)) throw new Error('NUMERIC_NON_FINITE');
            if (!Object.prototype.hasOwnProperty.call(values, id) && Object.keys(values).length >= 128) throw new Error('NUMERIC_VARIABLE_LIMIT');
            values[id] = value;
        }
        function execute(action) {
            var left, right, result;
            if (action.type === 'numeric_set') {
                write(action.variable_id, read(action.value));
                return { success: true, reason: 'NUMERIC_ASSIGNED' };
            }
            left = read(action.left); right = read(action.right);
            if (action.type === 'numeric_operation') {
                if (action.operator === 'add') result = left + right;
                else if (action.operator === 'subtract') result = left - right;
                else if (action.operator === 'multiply') result = left * right;
                else if (action.operator === 'divide') {
                    if (right === 0) throw new Error('NUMERIC_DIVIDE_BY_ZERO');
                    result = left / right;
                } else throw new Error('NUMERIC_INVALID_OPERATOR');
                write(action.variable_id, result);
                return { success: true, reason: 'NUMERIC_COMPUTED' };
            }
            if (action.type !== 'numeric_compare') throw new Error('NUMERIC_INVALID_ACTION');
            if (action.operator === 'eq') result = left === right;
            else if (action.operator === 'ne') result = left !== right;
            else if (action.operator === 'lt') result = left < right;
            else if (action.operator === 'lte') result = left <= right;
            else if (action.operator === 'gt') result = left > right;
            else if (action.operator === 'gte') result = left >= right;
            else throw new Error('NUMERIC_INVALID_OPERATOR');
            return { success: result, reason: result ? 'NUMERIC_TRUE' : 'NUMERIC_FALSE' };
        }
        Object.keys(initial || {}).forEach(function (id) { write(id, initial[id]); });
        return {
            read: read,
            write: write,
            execute: execute,
            snapshot: function () { active(); return Object.assign({}, values); },
            release: function () { values = {}; released = true; }
        };
    }
    function dataInterface(value) {
        if (value === undefined) return {inputs:[],outputs:[]};
        if (!value || Object.keys(value).some(function (k) { return ['inputs','outputs'].indexOf(k)<0; })) throw new Error('NUMERIC_INTERFACE_INVALID');
        ['inputs','outputs'].forEach(function (key) {
            if (!Array.isArray(value[key]) || value[key].length>128) throw new Error('NUMERIC_INTERFACE_INVALID');
            var seen={};value[key].forEach(function(p){root.CchatFsmContract.variableId(p.id);if(seen[p.id] || typeof p.name!=='string' || Object.keys(p).some(function(k){return ['id','name'].indexOf(k)<0;}))throw new Error('NUMERIC_INTERFACE_PORT');seen[p.id]=true;});
        });return value;
    }
    function mappings(inputs, outputs, declaration) {
        var d=dataInterface(declaration);
        [[inputs || {},d.inputs,false],[outputs || {},d.outputs,true]].forEach(function(spec){
            if (!spec[0] || typeof spec[0]!=='object' || Array.isArray(spec[0])) throw new Error('NUMERIC_MAPPING_INVALID');
            Object.keys(spec[0]).forEach(function(k){if(!spec[1].some(function(p){return p.id===k;}))throw new Error('NUMERIC_MAPPING_UNKNOWN:'+k);if(spec[2])root.CchatFsmContract.variableId(spec[0][k]);else root.CchatFsmContract.numericOperand(spec[0][k]);});
            if(!spec[2])spec[1].forEach(function(p){if(!Object.prototype.hasOwnProperty.call(spec[0],p.id))throw new Error('NUMERIC_INPUT_REQUIRED:'+p.id);});
        });
    }
    function inputValues(values, declaration) {
        var d=dataInterface(declaration), result={};
        if(!values || typeof values!=='object' || Array.isArray(values))throw new Error('NUMERIC_INPUTS_INVALID');
        Object.keys(values).forEach(function(k){if(!d.inputs.some(function(p){return p.id===k;})||!Number.isFinite(values[k]))throw new Error('NUMERIC_INPUT_INVALID:'+k);result[k]=values[k];});
        d.inputs.forEach(function(p){if(!Object.prototype.hasOwnProperty.call(result,p.id))throw new Error('NUMERIC_INPUT_REQUIRED:'+p.id);});return result;
    }
    function resolveInputs(store, mapping) { var result={};Object.keys(mapping || {}).forEach(function(k){result[k]=store.read(mapping[k]);});return result; }
    function copyOutputs(store, mapping, values) {
        var next=store.snapshot();Object.keys(mapping || {}).forEach(function(k){root.CchatFsmContract.variableId(mapping[k]);if(!Number.isFinite(values && values[k]))throw new Error('NUMERIC_OUTPUT_MISSING:'+k);next[mapping[k]]=values[k];});
        if(Object.keys(next).length>128)throw new Error('NUMERIC_VARIABLE_LIMIT');Object.keys(mapping || {}).forEach(function(k){store.write(mapping[k],values[k]);});
    }
    root.CchatFsmNumeric = { create: create, types: types, isNumeric: isNumeric, fields: fields, validate: validate, dataInterface:dataInterface, mappings:mappings, inputValues:inputValues, resolveInputs:resolveInputs, copyOutputs:copyOutputs };
})(typeof global !== 'undefined' ? global : globalThis);
