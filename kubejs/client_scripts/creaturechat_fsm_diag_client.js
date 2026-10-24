// SPDX-License-Identifier: MIT
// CreatureChat & NPC State Machine Diagnostics - Client Dashboard (LDLib)
// Visualizes active NPC state machines, phases, targets, and faults.

(function () {
    // AUI pages can replace shared console; retain the native KubeJS logger.
    const diagConsole = (typeof console !== 'undefined' && console) ? console : {
        info: function () {},
        warn: function () {},
        error: function () {}
    };
    var ModularUI = null;
    var ModularUIGuiContainer = null;
    var WidgetGroup = null;
    var DraggableScrollableWidgetGroup = null;
    var LabelWidget = null;
    var ButtonWidget = null;
    var ColorRectTexture = null;
    var ColorBorderTexture = null;
    var GuiTextureGroup = null;
    var TextTexture = null;
    var IUIHolder = null;
    var Minecraft = null;
    var TextBoxWidget = null;
    var ArrayList = null;
    var ldlibReady = false;

    function argb(value) {
        var unsigned = value >>> 0;
        return unsigned > 0x7FFFFFFF ? unsigned - 0x100000000 : unsigned;
    }

    function initLDLib() {
        if (ldlibReady) return true;
        try {
            ModularUI = Java.loadClass('com.lowdragmc.lowdraglib.gui.modular.ModularUI');
            ModularUIGuiContainer = Java.loadClass('com.lowdragmc.lowdraglib.gui.modular.ModularUIGuiContainer');
            WidgetGroup = Java.loadClass('com.lowdragmc.lowdraglib.gui.widget.WidgetGroup');
            DraggableScrollableWidgetGroup = Java.loadClass('com.lowdragmc.lowdraglib.gui.widget.DraggableScrollableWidgetGroup');
            LabelWidget = Java.loadClass('com.lowdragmc.lowdraglib.gui.widget.LabelWidget');
            ButtonWidget = Java.loadClass('com.lowdragmc.lowdraglib.gui.widget.ButtonWidget');
            ColorRectTexture = Java.loadClass('com.lowdragmc.lowdraglib.gui.texture.ColorRectTexture');
            ColorBorderTexture = Java.loadClass('com.lowdragmc.lowdraglib.gui.texture.ColorBorderTexture');
            GuiTextureGroup = Java.loadClass('com.lowdragmc.lowdraglib.gui.texture.GuiTextureGroup');
            TextTexture = Java.loadClass('com.lowdragmc.lowdraglib.gui.texture.TextTexture');
            IUIHolder = Java.loadClass('com.lowdragmc.lowdraglib.gui.modular.IUIHolder');
            Minecraft = Java.loadClass('net.minecraft.client.Minecraft');
            TextBoxWidget = Java.loadClass('com.lowdragmc.lowdraglib.gui.widget.TextBoxWidget');
            ArrayList = Java.loadClass('java.util.ArrayList');
            ldlibReady = true;
            diagConsole.info('[CChatDiag] LDLib classes successfully initialized.');
            return true;
        } catch (e) {
            diagConsole.error('[CChatDiag] Failed to load LDLib classes: ' + e);
            return false;
        }
    }


    var cachedData = { serverTick: 0, tasks: [], lines: [], view: 'overview', uuid: '' };
    var dashboardPending = false;
    var dashboardScreen = null;
    var dashboardScrollWidget = null;
    var folderOffsets = {};
    var renderedFolderKey = '';
    var activeFolder = 'status';
    var selectedReportView = 'feed';
    var dashboardFrozen = false;
    var dashboardFrozenData = null;
    var dashboardRefreshTicks = 0;
    var distanceLabels = [];
    var pendingRequest = null;
    var requestInFlight = null;
    var requestSerial = 0;
    var timedOutRequestId = '';

    function cloneData(data) {
        try { return JSON.parse(JSON.stringify(data)); }
        catch (error) { return data; }
    }

    function dashboardData() {
        return dashboardFrozen && dashboardFrozenData ? dashboardFrozenData : cachedData;
    }

    function label(x, y, text) {
        var widget = new LabelWidget();
        widget.setSelfPosition(x, y);
        widget.setText(String(text));
        return widget;
    }

    function textBox(x, y, width, lines) {
        var content = new ArrayList();
        for (var i = 0; i < lines.length; i++) {
            // 转义 % 为 %%，防止 LDLib TextBoxWidget.calculate() -> LocalizationUtils.format() 触发 String.format 报 Format error
            var lineStr = String(lines[i]).replace(/%/g, '%%');
            content.add(lineStr);
        }
        var widget = new TextBoxWidget();
        widget.setClientSideWidget();
        widget.setSelfPosition(x, y);
        widget.setSize(width, 0);
        widget.setFontColor(argb(0xFFFFFFFF));
        widget.setSpace(3);
        widget.setContent(content);
        return widget;
    }

    function button(x, y, width, text, callback, tone) {
        var widget = new ButtonWidget(x, y, width, 18, callback);
        var normal = tone === 'danger' ? 0xFF4A252B : (tone === 'force' ? 0xFF3B3030 : 0xFF2B303C);
        var hover = tone === 'danger' ? 0xFF6A3038 : (tone === 'force' ? 0xFF594238 : 0xFF3E4452);
        var border = tone === 'danger' ? 0xFFE06C75 : (tone === 'force' ? 0xFFE5C07B : 0xFF4F5B66);
        var hoverBorder = tone === 'danger' ? 0xFFFF8A93 : (tone === 'force' ? 0xFFFFD28A : 0xFF61AFEF);
        var textColor = tone === 'danger' ? '§c' + text : (tone === 'force' ? '§e' + text : '§f' + text);
        // This screen has no server-side LDLib container. Only our KubeJS
        // request is sent; suppress LDLib's default container click packet.
        widget.setClientSideWidget();
        widget.setButtonTexture(new GuiTextureGroup([
            new ColorRectTexture(argb(normal)),
            new ColorBorderTexture(1, argb(border)),
            new TextTexture(textColor, argb(0xFFFFFFFF))
        ]));
        widget.setHoverTexture(new GuiTextureGroup([
            new ColorRectTexture(argb(hover)),
            new ColorBorderTexture(1, argb(hoverBorder)),
            new TextTexture(textColor, argb(0xFFFFFFFF))
        ]));
        return widget;
    }

    function requestReport(view, uuid) {
        if (view === 'feed' || view === 'status' || view === 'motion') selectedReportView = view;
        // Manual queries and automatic samples share the same 20 client-tick
        // cadence. Resetting here prevents a manual query from being followed
        // immediately by an automatic one while its response is arriving.
        dashboardRefreshTicks = 0;
        var requestId = String(++requestSerial) + '-' + String(Date.now());
        requestInFlight = { id: requestId, age: 0, view: view, uuid: uuid || '' };
        pendingRequest = { channel: 'cchat:request_fsm_diag', data: { view: view, uuid: uuid || '', request_id: requestId } };
    }

    function requestYsmAction(action, uuid, model, preset) {
        if (dashboardFrozen) return;
        pendingRequest = {
            channel: 'cchat:ysm_action',
            data: {
                action: action,
                uuid: uuid || '',
                model: model || '',
                preset: preset || ''
            }
        };
    }

    function folderView(data) {
        if (!data.uuid) return 'overview';
        return activeFolder === 'status' ? selectedReportView : activeFolder;
    }

    function rememberScroll() {
        if (!dashboardScrollWidget || !renderedFolderKey) return;
        try { folderOffsets[renderedFolderKey] = dashboardScrollWidget.getScrollYOffset(); }
        catch (error) {}
    }

    function selectFolder(folder) {
        rememberScroll();
        activeFolder = folder;
        dashboardPending = true;
        if (!dashboardFrozen) requestReport(folderView(dashboardData()), dashboardData().uuid);
    }

    function requestLocationAction(action, data, id, name) {
        if (dashboardFrozen) return;
        pendingRequest = {
            channel: 'cchat:location_action',
            data: { action: action, uuid: data.uuid, id: id || '', name: name || '' }
        };
    }

    function addDistance(group, x, y, uuid, prefix) {
        var widget = label(x, y, prefix + '§7未加载');
        group.addWidget(widget);
        distanceLabels.push({ widget: widget, uuid: String(uuid), prefix: prefix, last: '' });
    }

    function actionButton(x, y, width, action, text, uuid, tone) {
        return button(x, y, width, text, function () {
            if (dashboardFrozen) return;
            if (action === 'feed' || action === 'status' || action === 'motion') {
                requestReport(action, uuid);
            } else {
                pendingRequest = { channel: 'cchat:reimu_debug_action', data: { action: action, uuid: uuid } };
            }
        }, tone);
    }

    function addActionGrid(group, y, cardWidth, actions, uuid, tone) {
        var columns = Math.max(1, Math.floor(cardWidth / 74));
        var cellWidth = Math.floor(cardWidth / columns);
        for (var i = 0; i < actions.length; i++) {
            group.addWidget(actionButton(
                4 + (i % columns) * cellWidth,
                y + Math.floor(i / columns) * 22,
                cellWidth - 4,
                actions[i][0], actions[i][1], uuid, actions[i][2] || tone
            ));
        }
        return y + Math.ceil(actions.length / columns) * 22;
    }

    function renderYsm(scroll, y, cardWidth, data) {
        scroll.addWidget(label(6, y, '§dYH 模型表现'));
        y += 16;
        var ysm = data.ysm;
        if (!ysm.available) {
            scroll.addWidget(label(6, y, '§7YSM 表现不可用: §f' + (ysm.reason || 'unknown')));
            y += 18;
        } else {
            var animationText = ysm.animation ? ysm.animation : '无显式动画';
            var remainingText = ysm.animationTicksRemaining === -1 ? '持续' : (ysm.animationTicksRemaining + 't');
            var parameterLines = [];
            for (var pi = 0; pi < (ysm.parameters || []).length; pi++) {
                var param = ysm.parameters[pi];
                parameterLines.push('§7' + param.name + '§f = ' + param.value + ' §8(' + (param.remaining === -1 ? '持续' : param.remaining + 't') + ')');
            }
            var ysmLines = [
                '模型: §b' + (ysm.modelId || '未知'),
                '动画: §e' + animationText + ' §7| 剩余: §f' + remainingText,
                '参数: §f' + ((ysm.parameters || []).length || 0)
            ];
            for (var pli = 0; pli < parameterLines.length && pli < 8; pli++) ysmLines.push(parameterLines[pli]);
            var ysmInfo = textBox(6, y, cardWidth - 12, ysmLines);
            scroll.addWidget(ysmInfo);
            y += ysmInfo.getSize().height + 6;
            var presetButtonRows = [];
            for (var pidx = 0; pidx < (ysm.presets || []).length; pidx++) {
                var presetEntry = ysm.presets[pidx];
                presetButtonRows.push([presetEntry.id, presetEntry]);
            }
            if (presetButtonRows.length) {
                scroll.addWidget(label(6, y, '§d可用 preset（点击应用）'));
                y += 16;
                var presetColumns = Math.max(1, Math.floor(cardWidth / 120));
                var presetWidth = Math.floor(cardWidth / presetColumns);
                for (var pbi = 0; pbi < presetButtonRows.length; pbi++) {
                    (function (entry, entryIndex) {
                        var displayId = String(entry.id);
                        if (displayId.length > 18) displayId = displayId.substring(0, 17) + '…';
                        var description = entry.description ? ' §7' + entry.description : '';
                        var labelText = displayId + (entry.ticks ? ' §8' + entry.ticks + 't' : '');
                        var presetButton = button(
                            4 + (entryIndex % presetColumns) * presetWidth,
                            y + Math.floor(entryIndex / presetColumns) * 22,
                            presetWidth - 4,
                            labelText,
                            function () { requestYsmAction('apply', data.uuid, ysm.modelId, entry.id); },
                            'query'
                        );
                        scroll.addWidget(presetButton);
                    })(presetButtonRows[pbi][1], pbi);
                }
                y += Math.ceil(presetButtonRows.length / presetColumns) * 22 + 4;
            } else {
                scroll.addWidget(label(6, y, '§7当前模型没有已注册 preset。'));
                y += 18;
            }
            scroll.addWidget(button(6, y, Math.min(150, cardWidth - 8), '清除 YSM 表现', function () {
                requestYsmAction('clear', data.uuid, ysm.modelId, '');
            }, 'danger'));
            y += 24;
        }
        return y;
    }

    function renderLocations(scroll, y, cardWidth, data) {
        var locations = data.locations;
        if (!data.uuid || !locations || !locations.available) {
            var hint = textBox(6, y, cardWidth - 12, [data.uuid
                ? '§7' + (locations && locations.reason || '位置数据尚未就绪，请稍候或重新打开面板。')
                : '§7请先在“状态与控制”页选择灵梦，或 Shift + 右键灵梦。']);
            scroll.addWidget(hint);
            return y + hint.getSize().height + 8;
        }
        var intro = textBox(6, y, cardWidth - 12, [
            '§b当前地点绑定 §7(' + locations.entries.length + ')',
            '§7解除后暂停该地点的自动绑定；下方可恢复自动发现。'
        ]);
        scroll.addWidget(intro);
        y += intro.getSize().height + 8;

        function row(lines, caption, callback, tone) {
            var info = textBox(6, y, cardWidth - (callback ? 96 : 12), lines);
            scroll.addWidget(info);
            if (callback) scroll.addWidget(button(cardWidth - 80, y, 76, caption, callback, tone));
            y += Math.max(18, info.getSize().height) + 12;
        }
        function position(place) {
            return '§7' + place.dimension + ' §f' + Math.floor(place.x) + ', ' + Math.floor(place.y) + ', ' + Math.floor(place.z);
        }
        if (locations.home) {
            row(['§6家：§f' + locations.home.name, position(locations.home)], '解除家绑定', function () {
                requestLocationAction('unbind_home', data, '', locations.home.name);
            }, 'danger');
        } else {
            row(['§7家：未绑定']);
        }
        for (var i = 0; i < locations.entries.length; i++) {
            (function (entry) {
                var lines = ['§f' + entry.name, position(entry)];
                if (entry.blocked) lines.push('§7' + entry.blocked);
                row(lines, '解除绑定', entry.blocked ? null : function () {
                    requestLocationAction('unbind', data, entry.id, entry.name);
                }, 'danger');
            })(locations.entries[i]);
        }
        if (locations.disabled.length) {
            scroll.addWidget(label(6, y, '§e已暂停自动绑定'));
            y += 18;
            for (var di = 0; di < locations.disabled.length; di++) {
                (function (name) {
                    row(['§7' + name], '恢复自动发现', function () {
                        requestLocationAction('resume', data, '', name);
                    }, 'query');
                })(locations.disabled[di]);
            }
        }
        return y;
    }

    function openMonitoringDashboard() {
        if (!initLDLib()) return;
        var mc = Minecraft.getInstance();
        if (!mc || !mc.player) return;
        try {
            var width = Math.min(480, mc.getWindow().getGuiScaledWidth() - 16);
            var height = Math.min(320, mc.getWindow().getGuiScaledHeight() - 16);
            var ui = new ModularUI(width, height, IUIHolder.EMPTY, mc.player);
            ui.background(new GuiTextureGroup([
                new ColorRectTexture(argb(0xF0181A20)),
                new ColorBorderTexture(1, argb(0xFF3D4451))
            ]));
            var main = ui.mainGroup;
            rememberScroll();
            var data = dashboardData();
            renderedFolderKey = (data.uuid || 'overview') + '|' + activeFolder;
            var restoreScroll = folderOffsets[renderedFolderKey] || 0;
            data.ysm = data.ysm || { available: false, reason: 'no_target_selected', modelId: '', animation: '', animationTicksRemaining: 0, parameters: [], presets: [] };
            distanceLabels = [];
            main.addWidget(label(12, 10, '§6CChat §f' + (data.uuid ? '灵梦 · ' + (activeFolder === 'locations' ? '位置绑定' : activeFolder === 'ysm' ? 'YSM 表现' : '状态与控制') : '状态机监测')));
            main.addWidget(label(12, 24, '状态机: §e' + data.tasks.length + '§r | 采样 Tick: §7' + data.serverTick + (dashboardFrozen ? ' §c[已冻结]' : '')));
            if (data.uuid) {
                addDistance(main, 12, 38, data.uuid, '博丽灵梦 · 客户端距离: §b');
            } else {
                main.addWidget(label(12, 38, dashboardFrozen ? '§7距离仍实时更新 · 当前内容为冻结快照' : '§7距离每客户端 tick 更新 · 状态每秒自动刷新'));
            }
            main.addWidget(button(width - 96, 10, 84, dashboardFrozen ? '解冻' : '冻结', function () {
                if (dashboardFrozen) {
                    dashboardFrozen = false;
                    dashboardFrozenData = null;
                    requestReport(folderView(data), data.uuid);
                } else {
                    dashboardFrozen = true;
                    dashboardFrozenData = cloneData(data);
                }
                dashboardPending = true;
            }));

            var folders = [['status', '状态与控制'], ['locations', '位置绑定'], ['ysm', 'YSM 表现']];
            var folderWidth = Math.floor((width - 24) / folders.length);
            for (var fi = 0; fi < folders.length; fi++) {
                (function (entry, index) {
                    main.addWidget(button(12 + index * folderWidth, 54, folderWidth - 4,
                        (activeFolder === entry[0] ? '▸ ' : '') + entry[1],
                        function () { selectFolder(entry[0]); }, activeFolder === entry[0] ? 'force' : 'query'));
                })(folders[fi], fi);
            }
            var scroll = new DraggableScrollableWidgetGroup(10, 78, width - 20, height - 88);
            scroll.setBackground(new ColorRectTexture(argb(0x400F1117)));
            scroll.setScrollable(true);
            scroll.setDraggable(false);
            scroll.setYScrollBarWidth(4);
            dashboardScrollWidget = scroll;
            var cardWidth = width - 36;
            var y = 4;
            if (dashboardFrozen) {
                scroll.addWidget(label(6, y, '§7冻结快照 · 解冻后可查询和操作'));
                y += 18;
            }

            if (activeFolder === 'status' && data.uuid) {
                scroll.addWidget(label(6, y, '§e强制状态机'));
                y += 16;
                y = addActionGrid(scroll, y, cardWidth, [
                    ['cook', '触发下厨'], ['meal', '背包用餐'], ['sweep', '触发打扫'],
                    ['rest', '触发休息'], ['stroll', '恢复漫步'], ['adventure', '外出/归来']
                ], data.uuid, 'force') + 8;
                scroll.addWidget(label(6, y, '§c控制与清除'));
                y += 16;
                y = addActionGrid(scroll, y, cardWidth, [
                    ['stop', '原地站定', 'force'], ['reset', '重置状态机', 'danger']
                ], data.uuid, 'danger') + 6;

                scroll.addWidget(label(6, y, '§b查询状态'));
                y += 16;
                y = addActionGrid(scroll, y, cardWidth, [
                    ['feed', '作息与投喂'], ['status', '详细状态'], ['motion', '移动诊断'],
                ], data.uuid, 'query') + 8;
            }

            if (activeFolder === 'ysm') y = renderYsm(scroll, y, cardWidth, data);
            if (activeFolder === 'locations') y = renderLocations(scroll, y, cardWidth, data);

            if (activeFolder === 'status' && data.speech) {
                var speech = data.speech;
                var speechLines = ['自主发言: ' + speech.blocker,
                    'Urge: ' + (speech.urge == null ? '—' : speech.urge) + ' / ' + (speech.threshold == null ? '—' : speech.threshold) +
                    ' | 上限: ' + (speech.cap == null ? '—' : speech.cap)];
                if (speech.decision) speechLines.push('最近决策: ' + speech.decision);
                if (speech.error) speechLines.push('查询错误: ' + speech.error);
                if (speech.controls) {
                    speechLines.push('基础积累倍率: ' + speech.accumulationMultiplier + ' | 临时倍率: ' + speech.controls.multiplier +
                        ' | 自主准入: ' + (speech.controls.paused ? '暂停' : '开放'));
                    speech.controls.leases.forEach(function (lease) {
                        speechLines.push(lease.owner + ' | 倍率 ' + lease.multiplier + ' | 冻结来源 ' + lease.frozenPaths.join(', ') +
                            ' | 到期 tick ' + lease.expiresTick);
                    });
                }
                if (speech.pulse) speechLines.push('事件脉冲: ' + (speech.pulse.enabled ? '启用' : '沿用旧策略') +
                    ' | 首发 ' + speech.pulse.firstMultiplier + ' | 重复 ' + speech.pulse.repeatMultiplier +
                    ' | 下限 ' + speech.pulse.minimumMultiplier + ' | 恢复 ' + speech.pulse.recoveryTicks +
                    ' tick | 新鲜度 ' + speech.pulse.freshTicks + ' tick');
                var speechBox = textBox(6, y, cardWidth - 12, speechLines);
                scroll.addWidget(speechBox);
                y += speechBox.getSize().height + 12;
            }

            var reportMatches = activeFolder === 'status'
                ? data.view !== 'ysm' && data.view !== 'locations' : data.view === activeFolder;
            if (reportMatches && data.lines.length) {
                var report = textBox(10, y + 4, cardWidth - 12, data.lines);
                scroll.addWidget(report);
                y += report.getSize().height + 12;
            }

            for (var i = 0; activeFolder === 'status' && i < data.tasks.length; i++) {
                var task = data.tasks[i];
                var failed = task.error && task.error !== 'NONE';
                var running = task.phase && task.phase !== 'idle';
                var badge = failed ? '§c[故障]' : (task.stuck ? '§6[卡滞]' : (running ? '§a[运行中]' : '§7[就绪]'));
                var details = textBox(6, 22, cardWidth - 12, [
                    '阶段: §e' + task.phase + '§r (' + task.label + ') | 手持: ' + task.held + ' | 目标: ' + task.target,
                    '入座: ' + (task.seated ? '是' : '否') + ' | 兜底: ' + (task.fallback ? '启用' : '否') +
                        ' | 倒计时: ' + task.tickLeft + 't' + (failed ? ' | §c错误: ' + task.error : '')
                ]);
                var cardHeight = 42 + details.getSize().height;
                var card = new WidgetGroup(4, y, cardWidth, cardHeight);
                card.setBackground(new GuiTextureGroup([
                    new ColorRectTexture(argb(0x9021252B)),
                    new ColorBorderTexture(1, argb(failed ? 0xFFE06C75 : 0xFF5C6370))
                ]));
                card.addWidget(label(6, 6, badge + ' §f' + task.name + ' §7- ' + task.domain));
                card.addWidget(details);
                addDistance(card, 6, cardHeight - 14, task.uuid, '客户端距离: §b');
                if (!data.uuid) {
                    (function (uuid) {
                        card.addWidget(button(cardWidth - 76, cardHeight - 20, 70, '查看 / 操作', function () {
                            if (dashboardFrozen) return;
                            activeFolder = 'status';
                            requestReport('feed', uuid);
                        }));
                    })(task.uuid);
                }
                scroll.addWidget(card);
                y += cardHeight + 4;
            }
            if (activeFolder === 'status' && !data.tasks.length && !data.lines.length) {
                scroll.addWidget(label(10, y + 12, '§7当前没有运行中的 NPC 状态机。'));
            }
            scroll.computeMax();
            scroll.setScrollYOffset(restoreScroll);
            main.addWidget(scroll);
            // Attach GUI context before any mouse event can reach a widget.
            ui.initWidgets();
            dashboardScreen = new ModularUIGuiContainer(ui, 0);
            mc.setScreen(dashboardScreen);
        } catch (error) {
            dashboardScreen = null;
            dashboardScrollWidget = null;
            distanceLabels = [];
            diagConsole.error('[CChatDiag] Error opening dashboard UI: ' + error);
        }
    }

    NetworkEvents.dataReceived('cchat:fsm_diag_data', function (event) {
        try {
            var data = JSON.parse(String(event.getData().getString('json')));
            var responseRequestId = String(data.request_id || '');
            if (requestInFlight && responseRequestId !== requestInFlight.id) return;
            if (!requestInFlight && responseRequestId && responseRequestId === timedOutRequestId) return;
            data.tasks = data.tasks || [];
            data.lines = data.lines || [];
            data.ysm = data.ysm || { available: false, reason: 'no_target_selected', modelId: '', animation: '', animationTicksRemaining: 0, parameters: [], presets: [] };
            if (!dashboardScreen && !dashboardFrozen) {
                activeFolder = data.view === 'ysm' ? 'ysm' : data.view === 'locations' ? 'locations' : 'status';
                if (data.view === 'feed' || data.view === 'status' || data.view === 'motion') selectedReportView = data.view;
            }
            cachedData = data;
            if (requestInFlight && responseRequestId === requestInFlight.id) requestInFlight = null;
            // A live dashboard is rebuilt from the newest packet. A frozen
            // dashboard keeps its captured snapshot while it is open, but a
            // new packet may still be the user's request to reopen that
            // frozen snapshot after closing the screen.
            if (!dashboardFrozen || !dashboardScreen) dashboardPending = true;
        } catch (error) {
            diagConsole.warn('[CChatDiag] Failed to parse diagnostic data: ' + error);
        }
    });

    function updateDistances(mc) {
        var wanted = {};
        var distances = {};
        for (var i = 0; i < distanceLabels.length; i++) wanted[distanceLabels[i].uuid] = true;
        // One scan for all cards. Never retain entities after unload/world change.
        var iterator = mc.level.entitiesForRendering().iterator();
        while (iterator.hasNext()) {
            var entity = iterator.next();
            var uuid = '';
            try {
                if (typeof entity.getUUID === 'function') uuid = String(entity.getUUID());
                else if (typeof entity.m_20148_ === 'function') uuid = String(entity.m_20148_());
                else if (entity.uuid) uuid = String(entity.uuid);
                else if (typeof entity.getStringUUID === 'function') uuid = String(entity.getStringUUID());
            } catch (eUuid) {}
            if (!wanted[uuid]) continue;
            var dx = Number(entity.getX()) - Number(mc.player.getX());
            var dy = Number(entity.getY()) - Number(mc.player.getY());
            var dz = Number(entity.getZ()) - Number(mc.player.getZ());
            distances[uuid] = Math.sqrt(dx * dx + dy * dy + dz * dz).toFixed(1) + ' m';
        }
        for (var j = 0; j < distanceLabels.length; j++) {
            var entry = distanceLabels[j];
            var value = distances[entry.uuid] || '未加载/不同维度';
            if (entry.last !== value) {
                entry.widget.setText(entry.prefix + value);
                entry.last = value;
            }
        }
    }

    ClientEvents.tick(function () {
        if (!Client.player) {
            dashboardPending = false;
            dashboardScreen = null;
            dashboardScrollWidget = null;
            folderOffsets = {};
            renderedFolderKey = '';
            activeFolder = 'status';
            selectedReportView = 'feed';
            dashboardRefreshTicks = 0;
            dashboardFrozen = false;
            dashboardFrozenData = null;
            distanceLabels = [];
            pendingRequest = null;
            requestInFlight = null;
            return;
        }
        // Send/open after mouse callbacks finish, never replace the screen
        // while LDLib is traversing the previous widget tree.
        if (pendingRequest) {
            var request = pendingRequest;
            pendingRequest = null;
            try { Client.player.sendData(request.channel, request.data); }
            catch (error) {
                requestInFlight = null;
                diagConsole.error('[CChatDiag] Failed to send diagnostic request: ' + error);
            }
        }
        if (requestInFlight) {
            requestInFlight.age++;
            if (requestInFlight.age > 40) {
                var timedOut = requestInFlight;
                requestInFlight = null;
                timedOutRequestId = timedOut.id;
                cachedData = {
                    serverTick: cachedData.serverTick || 0,
                    tasks: cachedData.tasks || [],
                    lines: ['§c诊断请求超时: ' + timedOut.view + '（服务端未返回数据）'],
                    view: timedOut.view,
                    uuid: timedOut.uuid,
                    ysm: cachedData.ysm
                };
                dashboardPending = true;
                diagConsole.warn('[CChatDiag] Diagnostic request timed out: ' + timedOut.id);
            }
        }
        if (dashboardPending) {
            dashboardPending = false;
            openMonitoringDashboard();
        }
        if (!dashboardScreen || !Minecraft) return;
        var mc = Minecraft.getInstance();
        if (!mc.screen || !mc.screen.equals(dashboardScreen) || !mc.level) {
            rememberScroll();
            dashboardScreen = null;
            distanceLabels = [];
            return;
        }
        if (!dashboardFrozen) dashboardRefreshTicks++;
        if (!dashboardFrozen && dashboardRefreshTicks >= 20 && !pendingRequest) {
            var live = dashboardData();
            requestReport(folderView(live), live.uuid);
        }
        try { updateDistances(mc); } catch (error) {
            // Avoid flooding the client log every tick if a mapping changes.
            distanceLabels = [];
            diagConsole.warn('[CChatDiag] 客户端距离更新失败: ' + error);
        }
    });

    global.openFsmDashboard = function () {
        if (Client.player) dashboardPending = true;
    };
})();
