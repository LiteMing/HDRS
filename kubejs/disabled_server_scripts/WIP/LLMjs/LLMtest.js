// let playerScores = {};

// PlayerEvents.chat(event => {
//     if (event.message.startsWith("!ai")) {
//         let playerName = event.player.name.string;
//         let systemPrompt = `根据玩家发言合理性进行打分，越不合理分数越低，从中选取一个数字输出{-2,-1,0,1,2}`;
//         let userPrompt = event.message.substring(4).trim();

//         // 初始化玩家分数（如果不存在）
//         if (!playerScores[playerName]) {
//             playerScores[playerName] = 0;
//         }

//         let response = LLM.chat(userPrompt, systemPrompt,"local");
//         // 清理响应内容
//         let cleanResponse = response.toString()
//             .replace("<think>", '')
//             .replace("</think>", '')
//             .replace("\n\n\n", '')
//             .trim();

//         // 尝试从响应中提取数字
//         let scoreChange = 0;
//         const scoreMatch = cleanResponse.match(/(-?\d+)/);
//         if (scoreMatch) {
//             scoreChange = parseInt(scoreMatch[0]);
//             // 确保分数在-2到2之间
//             scoreChange = Math.max(-2, Math.min(2, scoreChange));
//             playerScores[playerName] += scoreChange;
//         }

//         // 构建包含分数信息的响应
//         let fullResponse = `§bAI: §f${cleanResponse}\n§6当前分数: §e${playerScores[playerName]} §7(本次变化: ${scoreChange > 0 ? '§a+' : '§c'}${scoreChange}§r)`;

//         // 发送响应
//         event.player.runCommandSilent(`/immersivemessages toast @s 10 "§bAI: §f" §2${cleanResponse}`);
//         event.player.tell(Text.of(fullResponse));
//         event.cancel();
//     }

//     if (event.message.startsWith("!test")) {
//         let testResult = LLM.testConnection(`local`);
//         event.player.tell(Text.of("§bAI: §f" + testResult.toString()));
//         event.cancel();
//     }

//     // 新增查看分数命令
//     if (event.message.startsWith("!score")) {
//         let playerName = event.player.name.string;
//         if (playerScores[playerName] === undefined) {
//             playerScores[playerName] = 0;
//         }
//         event.player.tell(Text.of(`§6你的当前分数是: §e${playerScores[playerName]}`));
//         event.cancel();
//     }

//     // 新增重置分数命令（管理员用）
//     if (event.message.startsWith("!resetscore") && event.player.isOp()) {
//         let target = event.message.substring(11).trim();
//         if (target) {
//             playerScores[target] = 0;
//             event.player.tell(Text.of(`§a已重置玩家 §e${target} §a的分数为 0`));
//         } else {
//             playerScores[event.player.name.string] = 0;
//             event.player.tell(Text.of("§a已重置你自己的分数为 0"));
//         }
//         event.cancel();
//     }
// });
// // KubeJS Server Script
// // 文件名: kubejs/server_scripts/llm_compare_sync.js
// // 描述: 使用同步方法(LLM.chat)，依次从'default'和'local'模型获取中文回答。

// PlayerEvents.chat(event => {Utils.server.tell(`${LLM.getAllConfigs()}`)
//     // 定义我们的新命令
//     const commandPrefix = "!compare ";
//         const userPrompt = event.message.substring(commandPrefix.length).trim();
//         const player = event.player;
 
//     if (event.message.startsWith(commandPrefix)) {
//         // 阻止消息出现在公共聊天中
 
//         Utils.server.tell("1");
//         // 从消息中提取用户的问题

//         Utils.server.tell("2");
//         // 检查用户是否输入了问题
//         if (!userPrompt) {
//             player.tell("§c用法: !ai-compare <你的问题>");
//             return;
//         }
 
//         Utils.server.tell("3");
//         // 告知玩家请求正在处理中


//         try {

            
//             // --- 第 1 步: 请求 'default' 模型 ---
//             player.tell("§7(1/2) 正在获取 [默认模型] 的回答...");
//             // DANGER: 这是一个“阻塞”调用。服务器会在这里暂停，直到收到AI的响应。
//             let defaultResponse = LLM.chat(userPrompt, `systemPrompt`, "default");

//             // --- 第 2 步: 请求 'local' 模型 ---
//             player.tell("§7(2/2) 正在获取 [本地模型] 的回答...");
//             // DANGER: 这也是一个“阻塞”调用。
//             let localResponse = LLM.chat(userPrompt, `systemPrompt`, "local");

//             // --- 第 3 步: 显示所有结果 ---
//             player.tell("§a--- AI 对比结果 ---");
            
//             player.tell(Text.of([
//                 "§b[默认模型] §7的回答:§r\n",
//                 `${defaultResponse || "§c[默认模型] 未返回任何内容。§r"}`
//             ]));

//             player.tell(Text.of([
//                 "§3[本地模型] §7的回答:§r\n",
//                 `${localResponse || "§c[本地模型] 未返回任何内容。§r"}`
//             ]));

//             player.tell("§a--------------------");

//         } catch (error) {
//             // 如果在任何一个LLM调用期间发生Java异常，这里会捕获它
//             player.tell("§c执行命令时发生了一个错误。请检查服务器日志。");
//             console.error(`[LLM-Compare-Sync] Error during LLM.chat call: ${error}`);
//         }
//     }
// });
// ItemEvents.foodEaten(event=>{
//     Utils.server.tell(`${event.getItem().toString()}`)
//             let playerName = event.player.name.string;
//         let systemPrompt = `根据玩家的饮食进行打分，越差分数越低，从中选取一个数字输出{-2,-1,0,1,2}`;
//         let userPrompt = event.getItem().toString().substring(3).trim();

//         // 初始化玩家分数（如果不存在）
//         if (!playerScores[playerName]) {
//             playerScores[playerName] = 0;
//         }

//         let response = LLM.chat(userPrompt, systemPrompt,"default");
//         // 清理响应内容
//         let cleanResponse = response.toString()
//             .replace("<think>", '')
//             .replace("</think>", '')
//             .replace("\n\n\n", '')
//             .trim();

//         // 尝试从响应中提取数字
//         let scoreChange = 0;
//         const scoreMatch = cleanResponse.match(/(-?\d+)/);
//         if (scoreMatch) {
//             scoreChange = parseInt(scoreMatch[0]);
//             // 确保分数在-2到2之间
//             scoreChange = Math.max(-2, Math.min(2, scoreChange));
//             playerScores[playerName] += scoreChange;
//         }

//         // 构建包含分数信息的响应
//         let fullResponse = `§bAI: §f${cleanResponse}\n§6当前分数: §e${playerScores[playerName]} §7(本次变化: ${scoreChange > 0 ? '§a+' : '§c'}${scoreChange}§r)`;

//         // 发送响应
//         event.player.runCommandSilent(`/immersivemessages toast @s 10 "§bAI: §f" §2${cleanResponse}`);
//         event.player.tell(Text.of(fullResponse));
// })