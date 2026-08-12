// STG rules are hung onto TLM's existing Patchouli book:
//   touhou_little_maid:memorizable_gensokyo
// Content path (resource pack via KubeJS assets):
//   kubejs/assets/touhou_little_maid/patchouli_books/memorizable_gensokyo/
//
// Why not a new homecomingdream book?
// Patchouli only registers book.json from mod jars or .minecraft/patchouli_books.
// KubeJS datapack book.json is NOT scanned at BookRegistry.init(), so recipes fail with
// "Book ... does not exist".
//
// Get the book (already registered by TLM):
//   craft: white dye + red dye + book
//   or: /give @p patchouli:guide_book{"patchouli:book":"touhou_little_maid:memorizable_gensokyo"} 1
//   or: /stgmanual

let PatchouliAPI = null;
try {
  PatchouliAPI = Java.loadClass('vazkii.patchouli.api.PatchouliAPI').get();
} catch (e) {
  console.log(`[STG Manual] PatchouliAPI unavailable: ${e}`);
}

const TLM_BOOK_ID = 'touhou_little_maid:memorizable_gensokyo';

function giveStgManual(player) {
  if (!PatchouliAPI) {
    player.tell('§cPatchouli API unavailable');
    return false;
  }
  const stack = PatchouliAPI.getBookStack(TLM_BOOK_ID);
  if (!stack || stack.isEmpty()) {
    player.tell(`§cBook not found: ${TLM_BOOK_ID}`);
    return false;
  }
  player.give(stack);
  player.tell('§a已给予《记忆中的幻想乡》（含弹幕战章节）');
  return true;
}

ServerEvents.commandRegistry(event => {
  // 注意：commandRegistry 是脚本级事件，回调可能多次执行且共享作用域，必须用 var
  var Commands = event.getCommands();
  event.register(
    Commands.literal('stgmanual')
      .requires(src => src.hasPermission(0))
      .executes(ctx => {
        var player = ctx.source.playerOrException;
        return giveStgManual(player) ? 1 : 0;
      })
  );
});
