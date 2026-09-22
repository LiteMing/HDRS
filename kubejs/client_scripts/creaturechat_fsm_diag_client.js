// SPDX-License-Identifier: MIT
// CreatureChat & NPC State Machine Diagnostics - Client Dashboard (LDLib)
// Visualizes active NPC state machines, phases, targets, and faults.

(function () {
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
    var Component = null;

    function argb(value) {
        var unsigned = value >>> 0;
        return unsigned > 0x7FFFFFFF ? unsigned - 0x100000000 : unsigned;
    }

    function initLDLib() {
        if (ModularUI) return true;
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
            Component = Java.loadClass('net.minecraft.network.chat.Component');
            console.info('[CChatDiag] LDLib classes successfully initialized.');
            return true;
        } catch (e) {
            console.error('[CChatDiag] Failed to load LDLib classes: ' + e);
            return false;
        }
    }

    var cachedData = { serverTick: 0, tasks: [] };
    var dashboardPending = false;

    function label(x, y, text) {
        var widget = new LabelWidget();
        widget.setSelfPosition(x, y);
        widget.setText(String(text));
        return widget;
    }

    function openMonitoringDashboard() {
        if (!initLDLib()) return;

        var mc = Minecraft.getInstance();
        if (!mc || !mc.player) return;

        try {
            var width = 440;
            var height = 280;

            // 1. 创建 ModularUI 根容器，背景为暗灰毛玻璃带蓝灰细边框
            var ui = new ModularUI(width, height, IUIHolder.EMPTY, mc.player);
            var bgTexture = new GuiTextureGroup([
                new ColorRectTexture(argb(0xF0181A20)),                // 深色半透明底
                new ColorBorderTexture(1, argb(0xFF3D4451))            // 优雅蓝灰边框
            ]);
            ui.background(bgTexture);

            var main = ui.mainGroup;

            // 2. 顶部标题栏
            var titleLabel = label(12, 10, '§l§6CChat §f状态机与实体监测看板');
            titleLabel.setDropShadow(true);
            main.addWidget(titleLabel);

            var countText = '活动状态机: §e' + cachedData.tasks.length + '§r | 游戏Tick: §7' + cachedData.serverTick;
            var subLabel = label(12, 24, countText);
            main.addWidget(subLabel);

            // 刷新按钮 (Refresh Button)
            var refreshBtn = new ButtonWidget(width - 78, 10, 66, 20, function (clickData) {
                if (Client.player) {
                    Client.player.sendData('cchat:request_fsm_diag', {});
                }
            });
            refreshBtn.setButtonTexture(new GuiTextureGroup([
                new ColorRectTexture(argb(0xFF2B303C)),
                new ColorBorderTexture(1, argb(0xFF4F5B66)),
                new TextTexture('§f⟳ 刷新', argb(0xFFFFFFFF))
            ]));
            refreshBtn.setHoverTexture(new GuiTextureGroup([
                new ColorRectTexture(argb(0xFF3E4452)),
                new ColorBorderTexture(1, argb(0xFF61AFEF)),
                new TextTexture('§b⟳ 刷新', argb(0xFFFFFFFF))
            ]));
            main.addWidget(refreshBtn);

            // 3. 状态机卡片滚动容器 (Scrollable list)
            var listHeight = height - 52;
            var scrollGroup = new DraggableScrollableWidgetGroup(10, 42, width - 20, listHeight);
            scrollGroup.setBackground(new ColorRectTexture(argb(0x400F1117)));
            scrollGroup.setScrollable(true);
            scrollGroup.setDraggable(true);

            var tasks = cachedData.tasks || [];
            if (tasks.length === 0) {
                var emptyLabel = label(130, Math.floor(listHeight / 2) - 10, '§7当前范围内无运行中的 NPC 状态机。');
                scrollGroup.addWidget(emptyLabel);
            } else {
                var cardY = 4;
                var cardWidth = width - 36;
                var cardHeight = 56;

                for (var i = 0; i < tasks.length; i++) {
                    var task = tasks[i];
                    var isFailed = task.error && task.error !== 'NONE';
                    var isRunning = task.phase && task.phase !== 'idle' && !isFailed;
                    var isStuck = !!task.stuck;

                    var card = new WidgetGroup(4, cardY, cardWidth, cardHeight);
                    var borderColor = isFailed ? argb(0xFFE06C75) : (isStuck ? argb(0xFFE5C07B) : (isRunning ? argb(0xFF98C379) : argb(0xFF5C6370)));

                    card.setBackground(new GuiTextureGroup([
                        new ColorRectTexture(argb(0x9021252B)),
                        new ColorBorderTexture(1, borderColor)
                    ]));

                    // 状态徽章
                    var badge = isFailed ? '§c[故障]' : (isStuck ? '§6[卡滞]' : (isRunning ? '§a[运行中]' : '§7[就绪]'));
                    var title = badge + ' §f' + task.name + ' §7- §b' + task.domain;
                    var lTitle = label(6, 6, title);
                    lTitle.setDropShadow(true);
                    card.addWidget(lTitle);

                    // 详情行 1
                    var line1 = '阶段: §e' + task.phase + '§r (§7' + task.label + '§r) | 手持: §f' + task.held + '§r | 目标: §f' + task.target;
                    card.addWidget(label(6, 22, line1));

                    // 详情行 2
                    var line2 = '入座: ' + (task.seated ? '§a是' : '§7否') +
                                ' | 兜底: ' + (task.fallback ? '§6启用' : '§7否') +
                                ' | 倒计时: §f' + task.tickLeft + 't';
                    if (isFailed) {
                        line2 += ' | §c错误: ' + task.error;
                    }
                    card.addWidget(label(6, 38, line2));

                    scrollGroup.addWidget(card);
                    cardY += cardHeight + 4;
                }
            }

            main.addWidget(scrollGroup);

            // 4. 绑定 GUI 上下文并初始化整个控件树，再交给 Minecraft 显示。
            // Without this, widgets keep a null ModularUI reference and LDLib
            // crashes on the first mouse drag/click.
            ui.initWidgets();
            mc.setScreen(new ModularUIGuiContainer(ui, 0));
            console.info('[CChatDiag] LDLib dashboard opened.');
        } catch (err) {
            console.error('[CChatDiag] Error opening dashboard UI: ' + err);
        }
    }

    // 接收服务端诊断数据包
    if (typeof NetworkEvents !== 'undefined' && NetworkEvents.dataReceived) {
        NetworkEvents.dataReceived('cchat:fsm_diag_data', function (event) {
            if (!event) return;
            console.info('[CChatDiag] Received FSM diagnostic data.');
            try {
                var raw = null;
                var data = null;
                try { data = event.getData(); } catch (ignoredData) {}
                if (!data && event.data) data = event.data;
                if (data) {
                    try { raw = data.getString('json'); } catch (ignored) {}
                    if (!raw) raw = data.json;
                }
                if (raw) {
                    cachedData = JSON.parse(String(raw));
                } else if (data && data.tasks) {
                    cachedData = data;
                }
            } catch (parseErr) {
                console.warn('[CChatDiag] Failed to parse fsm_diag_data: ' + parseErr);
            }

            if (Client.player) {
                dashboardPending = true;
                console.info('[CChatDiag] Dashboard queued for client tick.');
            }
        });
    }

    ClientEvents.tick(function (event) {
        if (!dashboardPending) return;
        var player = event && event.player ? event.player : Client.player;
        if (!player) return;
        dashboardPending = false;
        console.info('[CChatDiag] Opening dashboard from client tick.');
        openMonitoringDashboard();
    });

    // 导出到全局供调试
    if (typeof global !== 'undefined') {
        global.openFsmDashboard = function () {
            if (Client.player) {
                dashboardPending = true;
            }
        };
    }
})();
