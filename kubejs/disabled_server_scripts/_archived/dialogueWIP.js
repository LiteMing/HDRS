global.dialogues = {
    1001: [
        ["使用任务书左键以跳过对话", "", "", "m"], // 提示文本
        ["是赛钱箱嗡嗡作响的轰鸣！这个世界也有参拜客吗？", "reimu_happy3.png", "？？？？", "r"],
        ["请问你是？", "player.png", "$player", "l"],
        ["嗯，博丽灵梦...？", "reimu_normal1.png", "博丽灵梦", "r"],
        ["诶！！！没想到这个古怪的方块世界居然还有能正常沟通的生物？", "reimu_scared.png", "博丽灵梦", "r"],
        ["不过，我还想问你是谁呢？那些方块大鼻子土著只会“嗯”“哼”...", "reimu_interest.png", "博丽灵梦", "r"],
        {next:1002}
    ],
    1002: [
        ["请选择一个选项：", "", "", "m"], // 提示文本
        ["请选择一个选项：", "", "", "m"], // 提示文本
        {
            options: [ // 选项部分
                { text: "如实告知", next: 1003 }, // 选项1，跳转到对话ID 1003
                { text: "逗一逗她", next: 1004 }, // 选项2，跳转到对话ID 1004
            ]
        }
    ],
    1003: [
        ["我算是这个方块世界的创造者吧（虽然只是点击了创建世界），我以前也创建过这样的世界，但是奇怪的是，这个世界似乎不太一样，我感受到了自己创造能力的紊乱，好像我也回不去我原来的世界了...", "player.png", "$player", "l"], // 选项1的对话内容
        ["哈啊？！你都在说些什么，创造世界...", "reimu_scared1.png", "博丽灵梦", "r"],
        ["这种程度只有魔神和什么地狱女神才能做到吧？什么叫你的“创造能力”？", "reimu_scared1.png", "博丽灵梦", "r"],
        ["额，就是“指令”，不对，是“作弊模式”，嗯？也不对？", "player.png", "$player", "l"],
        ["你先组织好自己的语言吧。", "reimu_unhappy.png", "博丽灵梦", "r"],
        ["...最终也没能完全说清楚情况...", "", "", "m"],
        ["......", "", "", "m"],
        ["总之，我是来自于一个叫“幻想乡”的巫女，你是来自世界之外的“创造者”对吧。", "reimu_scared1.png", "博丽灵梦", "r"],
        ["既然是创造者，有没有什么办法把我和神社送回去呢？那边还需要我维持博丽大结界，收参拜客香火呢！", "reimu_scared1.png", "博丽灵梦", "r"],
        ["可是...我的创造能力不知为何在最开始就丢失了，而且我好像本来也没办法让你回去吧？", "player.png", "$player", "l"],
        ["更奇怪的是我拿到一本“任务书”，上面似乎提示我完成关卡可以恢复我的能力什么的？但我根本不知道这是什么。", "player.png", "$player", "l"],
        ["没办法让我直接回去的吗？可恶啊，这个奇怪的世界把我也变成方块的样子了，更可恶的是，我的神社里塞满食物我却不能吃饭！？", "reimu_scared.png", "博丽灵梦", "r"],
        ["（双手不能拿东西，只能散步或者打架。要是有人喂我就好了，不然在这个世界多呆一会儿也没什么，等紫老太婆找过来再说。）", "reimu_sad1.png", "博丽灵梦", "r"],
        ["对了，我会一招“梦想亚空穴”，也许能够让你穿梭回去你原来的世界呢？可惜我现在肚子饿了而灵力不足...", "reimu_normal.png", "博丽灵梦", "r"],
        ["哼哼~如果你喂我吃东西的话也许我会答应帮你回去哦？甚至我也可以教你几招~", "reimu_interest.png", "博丽灵梦", "r"],
        {next:1005}
    ],
    1004: [
        ["嗯？哼~（模仿村民音）", "player.png", "$player", "l"], // 选项2的对话内容
        ["不要装傻！！", "reimub_angry.png", "博丽灵梦", "r"],
        ["好吧，不开玩笑了", "player.png", "$player", "l"],
        {next:1003}
    ],
    1005: [
        ["请选择一个选项：", "", "", "m"], // 提示文本
        ["请选择一个选项：", "", "", "m"], // 提示文本
        {
            options: [ // 选项部分
                { text: "好哇，我经常帮助一些俏佳人", next: 1006 }, // 选项1，跳转到对话ID 1006
                { text: "搭嘎口头哇路~但是我拒绝", next: 1007 }, // 选项2，跳转到对话ID 1007
            ]
        }
    ],
    1006: [
        ["好嘛，你好像也受到了这个世界的限制了吧，不能自己手动进食吗？", "player.png", "$player", "l"], // 选项2的对话内容
        ["...另外记得把从外面那些聒噪的妖精身上借一点“星点”过来，直觉告诉我那些星点有用", "reimu_unhappy.png", "博丽灵梦", "r"],
        ["(是和“任务”相关，对吗？)", "player.png", "$player", "l"],
        ["......", "", "", "m"],
        ["去神社里给灵梦找吃的吧，拿食物右键以喂食灵梦（推荐开启creaturechat对话框以获得投喂反馈）", "", "", "m"],
        ["获得5种食物以上且在任务线中提交16个星点开启下一部分主线", "", "", "m"],
    ],
    1007: [
        ["但是我拒绝！你看上去不是什么好东西。", "player.png", "$player", "l"], // 选项2的对话内容
        ["嗯？！你才是那个有偷拿我神社里的东西的家伙吧，那或许我可以尝试用直接的方式送你这个坏东西离开这个世界呢...", "reimub_angry1.png", "博丽灵梦", "r"],
        {next:1006}// 调试
    ],
    2000: [
        ["早苗boss战引入文本", "", "", "m"], // 提示文本
        ["...", "reimu_happy3.png", "？？？？", "r"],
        ["已经够了，罪魁祸首就是你吗？", "player.png", "$player", "l"],//嘿，早苗，你到处引发奇迹的日子结束了，把阎魔刀给我~ //如果你想要，就自己来拿，你知道规矩的//那我们速战速决,一了百了//从我们童年开始一直都是这样，不是吗//哼哼
        ["这次的奇迹看来不一般呢，先是这个方块化的世界，接下来还有方块人来当挑战者？", "reimu_normal1.png", "博丽灵梦", "r"],
        ["（奇迹的能力？似乎与我创造能力的失去有关系）你看起来还是一头雾水的样子，不如我们先交换一下情报？", "reimu_scared.png", "博丽灵梦", "r"],
        ["可你看上去并不可信的样子，先接我两招再说！", "reimu_interest.png", "博丽灵梦", "r"],
        {next:2001}
    ],
    3000: [
        ["（发现被限制在垂直平面上）", "", "", "m"],
        ["嘿嘿...这可是特制的星光结界DA☆ZE！", "marisa_confident.png", "雾雨魔理沙", "r"],
        ["现在看你怎么躲过这招！", "marisa_magic.png", "雾雨魔理沙", "r"],
        ["究极火花「Final Spark」！", "marisa_magic.png", "雾雨魔理沙", "r"],
    ],
    3100: [
        ["（经过激烈战斗后）", "", "", "m"],
        ["哈啊...哈啊...你这家伙...", "marisa_tired.png", "雾雨魔理沙", "r"],
        ["居然能跟得上我的速度...", "marisa_interest1.png", "雾雨魔理沙", "r"],
        ["（戴好帽子，骑上扫把）要不要做我的魔法实验助手？", "marisa_grin.png", "雾雨魔理沙", "r"],
        {next:3101} 
    ],
    3101: [
         ["请选择应对方式：", "", "", "m"],
        {
            options: [
                { text: "勉强答应", next: 3103 },
                { text: "趁机敲诈", next: 3104 }
            ]
        }
    ],
    3102: [
        ["（魔理沙气喘吁吁地坐在地上）", "", "", "m"],
        ["你这混蛋...居然用那家伙的东西当盾牌...", "marisa_tired1.png", "雾雨魔理沙", "r"],
        ["不过能承受这种火力...", "marisa_interest2.png", "雾雨魔理沙", "r"],
        ["你该不会和那个巫女有什么关系吧？", "marisa_doubt.png", "雾雨魔理沙", "r"],
        {next:3105}
    ],
    3103: [
        ["先说好，实验事故我可不负责DA☆ZE", "marisa_grin.png", "雾雨魔理沙", "r"],
        ["获得伙伴：问题魔法使", "", "", "m"],
        ["解锁魔法工坊功能", "", "", "m"]
    ],
    3104: [
        ["至少要分我一半研究成果！", "player.png", "$player", "l"],
        ["哦？敢和黑魔法师讨价还价？", "marisa_interest3.png", "雾雨魔理沙", "r"],
        ["（突然微笑）那就用身体来支付报酬吧！", "marisa_grin.png", "雾雨魔理沙", "r"],
        ["被强制签订魔法契约，获得【爆炸抗性】特性", "", "", "m"]
    ],
    3105: [
        ["算是...合作关系？", "player.png", "$player", "l"],
        ["早说啊！那家伙的熟人就是我的熟人～", "marisa_grin1.png", "雾雨魔理沙", "r"],
        ["（小声）不过偷她塞钱箱这事可别告诉她...", "marisa_interest2.png", "雾雨魔理沙", "r"],
        ["解锁特殊交易选项：赃物流通", "", "", "m"]
    ],
    9999: [
        ["没想到这个世界居然也能品尝美食呢...这么一想似乎倒也不着急回去", "reimu_interest.png", "博丽灵梦", "r"],
        ["你应该也不认识那些妖精吧，那些妖精是从哪儿来的，用这些星点进入所谓的“关卡”看看吧！", "reimu_normal.png", "博丽灵梦", "r"],
        ["在任务线历练部分使用星点兑换关卡入场券", "", "", "m"], // 提示文本
        ["DEMO暂时不会放出更多剧情了（很大程度上因为没想好）", "", "", "m"], // 提示文本
        ["敬请期待正式版本", "", "", "m"], // 提示文本
    ],
};
global.dialogues[8888] = [
    ["你好！我是智能助手，有什么可以帮助你的吗？", "ai_portrait.png", "AI助手", "l"],
    {
        options: [
            { text: "询问游戏攻略", next: 1004 },
            { text: "与AI自由对话", type: "llm" },
            { text: "结束对话", next: 0 }
        ]
    }
];
PlayerEvents.tick(event => {
    let player = event.player;
    let level = event.level;
    let dial = player.persistentData.getInt("dialogue"); // 获取当前对话ID
    let dialstage = player.persistentData.getInt("dialoguestage"); // 获取当前对话阶段
    let curstage = dialstage;
    let showOptions = player.persistentData.getBoolean("showOptions"); // 是否显示选项
    let llmMode = player.persistentData.getBoolean("llmMode"); // 是否进入LLM模式
    let llmResponse = player.persistentData.getString("llmResponse"); // LLM响应文本
    let llmDisplayStage = player.persistentData.getInt("llmDisplayStage"); // LLM文本显示阶段

    // 检查对话状态，添加或移除标签
    if (dial != 0) {
        // 如果玩家处于对话中但没有标签，添加标签
        if (!player.tags.contains("indialogue")) {
            player.tags.add("indialogue");
            console.log(`添加对话标签给玩家: ${player.getUsername()}`);
        }
        
        let curdial = global.dialogues[dial]; // 获取当前对话数据
        let isOptionStage = false; // 标记是否为选项阶段

        // 检查当前对话组是否有选项部分
        if (curdial[curdial.length - 1] && curdial[curdial.length - 1].options) {
            // 计算当前对话组中所有对话的总长度（不包括选项部分）
            let totalDialogueLength = 0;
            for (let i = 0; i < curdial.length - 1; i++) {
                totalDialogueLength += curdial[i][0].length; // 累加每段对话的长度
            }

            // 只有当完整显示了所有对话后，才进入选项阶段
            isOptionStage = (dialstage >= totalDialogueLength);
        }

        // 检查是否有LLM特殊选项
        let hasLLMOption = false;
        if (curdial && curdial[curdial.length - 1] && curdial[curdial.length - 1].options) {
            hasLLMOption = curdial[curdial.length - 1].options.some(option => option.type === "llm");
        }

        // LLM模式显示响应
        if (llmMode && llmResponse) {
            // 显示LLM响应文本
            level.runCommandSilent(`/playsound minecraft:block.note_block.bell neutral ${player.getUsername().toString()} ${player.x} ${player.y} ${player.z} 0.3 2 0.3`);
            
            let text = {};
            let displayLength = Math.min(llmDisplayStage, llmResponse.length);
            let linesCount = Math.ceil(displayLength / 18);
            
            // 分行显示LLM响应
            for (let line = 0; line < linesCount; line++) {
                let startIndex = line * 18;
                let endIndex = Math.min(startIndex + 18, displayLength);
                if (startIndex < displayLength) {
                    text["text" + line] = {
                        type: 'text',
                        text: llmResponse.slice(startIndex, endIndex),
                        scale: 1.5,
                        visible: true,
                        alignX: "center",
                        alignY: "bottom",
                        x: 0, y: -120 + line * 18,
                        draw: "ingame"
                    };
                }
            }
            
            // 显示AI角色信息
            if (llmDisplayStage === 1) {
                let chra = {};
                chra["chraname"] = {
                    type: 'text',
                    text: "AI助手",
                    scale: 1.5,
                    visible: true,
                    alignX: "center",
                    alignY: "bottom",
                    x: 0, y: -140,
                    draw: "ingame"
                };
                
                // 显示AI立绘（可选）
                chra["leftchra"] = { color: '#888888' };
                chra["rightchra"] = { color: '#888888' };
                
                player.paint(chra);
            }
            
            player.paint(text);
            
            // 推进显示阶段
            if (llmDisplayStage < llmResponse.length) {
                player.persistentData.putInt("llmDisplayStage", llmDisplayStage + 1);
            } else {
                // LLM响应显示完毕，显示继续选项
                let continueOption = {
                    "continue": {
                        type: 'text',
                        text: "按回车继续...",
                        scale: 1.5,
                        visible: true,
                        alignX: "center",
                        alignY: "bottom",
                        x: 0, y: -200,
                        draw: "ingame"
                    }
                };
                player.paint(continueOption);
            }
            
            return;
        }

        if (!isOptionStage) {
            // 正常对话逻辑
            for (let i = 0; i < curdial.length; i++) { // 遍历所有对话段落
                if (curstage < 0) break;

                // 检查当前段落是否为跳转指令
                if (typeof curdial[i] === 'object' && curdial[i].next) {
                    // 如果是跳转指令，则跳转到目标对话
                    player.persistentData.putInt("dialogue", curdial[i].next);
                    player.persistentData.putInt("dialoguestage", 0);
                    player.persistentData.putBoolean("showOptions", false);
                    return; // 结束当前逻辑
                }

                // 渲染对话文本
                if (curstage <= curdial[i][0].length) {
                    level.runCommandSilent(`/playsound minecraft:block.note_block.bell neutral ${player.getUsername().toString()} ${player.x} ${player.y} ${player.z} 0.3 2 0.3`);
                    let text = {};
                    text["text" + parseInt(curstage / 18)] = {
                        type: 'text',
                        text: curdial[i][0].slice(parseInt(curstage / 18) * 18, curstage + 1),
                        scale: 1.5,
                        visible: true,
                        alignX: "center",
                        alignY: "bottom",
                        x: 0, y: -120 + (parseInt(curstage / 18)) * 18,
                        draw: "ingame"
                    };
                    player.paint(text);
                }

                // 渲染角色名和立绘
                if (curstage == 0) {
                    let chra = {};
                    let chraname = curdial[i][2];
                    if (chraname == "$player") {
                        chraname = player.getUsername(); // 替换为玩家名字
                    }
                    chra["chraname"] = {
                        type: 'text',
                        text: chraname,
                        scale: 1.5,
                        visible: true,
                        alignX: "center",
                        alignY: "bottom",
                        x: 0, y: -140,
                        draw: "ingame"
                    };

                    // 获取立绘图片路径
                    let texturePath = 'kubejs:textures/painter/' + curdial[i][1];
                    
                    try {
                        // 使用Painter API加载图片并获取真实宽高比
                        let imageObj = Painter.loadImage(texturePath);
                        let imageWidth = imageObj.getWidth();
                        let imageHeight = imageObj.getHeight();
                        let aspectRatio = imageWidth / imageHeight;
                        
                        // 设置基础尺寸
                        let baseHeight = "$screenW*0.3046875";
                        let baseWidth = `${baseHeight}*${aspectRatio}`;
                        
                        // 根据对齐方式渲染立绘
                        if (curdial[i][3] == "l") {
                            chra["leftchra"] = {
                                color: '#FFFFFF',
                                type: 'rectangle',
                                draw: 'ingame',
                                visible: true,
                                x: "$screenW*0.05",
                                y: 0,
                                w: baseWidth, // 根据真实宽高比调整宽度
                                h: baseHeight, // 基础高度
                                alignX: 'left',
                                alignY: 'center',
                                texture: texturePath
                            };
                            chra["rightchra"] = { color: '#888888' };
                        } else if (curdial[i][3] == "r") {
                            chra["rightchra"] = {
                                color: '#FFFFFF',
                                type: 'rectangle',
                                draw: 'ingame',
                                visible: true,
                                x: "-$screenW*0.05",
                                y: 0,
                                w: baseWidth, // 根据真实宽高比调整宽度
                                h: baseHeight, // 基础高度
                                alignX: 'right',
                                alignY: 'center',
                                texture: texturePath
                            };
                            chra["leftchra"] = { color: '#888888' };
                        } else {
                            chra["leftchra"] = { color: '#888888' };
                            chra["rightchra"] = { color: '#888888' };
                        }
                    } catch (e) {
                        // 图片加载失败时使用默认值
                        console.log(`Error loading image ${texturePath}: ${e}`);
                        
                        // 默认宽高比
                        let textureWidth = 1;
                        let textureHeight = 1;
                        
                        // 使用旧逻辑作为备选
                        if (curdial[i][1].includes("reimub")) {
                            textureWidth = 1.29;
                            textureHeight = 1;
                        } else if (curdial[i][1].includes("reimu")) {
                            textureWidth = 1;
                            textureHeight = 1;
                        }
                        
                        // 根据对齐方式渲染立绘（使用旧逻辑）
                        if (curdial[i][3] == "l") {
                            chra["leftchra"] = {
                                color: '#FFFFFF',
                                type: 'rectangle',
                                draw: 'ingame',
                                visible: true,
                                x: "$screenW*0.05",
                                y: 0,
                                w: "$screenW*0.172 * " + textureWidth,
                                h: "$screenW*0.3046875 * " + textureHeight,
                                alignX: 'left',
                                alignY: 'center',
                                texture: texturePath
                            };
                            chra["rightchra"] = { color: '#888888' };
                        } else if (curdial[i][3] == "r") {
                            chra["rightchra"] = {
                                color: '#FFFFFF',
                                type: 'rectangle',
                                draw: 'ingame',
                                visible: true,
                                x: "-$screenW*0.05",
                                y: 0,
                                w: "$screenW*0.172 * " + textureWidth,
                                h: "$screenW*0.3046875 * " + textureHeight,
                                alignX: 'right',
                                alignY: 'center',
                                texture: texturePath
                            };
                            chra["leftchra"] = { color: '#888888' };
                        } else {
                            chra["leftchra"] = { color: '#888888' };
                            chra["rightchra"] = { color: '#888888' };
                        }
                    }
                    
                    player.paint(chra);
                }

                // 清空文本
                if (curstage == 0) {
                    player.paint({
                        text1: { type: 'text', visible: false },
                        text2: { type: 'text', visible: false },
                        text3: { type: 'text', visible: false },
                        text4: { type: 'text', visible: false }
                    });
                }
                curstage -= (curdial[i][0].length * 8); // 更新阶段
            }
        } else if (showOptions && !llmMode) {
            // 选项阶段逻辑
            let options = curdial[curdial.length - 1].options;
            let optionText = {};
            options.forEach((option, index) => {
                let displayText = option.type === "llm" ? 
                    `💬 ${option.text}` : 
                    `${index + 1}. ${option.text}`;
                
                optionText["option" + index] = {
                    type: 'text',
                    text: displayText,
                    scale: 1.5,
                    visible: true,
                    alignX: "center",
                    alignY: "bottom",
                    x: 0, y: -200 + index * 20,
                    draw: "ingame"
                };
            });
            
            // 如果有LLM选项，显示输入提示
            if (hasLLMOption) {
                optionText["llmHint"] = {
                    type: 'text',
                    text: "输入文字与AI对话，或选择数字选项",
                    scale: 1.2,
                    visible: true,
                    alignX: "center",
                    alignY: "bottom",
                    x: 0, y: -250,
                    draw: "ingame"
                };
            }
            
            player.paint(optionText); // 渲染选项

            // 阻止对话阶段继续增加，保持选项阶段
            return;
        }

        // 对话结束
        if (curstage > 0 && !isOptionStage) {
            if (dial == 1001) {
                // 对话1001结束后自动进入1002（功能已被next:{1002｝替代）
                player.persistentData.putInt("dialogue", 1002);
                player.persistentData.putInt("dialoguestage", 0);
            } else {
                player.persistentData.putInt("dialogue", 0); // 重置对话ID
                player.persistentData.putInt("dialoguestage", 0); // 重置对话阶段
                player.persistentData.putBoolean("showOptions", false); // 重置选项显示状态
                player.persistentData.putBoolean("llmMode", false); // 重置LLM模式
                player.persistentData.putString("llmResponse", ""); // 清空LLM响应
                player.persistentData.putInt("llmDisplayStage", 0); // 重置LLM显示阶段
                
                // 清除对话和选项相关的所有元素
                let clearElements = {
                    rightchra: { type: 'rectangle', visible: false },
                    leftchra: { type: 'rectangle', visible: false },
                    chraname: { type: 'text', visible: false },
                    text0: { type: 'text', visible: false },
                    text1: { type: 'text', visible: false },
                    text2: { type: 'text', visible: false },
                    text3: { type: 'text', visible: false },
                    text4: { type: 'text', visible: false },
                    continue: { type: 'text', visible: false },
                    llmHint: { type: 'text', visible: false }
                };
                
                // 动态添加所有可能的选项元素以确保全部清除
                if (curdial[curdial.length - 1] && curdial[curdial.length - 1].options) {
                    let options = curdial[curdial.length - 1].options;
                    for (let i = 0; i < options.length; i++) {
                        clearElements["option" + i] = { type: 'text', visible: false };
                    }
                } else {
                    // 如果不确定有多少选项，至少清除前5个可能的选项
                    for (let i = 0; i < 5; i++) {
                        clearElements["option" + i] = { type: 'text', visible: false };
                    }
                }
                
                player.paint(clearElements);
                
                // 对话结束时移除标签
                if (player.tags.contains("indialogue")) {
                    player.tags.remove("indialogue");
                    console.log(`移除对话标签从玩家: ${player.getUsername()}`);
                }
            }
        } else if (!isOptionStage) {
            player.persistentData.putInt("dialoguestage", dialstage + 1); // 进入下一阶段
        } else {
            player.persistentData.putBoolean("showOptions", true); // 标记显示选项
        }
    } else {
        // 如果玩家不在对话中但仍有标签，移除标签
        if (player.tags.contains("indialogue")) {
            player.tags.remove("indialogue");
            console.log(`移除对话标签从玩家: ${player.getUsername()}`);
        }
    }
});

