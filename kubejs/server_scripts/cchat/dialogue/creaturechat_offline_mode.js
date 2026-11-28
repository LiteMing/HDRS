// priority: 100
/**
 * CreatureChat Offline Mode Manager & FTB Quest Command Bridge
 * 
 * Provides quick toggle commands for running CreatureChat in offline/no-LLM mode:
 *   /cchat offline on       - Enable offline mode (disable urge/idle polls, activate spirit friendship promotion)
 *   /cchat offline off      - Restore online LLM mode
 *   /cchat offline status   - Show current mode, active provider, and Reimu spirit progress
 */

(function () {
    const OFFLINE_TAG = 'cchat_offline_mode';
    var helper = (typeof Java !== 'undefined' && typeof Java.loadClass === 'function')
        ? Java.loadClass('com.owlmaddie.events.KubeJSEventHelper')
        : (typeof com !== 'undefined' && com.owlmaddie ? com.owlmaddie.events.KubeJSEventHelper : null);

    function getServer() {
        if (typeof Utils !== 'undefined' && Utils.server) return Utils.server;
        return null;
    }

    function isOfflineMode(server) {
        var s = server || getServer();
        if (!s) return false;
        try {
            var overworld = s.getLevel(Java.loadClass('net.minecraft.world.level.Level').OVERWORLD);
            if (overworld && overworld.persistentData) {
                return !!overworld.persistentData.getBoolean(OFFLINE_TAG);
            }
        } catch (e) {}
        return false;
    }

    function setOfflineMode(server, enabled) {
        var s = server || getServer();
        if (!s) return false;
        try {
            var overworld = s.getLevel(Java.loadClass('net.minecraft.world.level.Level').OVERWORLD);
            if (overworld && overworld.persistentData) {
                overworld.persistentData.putBoolean(OFFLINE_TAG, !!enabled);
            }
        } catch (e) {}

        try {
            if (helper) {
                if (typeof helper.setGlobalAutoChatUrgeEnabled === 'function') {
                    helper.setGlobalAutoChatUrgeEnabled(!enabled);
                }
                if (typeof helper.setGlobalAutoChatIdleEnabled === 'function') {
                    helper.setGlobalAutoChatIdleEnabled(!enabled);
                }
            }
        } catch (eAuto) {
            console.warn('[OfflineMode] Failed to toggle global auto chat: ' + eAuto);
        }

        try {
            var allLevels = s.getAllLevels();
            for (var level of allLevels) {
                var entities = level.getEntities();
                var size = (typeof entities.size === 'function') ? entities.size() : entities.length;
                for (var i = 0; i < size; i++) {
                    var ent = (typeof entities.get === 'function') ? entities.get(i) : entities[i];
                    if (!ent) continue;
                    var typeStr = String(ent.type || '');
                    if (typeStr.indexOf('shrine_maiden') !== -1 || typeStr.indexOf('reimu') !== -1) {
                        var uStr = String(ent.uuid);
                        if (helper) {
                            if (typeof helper.setAutoChatUrgeEnabled === 'function') helper.setAutoChatUrgeEnabled(uStr, !enabled);
                            if (typeof helper.setAutoChatIdleEnabled === 'function') helper.setAutoChatIdleEnabled(uStr, !enabled);
                        }
                    }
                }
            }
        } catch (eEnt) {}

        console.info('[OfflineMode] CreatureChat offline mode set to: ' + enabled);
        return true;
    }

    function tellSource(source, message) {
        try {
            var Component = Java.loadClass('net.minecraft.network.chat.Component');
            source.sendSuccess(function () { return Component.literal(message); }, false);
        } catch (e) {
            try {
                source.sendFeedback(message);
            } catch (e2) {}
        }
    }

    // Intercept player chat when in offline mode: prevent LLM calls and fallback spam
    if (helper && typeof helper.onPlayerSendMessage === 'function') {
        helper.onPlayerSendMessage(function (event) {
            var s = getServer();
            if (!isOfflineMode(s)) return;

            try {
                if (typeof event.cancelChatGeneration === 'function') {
                    event.cancelChatGeneration();
                }
                var player = event.getPlayer ? event.getPlayer() : null;
                var entity = event.getEntity ? event.getEntity() : null;
                if (player && entity) {
                    var typeStr = String(entity.type || '');
                    if (typeStr.indexOf('shrine_maiden') !== -1) {
                        var Component = Java.loadClass('net.minecraft.network.chat.Component');
                        player.sendSystemMessage(Component.literal('\u00a7d[博丽灵梦] \u00a7f（神社当前处于离线模式，灵梦正在专心打扫与品尝料理。请通过投喂或互动增加好感与灵力~）'));
                    }
                }
            } catch (eMsg) {
                console.warn('[OfflineMode] SendMessage intercept error: ' + eMsg);
            }
        });
    }

    // Register /cchat offline <on|off|status>
    ServerEvents.commandRegistry(function (event) {
        var commands = event.getCommands();
        var args = event.getArguments();

        var offlineNode = commands.literal('offline')
            .executes(function (ctx) {
                var s = ctx.getSource().getServer();
                var current = isOfflineMode(s);
                tellSource(ctx.getSource(), '\u00a76[CreatureChat 离线模式] \u00a7f当前状态: ' + (current ? '\u00a7a[已开启/离线纯单机模式]' : '\u00a7e[已关闭/在线LLM模式]') + '\n\u00a77使用: /cchat offline <on|off|status>');
                return 1;
            })
            .then(commands.literal('on').executes(function (ctx) {
                var s = ctx.getSource().getServer();
                setOfflineMode(s, true);
                tellSource(ctx.getSource(), '\u00a7a[CreatureChat 离线模式] 已成功启用！\n\u00a77- 已禁用后台自动闲聊调度器与待机自语，杜绝Fallback报错\n\u00a77- 友谊等级已全面接入“累计/最佳灵力投喂晋升引擎”\n\u00a77- 可配合 FTB Quests 任务树奖励自动化执行本指令！');
                return 1;
            }))
            .then(commands.literal('off').executes(function (ctx) {
                var s = ctx.getSource().getServer();
                setOfflineMode(s, false);
                tellSource(ctx.getSource(), '\u00a7e[CreatureChat 离线模式] 已关闭，恢复在线大语言模型(LLM)驱动模式。');
                return 1;
            }))
            .then(commands.literal('status').executes(function (ctx) {
                var s = ctx.getSource().getServer();
                var current = isOfflineMode(s);
                var providerInfo = '未检测到可用 LLM Orchestrator';
                try {
                    var SharedLlmRuntime = Java.loadClass('vibe.liteming.llmcore.SharedLlmRuntime');
                    var opt = SharedLlmRuntime.current();
                    if (opt && opt.isPresent()) {
                        providerInfo = '已连接 LLMCore Runtime (' + opt.get().getClass().getSimpleName() + ')';
                    }
                } catch (eP) {}

                tellSource(ctx.getSource(), '\u00a76========== [CreatureChat 运行模式状态] ==========\n'
                    + '\u00a7e运行模式: ' + (current ? '\u00a7a离线纯单机模式 (Offline/Script-First)' : '\u00a7b在线大模型模式 (Online/LLM-Driven)') + '\n'
                    + '\u00a7eLLM 引擎: \u00a77' + providerInfo + '\n'
                    + '\u00a7e切换指令: \u00a7f/cchat offline <on|off>\n'
                    + '\u00a76==============================================');
                return 1;
            }));

        event.register(
            commands.literal('cchat')
                .then(offlineNode)
        );
    });

    global.cchatOfflineMode = {
        isOffline: isOfflineMode,
        setOffline: setOfflineMode
    };
})();
