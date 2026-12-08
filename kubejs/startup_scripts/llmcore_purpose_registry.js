// SPDX-FileCopyrightText: 2026 LiteMing
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// LLMCore Purpose 自动注册桥接 (Startup Script)
// 将 ACTION_DECISION 与 NPC 专属路由注册为 LLMCore 的一等公民 Purpose
// 使其在游戏内 /llm console 可视化面板、routing.json、配额与审计统计中完全识别

(function () {
    'use strict';

    var PurposeRegistry = null;
    var PurposeMeta = null;

    try {
        PurposeRegistry = Java.loadClass('vibe.liteming.llmcore.PurposeRegistry');
        PurposeMeta = Java.loadClass('vibe.liteming.llmcore.PurposeMeta');
    } catch (e) {
        console.warn('[LLMCorePurposeRegistry] PurposeRegistry class not found: ' + e);
        return;
    }

    function registerPurpose(id, displayName, description) {
        if (!PurposeRegistry || !PurposeMeta) return;
        try {
            if (PurposeRegistry.isRegistered(id)) {
                console.info('[LLMCorePurposeRegistry] Purpose [' + id + '] already registered.');
                return;
            }
            var meta = new PurposeMeta(id, displayName, description, 'kubejs', false);
            var success = PurposeRegistry.register(meta);
            if (success) {
                console.info('[LLMCorePurposeRegistry] Successfully registered Purpose: [' + id + '] (' + displayName + ')');
            } else {
                console.warn('[LLMCorePurposeRegistry] Failed to register Purpose: [' + id + ']');
            }
        } catch (e) {
            console.error('[LLMCorePurposeRegistry] Error registering Purpose [' + id + ']: ' + e);
        }
    }

    // 1. 注册 Jev 动作决策器 Purpose (供具身快思考、正交状态转移与推迟终审使用)
    registerPurpose(
        'ACTION_DECISION',
        'Jev 动作原子决策',
        '负责 NPC 低延时具身动作裁决、状态机正交切换与争议推迟终审'
    );

    // 2. 注册博丽灵梦专属对话 Purpose (供灵梦定制模型路由使用)
    registerPurpose(
        'reimu_chat',
        '博丽灵梦专属对话',
        '博丽灵梦的专属角色对话路由，可在控制台独立配置模型'
    );

    registerPurpose(
        'MODEL_SEMANTICS',
        'PMX 模型语义归一化',
        '对未缓存的 PMX 模型骨骼、材质与形态键进行一次性语义标注并本地缓存'
    );
})();