PlayerEvents.chat(event => {
    let player = event.player;
    let message = event.message;
    let dial = player.persistentData.getInt("dialogue"); // 获取当前对话ID
    let curdial = global.dialogues[dial]; // 获取当前对话数据
    let llmMode = player.persistentData.getBoolean("llmMode"); // 是否在LLM模式
    
    // 如果在LLM模式下，处理继续逻辑
    if (llmMode) {
        // 清除LLM相关显示
        let clearElements = {
            text0: { type: 'text', visible: false },
            text1: { type: 'text', visible: false },
            text2: { type: 'text', visible: false },
            text3: { type: 'text', visible: false },
            text4: { type: 'text', visible: false },
            continue: { type: 'text', visible: false },
            chraname: { type: 'text', visible: false },
            leftchra: { type: 'rectangle', visible: false },
            rightchra: { type: 'rectangle', visible: false }
        };
        player.paint(clearElements);
        
        // 重置LLM状态并返回选项
        player.persistentData.putBoolean("llmMode", false);
        player.persistentData.putString("llmResponse", "");
        player.persistentData.putInt("llmDisplayStage", 0);
        player.persistentData.putBoolean("showOptions", true);
        
        event.cancel(); // 取消聊天消息的发送
        return;
    }

    // 检查是否为选项阶段
    if (curdial && curdial[curdial.length - 1] && curdial[curdial.length - 1].options) {
        let options = curdial[curdial.length - 1].options;
        
        // 首先检查是否是数字选项
        let selectedOption = options.find((option, index) => {
            return message.trim() === (index + 1).toString() && option.type !== "llm";
        });

        if (selectedOption) {
            // 处理普通数字选项
            let clearOptions = {};
            for (let i = 0; i < options.length; i++) {
                clearOptions["option" + i] = { type: 'text', visible: false };
            }
            clearOptions["llmHint"] = { type: 'text', visible: false };
            player.paint(clearOptions);

            // 跳转到选择的对话分支
            player.persistentData.putInt("dialogue", selectedOption.next);
            player.persistentData.putInt("dialoguestage", 0);
            player.persistentData.putBoolean("showOptions", false);
            event.cancel();
            return;
        }
        
        // 检查是否有LLM选项可用
        let llmOption = options.find(option => option.type === "llm");
        if (llmOption && message.trim().length > 0) {
            // 处理LLM输入
            event.cancel(); // 取消聊天消息的发送
            
            // 清除选项显示
            let clearOptions = {};
            for (let i = 0; i < options.length; i++) {
                clearOptions["option" + i] = { type: 'text', visible: false };
            }
            clearOptions["llmHint"] = { type: 'text', visible: false };
            player.paint(clearOptions);
            
            // 显示加载提示
            let loadingText = {
                "loading": {
                    type: 'text',
                    text: "AI正在思考中...",
                    scale: 1.5,
                    visible: true,
                    alignX: "center",
                    alignY: "bottom",
                    x: 0, y: -120,
                    draw: "ingame"
                }
            };
            player.paint(loadingText);
            
            // 异步调用LLM
            try {
                let llmResponse = LLMUtil.INSTANCE.chat(message.trim());
                
                // 清除加载提示
                player.paint({
                    loading: { type: 'text', visible: false }
                });
                
                // 存储LLM响应并进入LLM模式
                player.persistentData.putString("llmResponse", llmResponse);
                player.persistentData.putBoolean("llmMode", true);
                player.persistentData.putInt("llmDisplayStage", 1);
                player.persistentData.putBoolean("showOptions", false);
                
                console.log(`玩家 ${player.getUsername()} 与AI对话: ${message.trim()}`);
                console.log(`AI回复: ${llmResponse}`);
                
            } catch (error) {
                // 处理LLM调用错误
                console.error(`LLM调用失败: ${error}`);
                
                // 清除加载提示
                player.paint({
                    loading: { type: 'text', visible: false }
                });
                
                // 显示错误信息
                let errorResponse = "抱歉，AI助手暂时无法响应，请稍后再试。";
                player.persistentData.putString("llmResponse", errorResponse);
                player.persistentData.putBoolean("llmMode", true);
                player.persistentData.putInt("llmDisplayStage", 1);
                player.persistentData.putBoolean("showOptions", false);
            }
        }
    }
});

FTBQuestsEvents.customReward(event => {
    let tags = event.reward.tags;
    let player = event.player;

    if (tags.contains("dialogue")) {
        let dialogue = 0;
        tags.forEach((tag) => {
            if (!isNaN(tag)) {
                dialogue = parseInt(tag); // 提取对话ID
            }
        });
        player.closeMenu(); // 关闭菜单
        player.persistentData.putInt("dialogue", dialogue); // 设置对话ID
        player.persistentData.putInt("dialoguestage", 0); // 重置对话阶段
        player.persistentData.putBoolean("showOptions", false); // 重置选项显示状态
        player.persistentData.putBoolean("llmMode", false); // 重置LLM模式
        player.persistentData.putString("llmResponse", ""); // 清空LLM响应
        player.persistentData.putInt("llmDisplayStage", 0); // 重置LLM显示阶段
    }
});