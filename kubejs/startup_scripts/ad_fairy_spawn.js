 // =============================================================================
 // AD 妖精生成补齐（Forge 端）
 // 上游 AD 的 ModEntitySpawn 使用 Fabric BiomeModifications，Forge 环境不生效，
 // 这里通过 Forge BiomeLoadingEvent 给大多数原版生物群系添加妖精生成。
 // 需要重启游戏生效（startup_scripts）。
 // =============================================================================

 var AD_FAIRY_WEIGHT = 80;
 var AD_SUNFLOWER_FAIRY_WEIGHT = 20;
 var AD_ICE_FAIRY_WEIGHT = 20;
 var AD_EXCLUDED_CATEGORIES = ['OCEAN', 'NETHER', 'THE_END'];

 var ADModEntities = null;
 try {
   ADModEntities = Java.loadClass('net.reimaden.arcadiandream.entity.ModEntities');
 } catch (e) {
   console.log(`[AD-Spawn] ModEntities not available: ${e}`);
 }

 if (ADModEntities) {
   var ADMobSpawnSettings = Java.loadClass('net.minecraft.world.level.biome.MobSpawnSettings');
   var ADSpawnGroup = Java.loadClass('net.minecraft.world.entity.SpawnGroup');

   ForgeEvents.onEvent('net.minecraftforge.event.world.BiomeLoadingEvent', event => {
     let category = null;
     try { category = event.getCategory(); } catch (e) {}
     if (category == null) return;

     let categoryName = `${category}`;
     for (let i = 0; i < AD_EXCLUDED_CATEGORIES.length; i++) {
       if (categoryName === AD_EXCLUDED_CATEGORIES[i]) return;
     }

     let spawns = null;
     try {
       spawns = event.getSpawns().getSpawner(ADSpawnGroup.MONSTER);
     } catch (e) {
       return;
     }
     if (spawns == null) return;

     try {
       spawns.add(new ADMobSpawnSettings.SpawnerData(ADModEntities.FAIRY, AD_FAIRY_WEIGHT, 1, 3));
       spawns.add(new ADMobSpawnSettings.SpawnerData(ADModEntities.SUNFLOWER_FAIRY, AD_SUNFLOWER_FAIRY_WEIGHT, 1, 1));
       spawns.add(new ADMobSpawnSettings.SpawnerData(ADModEntities.ICE_FAIRY, AD_ICE_FAIRY_WEIGHT, 1, 2));
     } catch (e) {
       console.log(`[AD-Spawn] add spawn error: ${e}`);
     }
   });

   console.log('[AD-Spawn] fairy spawn injector loaded');
 } else {
   console.log('[AD-Spawn] skipped: AD ModEntities not found');
 }
