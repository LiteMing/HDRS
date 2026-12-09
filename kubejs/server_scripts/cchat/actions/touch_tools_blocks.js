// requires: itemdrag
// Inspect and use the block under the active drag. The client supplies only a sampled position.
;(function () {
    var Pos = Java.loadClass('net.minecraft.core.BlockPos')
    var Vec = Java.loadClass('net.minecraft.world.phys.Vec3')
    var Clip = Java.loadClass('net.minecraft.world.level.ClipContext')
    var Outline = Java.loadClass('net.minecraft.world.level.ClipContext$Block').OUTLINE
    var Sources = Java.loadClass('net.minecraft.world.level.ClipContext$Fluid').SOURCE_ONLY
    var Hand = Java.loadClass('net.minecraft.world.InteractionHand').MAIN_HAND
    var Pickup = Java.loadClass('net.minecraft.world.level.block.BucketPickup')
    var Fluids = Java.loadClass('net.minecraft.world.level.material.Fluids')
    var Hooks = Java.loadClass('net.minecraftforge.common.ForgeHooks')
    var Events = Java.loadClass('net.minecraftforge.event.ForgeEventFactory')
    var GameEvent = Java.loadClass('net.minecraft.world.level.gameevent.GameEvent')
    var Stats = Java.loadClass('net.minecraft.stats.Stats')
    var Criteria = Java.loadClass('net.minecraft.advancements.CriteriaTriggers')
    var Stacks = Java.loadClass('net.minecraft.world.item.ItemStack')
    var Pot, Feast, Sounds, PotFood
    var containers = ['minecraft:bucket', 'minecraft:bowl']
    if (Platform.isLoaded('youkaishomecoming')) {
        PotFood = Java.loadClass('dev.xkmc.youkaishomecoming.content.block.food.PotFoodBlock')
        containers.push('youkaishomecoming:small_iron_pot')
    }
    global.restFeedingContainers = containers
    if (Platform.isLoaded('farmersdelight')) {
        Pot = Java.loadClass('vectorwing.farmersdelight.common.block.entity.CookingPotBlockEntity')
        Feast = Java.loadClass('vectorwing.farmersdelight.common.block.FeastBlock')
        Sounds = Java.loadClass('vectorwing.farmersdelight.common.registry.ModSounds')
    }

    function resolve(player, pos, point) {
        if (!Array.isArray(pos) || pos.length !== 3 || !pos.every(Number.isSafeInteger)
                || !Array.isArray(point) || point.length !== 3 || !point.every(function (v,i) {
                    return typeof v === 'number' && isFinite(v) && v >= pos[i]-.001 && v <= pos[i]+1.001
                })) return null
        var eye = player.getEyePosition(), end = new Vec(point[0],point[1],point[2])
        var reach = player.getBlockReach()
        if (eye.distanceToSqr(end) > reach*reach) return null
        var level = player.level, block = new Pos(pos[0],pos[1],pos[2])
        // ServerLevel.mayInteract checks both the world border and spawn protection.
        if (!level.hasChunkAt(block) || !level.mayInteract(player, block)) return null
        // Extend through a face so a hit exactly on an integer coordinate resolves to the source block.
        var ray = end.add(end.subtract(eye).normalize().scale(.01))
        var hit = level.clip(new Clip(eye,ray,Outline,Sources,player))
        return String(hit.getType()) === 'BLOCK' && block.equals(hit.getBlockPos())
            && player.mayUseItemAt(block.relative(hit.getDirection()),hit.getDirection(),player.mainHandItem) ? hit : null
    }
    function allowed(player, hit) {
        var check = Hooks.onRightClickBlock(player,Hand,hit.getBlockPos(),hit)
        return !check.isCanceled() && String(check.getUseBlock()) !== 'DENY' && String(check.getUseItem()) !== 'DENY'
    }
    function store(player, stack) {
        if (!stack.isEmpty() && !player.inventory.add(stack)) player.drop(stack,false)
    }
    function equip(player, held, result) {
        if (!player.isCreative()) held.shrink(1)
        player.setItemInHand(Hand,result)
        store(player,held)
    }
    function playAt(player, pos, sound) {
        player.level.playSound(null,pos.getX()+.5,pos.getY()+.5,pos.getZ()+.5,sound,player.getSoundSource(),1,1)
    }
    function fillWater(player, hit, state) {
        var pos = hit.getBlockPos(), block = state.getBlock()
        if (!allowed(player,hit)) return
        var held = player.mainHandItem, level = player.level
        var override = Events.onBucketUse(player,level,held,hit)
        if (override) {
            if (override.getResult().consumesAction()) player.setItemInHand(Hand,override.getObject())
            return
        }
        var result = block.pickupBlock(level,pos,state)
        if (result.isEmpty()) return
        var item = held.getItem()
        equip(player,held,result)
        // Pin Player.awardStat(Stat) and LevelAccessor.gameEvent(Entity,GameEvent,BlockPos) on Forge 1.20.1.
        player['awardStat(net.minecraft.stats.Stat)'](Stats.ITEM_USED.get(item))
        block.getPickupSound(state).ifPresent(function(sound) { playAt(player,pos,sound) })
        level['gameEvent(net.minecraft.world.entity.Entity,net.minecraft.world.level.gameevent.GameEvent,net.minecraft.core.BlockPos)'](player,GameEvent.FLUID_PICKUP,pos)
        Criteria.FILLED_BUCKET.trigger(player,result)
    }
    function takeServing(player, hit, state, serving) {
        var yh = PotFood && state.getBlock() instanceof PotFood, held = player.mainHandItem
        if (yh && !allowed(player,hit)) return
        // Both serving blocks deliver the portion to inventory. Track the one it adds, including merges.
        // Isolate a single bowl so even a full survival inventory has space after it is used.
        var inv = player.inventory, selected = Number(inv.selected), before = []
        var bowls = held.copyWithCount(held.count-1)
        player.setItemInHand(Hand, held.copyWithCount(1))
        var reserved = -1, saved
        try {
            if (player.isCreative() && inv.getFreeSlot() < 0 && inv.getSlotWithRemainingSpace(serving) < 0) {
                reserved = selected === 0 ? 1 : 0
                saved = inv.removeItemNoUpdate(reserved)
            }
            for (var i = 0; i < inv.getContainerSize(); i++) {
                var stack = inv.getItem(i)
                before[i] = Stacks.isSameItemSameTags(serving,stack) ? Number(stack.count) : 0
            }
            if (yh) state.use(player.level,player,Hand,hit)
            else player.gameMode.useItemOn(player,player.level,player.mainHandItem,Hand,hit)
            for (var slot = 0; slot < before.length; slot++) {
                var next = inv.getItem(slot)
                if (Stacks.isSameItemSameTags(next,serving) && next.count > before[slot]) {
                    if (slot !== selected) {
                        var portion = next.split(1), rest = player.mainHandItem
                        player.setItemInHand(Hand,portion)
                        store(player,rest)
                    }
                    break
                }
            }
        } finally {
            if (reserved >= 0) {
                if (inv.getItem(reserved).isEmpty()) inv.setItem(reserved,saved)
                else store(player,saved)
            }
            var hand = player.mainHandItem
            if (Stacks.isSameItemSameTags(hand,bowls)) hand.grow(bowls.count)
            else store(player,bowls)
        }
    }

    function source(player, pos, point) {
        var held = player.mainHandItem, id = String(held.id)
        if (containers.indexOf(id) < 0) return null
        var hit = resolve(player,pos,point)
        if (!hit) return null
        var at = hit.getBlockPos(), level = player.level, state = level.getBlockState(at), block = state.getBlock()
        if (id === 'minecraft:bucket') {
            var fluid = state.getFluidState()
            return block instanceof Pickup && fluid.isSource() && fluid.is(Fluids.WATER) ? {hit:hit,state:state} : null
        }
        if (PotFood && block instanceof PotFood) {
            var serving = block.asBowls().copyWithCount(1)
            return String(serving.getCraftingRemainingItem().id) === id ? {hit:hit,state:state,serving:serving} : null
        }
        if (!Pot) return null
        var pot = level.getBlockEntity(at)
        if (pot instanceof Pot && pot.isContainerValid(held) && !pot.getMeal().isEmpty()) return {hit:hit,pot:pot}
        if (block instanceof Feast && Number(state.getValue(block.getServingsProperty())) > 0
                && Stacks.isSameItemSameTags(block.getServingItem(state).getCraftingRemainingItem(), held))
            return {hit:hit,state:state,serving:block.getServingItem(state)}
        return null
    }
    global.restResolveDraggedBlock = resolve
    global.restCanFillDraggedContainer = function(player,pos,point) { return !!source(player,pos,point) }
    global.restFillDraggedContainer = function (player, pos, point) {
        var target = source(player,pos,point)
        if (!target) return
        var hit = target.hit, held = player.mainHandItem, pot = target.pot
        if (String(held.id) === 'minecraft:bucket') { fillWater(player,hit,target.state); return }
        if (pot) {
            if (!allowed(player,hit)) return
            var result = pot.useHeldItemOnMeal(held.copyWithCount(1))
            if (result.isEmpty()) return
            equip(player,held,result)
            playAt(player,hit.getBlockPos(),Sounds.BLOCK_FOOD_TAKE_PORTION.get())
        } else takeServing(player,hit,target.state,target.serving)
    }
})()
