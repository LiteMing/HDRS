var passes = 0;
var stageLogs = [];
var console = {
    info: function(message) { stageLogs.push('INFO ' + message); },
    warn: function(message) { stageLogs.push('WARN ' + message); }
};
function assert(value, message) { if (!value) throw new Error(message); }
function equal(actual, expected, message) { assert(actual === expected, message + ': ' + actual + ' != ' + expected); }
var callback;
var deathCallback;
var ServerEvents = { tick: function (fn) { callback = fn; } };
var EntityEvents = { death: function (fn) { deathCallback = fn; } };
var LoquatAreaManager = { of: function (level) { return Host.manager(level); } };
function reload() { eval(String(STAGE_SOURCE)); }
reload();
function scenario(name, run) { run(); passes++; Host.print('PASS ' + name); }
var origins = [[2,0,5],[7,0,9],[8,0,27],[13,0,46]];
function addWave(level, wave, tx, ty, tz) {
    var o=origins[wave-1], area=Host.area(String(wave),o[0]+tx,o[1]+ty,o[2]+tz);
    level.manager.items.add(area);
    return area;
}
function addClearedWaves(level, before, tx, ty, tz) {
    for(var wave=1;wave<before;wave++) {
        var area=addWave(level,wave,tx,ty,tz);
        area.data.putBoolean('Triggered',true);
        area.data.putBoolean('SpawnComplete',true);
        area.data.putBoolean('TrackWaveKills',true);
        for(var slot=0;slot<3;slot++) {
            area.data.putBoolean('Spawned'+slot,true);
            area.data.putBoolean('Killed'+slot,true);
        }
    }
}
function setup(id, tx, ty, tz) {
    var detectors = [[10.5,3.5,13.5],[15.5,3.5,17.5],[16.5,3.5,35.5],[16.5,3.5,49.5]];
    var p=detectors[Number(id)-1];
    var server=Host.server(), level=Host.level('dynamicstage:stg_stage');
    var area=addWave(level,id,tx,ty,tz);
    addClearedWaves(level,id,tx,ty,tz);
    server.levels.add(level); level.time=100;
    return {server:server,level:level,area:area,center:[p[0]+tx,p[1]+ty,p[2]+tz]};
}
function enter(s) { s.level.players.add(Host.player(s.center[0],s.center[1],s.center[2])); }
function tick(s,n) { for(var i=0;i<(n||1);i++) { Host.tickAi(s.level); callback({server:s.server}); s.level.time++; } }
function kill(s, entity) {
    entity.alive=false;
    deathCallback({entity:entity,server:s.server});
}
scenario('four waves: original types, counts, coordinates; multiplayer single spawn',function(){
    var expected=[
        [['arcadiandream:fairy',9.5,6.5,13.5],['arcadiandream:fairy',11.5,6.5,13.5],['arcadiandream:sunflower_fairy',10.5,7.5,13.5]],
        [['arcadiandream:sunflower_fairy',14.5,6.5,17.5],['arcadiandream:sunflower_fairy',16.5,6.5,17.5],['arcadiandream:sunflower_fairy',15.5,7.5,17.5]],
        [['arcadiandream:fairy',15.5,6.5,35.5],['arcadiandream:fairy',17.5,6.5,35.5],['arcadiandream:sunflower_fairy',16.5,7.5,35.5]],
        [['arcadiandream:ice_fairy',15.5,6.5,49.5],['arcadiandream:ice_fairy',17.5,6.5,49.5],['youkaishomecoming:cirno',16.5,7.5,49.5]]];
    for(var wave=1;wave<=4;wave++) {
        var s=setup(wave,1024,64,-512); enter(s); enter(s); tick(s,4);
        equal(s.server.entities.size(),3,'wave '+wave+' count');
        for(var j=0;j<3;j++) {
            var e=s.server.entities.get(j), p=expected[wave-1][j];
            equal(String(e.type),p[0],'type'); equal(Number(e.x),p[1]+1024,'x');
            equal(Number(e.y),p[2]+64,'y'); equal(Number(e.z),p[3]-512,'z');
            assert(e.tags.contains('mod_initialization_tag'),'mod tags preserved');
        }
        var target=s.server.entities.get(0).getTarget();
        assert(target!=null,'fairy acquires player immediately');
        equal(String(s.area.data.getString('TriggerPlayer')),String(s.level.players.get(0).getUuid()),'trigger player persisted');
        for(var f=0;f<(wave===4?2:3);f++) {
            var fairy=s.server.entities.get(f);
            equal(fairy.targetChanges,1,'unchanged target is not reset each tick');
            equal(fairy.angerStarts,1,'anger timer is not restarted each tick');
            assert(fairy.getPersistentAngerTarget()!=null,'native anger UUID');
        }
        if(wave===4) equal(s.server.entities.get(2).targetChanges,0,'boss uses delayed YH opening');
        assert(s.area.data.getBoolean('SpawnComplete'),'all slots persisted');
    }
});
scenario('first Z plane includes the threshold and ignores lateral distance and height within the instance',function(){
    var s=setup(1,1024,64,-512);
    var player=Host.player(1024.1,80.9,s.center[2]-0.001);
    s.level.players.add(player); tick(s);
    equal(s.server.entities.size(),0,'before plane');
    player.z=s.center[2]; tick(s);
    equal(s.server.entities.size(),3,'exact plane, far X/Y');
    equal(s.server.entities.get(0).getTarget(),player,'sole triggering player is enemy');
    player.z=s.center[2]-2; tick(s,3);
    player.z=s.center[2]+2; tick(s);
    equal(s.server.entities.size(),3,'walking back and forward does not respawn');
});
scenario('plane catch-up after teleport/reload; foreign instance and invalid players cannot trigger',function(){
    var s=setup(1,1024,64,-512);
    var outside=Host.player(1056,70,s.center[2]+2);
    s.level.players.add(outside); tick(s); equal(s.server.entities.size(),0,'X max is outside');
    outside.x=1023.99; tick(s); equal(s.server.entities.size(),0,'X below min');
    outside.x=1024; outside.y=81; tick(s); equal(s.server.entities.size(),0,'Y max is outside');
    outside.y=63.99; tick(s); equal(s.server.entities.size(),0,'Y below min');
    outside.y=70; outside.z=-444; tick(s); equal(s.server.entities.size(),0,'Z max is outside');
    outside.z=s.center[2]+10; outside.spectator=true; tick(s); equal(s.server.entities.size(),0,'spectator');
    outside.spectator=false; outside.alive=false; tick(s); equal(s.server.entities.size(),0,'dead player');
    outside.alive=true; reload(); tick(s);
    equal(s.server.entities.size(),3,'already past plane catches up after reload');
});
scenario('8 game ticks, reload persistence, zero-damage return does not repeat opening',function(){
    var s=setup(4,0,64,0); enter(s); tick(s);
    equal(Number(s.area.data.getLong('OpeningDue')),108,'boss delay');
    reload(); tick(s,7); equal(s.server.damage,0,'not early');
    tick(s); equal(s.server.damage,1,'due damage'); equal(s.server.speech,1,'one speech');
    reload(); tick(s,30); equal(s.server.entities.size(),3,'no reload respawn');
    equal(s.server.damage,1,'no repeated zero damage'); assert(s.area.data.getBoolean('OpeningDone'),'opening saved');
});
scenario('partial spawn failure retries only failed slot across reload',function(){
    var s=setup(1,0,0,0); enter(s); s.server.failSlot=1; tick(s);
    equal(s.server.entities.size(),2,'two successful slots'); assert(!s.area.data.getBoolean('SpawnComplete'),'incomplete');
    reload(); tick(s,19); equal(s.server.summonAttempts,3,'retry throttled');
    s.server.failSlot=-1; tick(s); equal(s.server.entities.size(),3,'one recovered');
    equal(s.server.summonAttempts,4,'successful slots not repeated');
    tick(s,40); equal(s.server.entities.size(),3,'stable after retry');
});
scenario('resume all waves interrupted after Triggered was saved, before first summon',function(){
    for(var wave=1;wave<=4;wave++) {
        var s=setup(wave,2048,64,-1024);
        s.area.data.putString('Encounter',String(wave));
        s.area.data.putBoolean('Triggered',true);
        reload(); tick(s);
        equal(s.server.entities.size(),3,'wave '+wave+' resumes without a second proximity trigger');
        assert(s.area.data.getBoolean('SpawnComplete'),'wave '+wave+' completes slots');
        for(var slot=0;slot<3;slot++) assert(s.area.data.getBoolean('Spawned'+slot),'slot persisted');
        if(wave===4) {
            equal(Number(s.area.data.getLong('OpeningDue')),108,'resumed boss delay');
            enter(s); tick(s,8);
            equal(s.server.damage,1,'resumed boss opens');
            equal(s.server.speech,1,'resumed boss speaks');
        }
        reload(); tick(s,25);
        equal(s.server.entities.size(),3,'wave '+wave+' stable after reload');
        equal(s.server.summonAttempts,3,'wave '+wave+' no duplicate summons');
    }
});
scenario('boss delay starts at successful boss spawn',function(){
    var s=setup(4,0,0,0); enter(s); s.server.failSlot=2; tick(s);
    assert(!s.area.data.contains('OpeningDue'),'no boss no opening');
    s.server.failSlot=-1; tick(s,20); equal(Number(s.area.data.getLong('OpeningDue')),128,'delay after retry');
    tick(s,7); equal(s.server.damage,0,'not early after retry'); tick(s); equal(s.server.damage,1,'retry opening');
});
scenario('saved entity slot recovered without duplicate',function(){
    var s=setup(1,0,0,0); enter(s); tick(s);
    s.area.data.remove('Spawned1'); s.area.data.putBoolean('SpawnComplete',false); reload(); tick(s);
    equal(s.server.entities.size(),3,'entity tag recovers slot'); equal(s.server.summonAttempts,3,'no duplicate summon');
});
scenario('player leaves dimension: opening waits for current nearby player',function(){
    var s=setup(4,0,0,0); enter(s); tick(s); s.level.players.clear(); tick(s,12);
    equal(s.server.damage,0,'no remote player damage'); assert(s.area.data.contains('OpeningDue'),'opening pending');
    enter(s); tick(s); equal(s.server.damage,1,'current player starts opening');
});
scenario('multiplayer targets are nearest per fairy and update when players move',function(){
    var s=setup(1,0,0,0);
    var trigger=Host.player(9.5,6.5,13.5), other=Host.player(11.5,6.5,13.5);
    s.level.players.add(trigger); s.level.players.add(other); tick(s);
    var left=s.server.entities.get(0), right=s.server.entities.get(1);
    equal(left.getTarget(),trigger,'left fairy chooses left player');
    equal(right.getTarget(),other,'right fairy chooses nearest, not trigger or list order');
    equal(String(right.getPersistentAngerTarget()),String(other.getUuid()),'anger and native target agree');
    equal(String(s.area.data.getString('TriggerPlayer')),String(trigger.getUuid()),'trigger identity retained');
    trigger.x=11.5; other.x=9.5; tick(s);
    equal(left.getTarget(),other,'left fairy switches as players pass');
    equal(right.getTarget(),trigger,'right fairy switches as players pass');
    equal(String(left.getPersistentAngerTarget()),String(other.getUuid()),'anger switches with target');
    reload(); tick(s);
    equal(left.getTarget(),other,'target restored from current positions after reload');
    left.setTarget(trigger); tick(s);
    equal(left.getTarget(),other,'native retaliation cannot permanently override nearest policy');
    equal(s.server.entities.size(),3,'target changes do not respawn');
});
scenario('nearest targeting uses full instance, clears absent targets and rejects invalid players',function(){
    var s=setup(1,0,0,0); enter(s); tick(s);
    var fairy=s.server.entities.get(0), player=s.level.players.get(0);
    player.z=67; tick(s); equal(fairy.getTarget(),player,'same-instance target beyond old 30 block limit');
    var neighbor=Host.player(-0.01,6.5,13.5); s.level.players.add(neighbor); tick(s);
    equal(fairy.getTarget(),player,'nearby foreign instance player rejected');
    player.spectator=true; tick(s);
    equal(fairy.getTarget(),null,'spectator clears target');
    equal(fairy.getPersistentAngerTarget(),null,'spectator clears anger UUID');
    equal(fairy.getRemainingPersistentAngerTime(),0,'no candidate clears anger timer');
    player.spectator=false; player.creative=true; tick(s); equal(fairy.getTarget(),null,'creative excluded');
    player.creative=false; player.alive=false; tick(s); equal(fairy.getTarget(),null,'dead excluded');
    player.alive=true; tick(s); equal(fairy.getTarget(),player,'returning player reacquired');
    s.level.players.clear(); tick(s); equal(fairy.getTarget(),null,'disconnected or changed-dimension player released');
    s.level.players.add(player); fairy.angerTime=0; tick(s);
    equal(fairy.getTarget(),player,'rejoin reacquires'); assert(fairy.angerStarts>=2,'expired anger restarted');
});
scenario('failed spawn retry acquires current nearest instead of departed trigger',function(){
    var s=setup(1,0,0,0); enter(s); s.server.failSlot=1; tick(s);
    var triggerId=String(s.area.data.getString('TriggerPlayer'));
    s.level.players.clear(); var replacement=Host.player(20,6.5,20); s.level.players.add(replacement);
    s.server.failSlot=-1; reload(); tick(s,20);
    equal(s.server.entities.size(),3,'failed slot recovered');
    for(var e of s.server.entities) equal(e.getTarget(),replacement,'all live fairies target replacement');
    equal(String(s.area.data.getString('TriggerPlayer')),triggerId,'source trigger stays provenance only');
    equal(s.server.summonAttempts,4,'only failed slot retried');
});
scenario('dead or untagged fairies are not retargeted or respawned',function(){
    var s=setup(1,0,0,0); enter(s); tick(s);
    var dead=s.server.entities.get(0), untagged=s.server.entities.get(1);
    dead.alive=false; dead.setTarget(null); untagged.tags.remove('yh_cirno_stage1_enemy'); untagged.setTarget(null);
    reload(); tick(s,40);
    equal(dead.getTarget(),null,'dead fairy skipped');
    equal(untagged.getTarget(),null,'out-of-scope entity skipped');
    equal(s.server.entities.size(),3,'completed slots do not respawn');
    equal(s.server.summonAttempts,3,'no replacement summons');
});
scenario('first Z plane starts only wave one; the last kill advances one wave regardless of position',function(){
    var s=setup(1,1024,64,-512);
    for(var wave=4;wave>=2;wave--) addWave(s.level,wave,1024,64,-512);
    var player=Host.player(1055,80,-445);
    s.level.players.add(player); tick(s,4);
    equal(s.server.entities.size(),3,'past all old planes only wave one spawns');
    player.z=-515;
    for(var wave=1;wave<=3;wave++) {
        var offset=(wave-1)*3, first=s.server.entities.get(offset);
        assert(first.isPersistenceRequired(),'clear-gated fairy is persistent');
        kill(s,first);
        kill(s,first);
        kill(s,s.server.entities.get(offset+1));
        reload(); tick(s);
        equal(s.server.entities.size(),offset+3,'one survivor still gates next wave');
        kill(s,s.server.entities.get(offset+2)); tick(s);
        equal(s.server.entities.size(),offset+6,'exactly one wave unlocks below the first plane');
        equal(s.server.entities.get(offset+3).getTarget(),player,'new fairy acquires target in the spawn tick');
        tick(s,2); equal(s.server.entities.size(),offset+6,'no cascade on subsequent ticks');
    }
});
scenario('failed slot and temporarily unloaded survivor both keep the next wave locked',function(){
    var s=setup(1,0,0,0); addWave(s.level,2,0,0,0);
    enter(s); s.server.failSlot=2; tick(s);
    kill(s,s.server.entities.get(0)); kill(s,s.server.entities.get(1));
    reload(); tick(s,19);
    equal(s.server.entities.size(),2,'failed slot is still pending');
    s.server.failSlot=-1; tick(s);
    equal(s.server.entities.size(),3,'only the failed slot is retried');
    var survivor=s.server.entities.get(2);
    s.level.entities.remove(survivor); reload(); tick(s,30);
    equal(s.server.entities.size(),3,'unload is not a kill');
    s.level.entities.add(survivor); kill(s,survivor);
    s.level.players.clear(); tick(s); equal(s.server.entities.size(),3,'empty instance waits');
    enter(s); tick(s); equal(s.server.entities.size(),6,'rejoin resumes from confirmed clear');
});
scenario('clears are isolated by full instance origin even when other waves are already active',function(){
    var s=setup(1,0,0,0), next=addWave(s.level,2,0,0,0);
    var other=addWave(s.level,1,2048,0,0), otherNext=addWave(s.level,2,2048,0,0);
    enter(s); s.level.players.add(Host.player(2058,3.5,13.5)); tick(s);
    for(var entity of s.server.entities) {
        if(entity.x<32) kill(s,entity);
    }
    tick(s);
    assert(next.data.getBoolean('SpawnComplete'),'own next wave spawns');
    assert(!otherNext.data.getBoolean('Triggered'),'foreign wave waits for its own kills');
    assert(other.data.getBoolean('SpawnComplete'),'foreign initial wave is active');
});
scenario('legacy wave counts living tagged enemies and can resume after they die',function(){
    var s=setup(1,0,0,0), next=addWave(s.level,2,0,0,0);
    enter(s); tick(s);
    s.area.data.remove('TrackWaveKills');
    reload(); tick(s);
    assert(!next.data.getBoolean('Triggered'),'legacy survivors still block progression');
    for(var entity of s.server.entities) kill(s,entity);
    tick(s); assert(next.data.getBoolean('SpawnComplete'),'legacy wave resumes on a live count of zero');
});
scenario('independent area UUIDs',function(){
    var s=setup(1,0,0,0), other=Host.area('1',1026,0,5);
    s.level.manager.items.add(other); enter(s); s.level.players.add(Host.player(1034.5,3.5,13.5)); tick(s);
    equal(s.server.entities.size(),6,'two instances');
    var tags1=s.server.entities.get(0).tags, tags2=s.server.entities.get(3).tags;
    var shared=0; for(var tag of tags1) if(tags2.contains(tag)) shared++;
    equal(shared,2,'only generic enemy and initialization tags shared');
    equal(s.server.entities.get(0).getTarget(),s.level.players.get(0),'first instance target');
    equal(s.server.entities.get(3).getTarget(),s.level.players.get(1),'second instance target');
});
scenario('non-stage level and untagged area execute no commands',function(){
    var s=setup(1,0,0,0); enter(s); s.area.tags.remove('yh_cirno_stage1');
    var wrong=Host.level('minecraft:overworld'); wrong.manager.items.add(Host.area('1',2,0,5));
    wrong.players.add(Host.player(10.5,3.5,13.5)); s.server.levels.add(wrong); tick(s);
    equal(s.server.commands.size(),0,'no unrelated activity');
});
scenario('confirmed YH boss defeat grants one return item per present player, survives reload',function(){
    var s=setup(4,1024,64,-512); enter(s); enter(s); tick(s,9);
    var first=s.level.players.get(0), second=s.level.players.get(1), boss=s.server.entities.get(2);
    var spectator=Host.player(1040,70,-462.5); spectator.spectator=true; s.level.players.add(spectator);
    var dead=Host.player(1040,70,-462.5); dead.alive=false; s.level.players.add(dead);
    var neighbor=Host.player(2050,70,-462.5); s.level.players.add(neighbor);
    equal(first.given.size(),0,'alive unbeaten boss has no reward');
    boss.beaten=true; tick(s);
    assert(boss.isAlive(),'YH victory need not kill Minecraft entity');
    assert(s.area.data.getBoolean('MainTargetDefeated'),'confirmed defeat persisted');
    equal(first.given.size(),1,'first present player rewarded'); equal(second.given.size(),1,'second rewarded');
    equal(String(first.given.get(0)),'kubejs:touhou_return_to_overworld','exact item');
    equal(spectator.given.size(),0,'spectator excluded'); equal(dead.given.size(),0,'dead player excluded');
    equal(neighbor.given.size(),0,'neighbor instance excluded');
    reload(); tick(s,40); deathCallback({entity:boss,server:s.server});
    equal(first.given.size(),1,'repeat ticks, reload and death do not double award');
    equal(second.given.size(),1,'second remains exactly once');
    var newcomer=Host.player(1040,70,-462.5); s.level.players.add(newcomer); tick(s);
    equal(newcomer.given.size(),0,'post-victory visitor cannot claim');
});
scenario('ordinary main-target death grants reward; other fairy deaths do not',function(){
    var s=setup(4,0,0,0); enter(s); tick(s);
    var player=s.level.players.get(0), fairy=s.server.entities.get(0), boss=s.server.entities.get(2);
    fairy.alive=false; deathCallback({entity:fairy,server:s.server});
    equal(player.given.size(),0,'fairy is not main target');
    boss.alive=false; deathCallback({entity:boss,server:s.server});
    equal(player.given.size(),1,'normal death recognized immediately');
    assert(!s.area.data.contains('OpeningDue'),'defeated boss cannot open later');
    equal(s.server.damage,0,'no opening damage before completion');
    reload(); tick(s,30); deathCallback({entity:boss,server:s.server});
    equal(player.given.size(),1,'normal death cannot repeat reward');
});
scenario('unloaded or discarded boss and failed summon cannot be mistaken for victory',function(){
    var s=setup(4,0,0,0); enter(s); tick(s,9);
    var boss=s.server.entities.get(2), player=s.level.players.get(0);
    s.level.entities.remove(boss); s.server.entities.remove(boss); reload(); tick(s,40);
    equal(player.given.size(),0,'absence alone is not victory');
    assert(!s.area.data.getBoolean('MainTargetDefeated'),'no inferred completion');
    var failed=setup(4,0,0,0); enter(failed); failed.server.failSlot=2; tick(failed,40);
    equal(failed.level.players.get(0).given.size(),0,'failed boss spawn is not victory');
});
scenario('boss confirmation requires type, own area and exact boss slot',function(){
    var s=setup(4,0,0,0); enter(s); tick(s,9);
    var boss=s.server.entities.get(2), player=s.level.players.get(0);
    var slot='yh_cirno_trigger_'+String(s.area.getUuid()).replace(/-/g,'')+'_spawn_2';
    boss.tags.remove(slot); boss.beaten=true;
    tick(s); deathCallback({entity:boss,server:s.server});
    equal(player.given.size(),0,'tagged but not the main spawn slot rejected');
    boss.tags.add(slot); tick(s); equal(player.given.size(),1,'exact main target confirmed');
    var pair=setup(4,0,0,0); enter(pair);
    var otherArea=Host.area('4',1037,0,46), otherPlayer=Host.player(1040,3.5,49.5);
    addClearedWaves(pair.level,4,1024,0,0);
    pair.level.manager.items.add(otherArea); pair.level.players.add(otherPlayer); tick(pair,9);
    var firstBoss=pair.server.entities.get(2), secondBoss=pair.server.entities.get(5);
    firstBoss.alive=false; deathCallback({entity:firstBoss,server:pair.server});
    equal(pair.level.players.get(0).given.size(),1,'own-instance player rewarded');
    equal(otherPlayer.given.size(),0,'neighbor instance is not rewarded');
    assert(!otherArea.data.getBoolean('MainTargetDefeated'),'neighbor completion unchanged');
    secondBoss.beaten=true; tick(pair);
    equal(otherPlayer.given.size(),1,'neighbor wins independently');
    equal(pair.level.players.get(0).given.size(),1,'neighbor win cannot duplicate first reward');
    var wrong=setup(4,0,0,0); enter(wrong); tick(wrong,9);
    var entity=wrong.server.entities.get(2); entity.level=Host.level('minecraft:overworld'); entity.alive=false;
    deathCallback({entity:entity,server:wrong.server});
    equal(wrong.level.players.get(0).given.size(),0,'wrong dimension rejected');
});
scenario('reward failures retry only unpaid recipient and keep eligibility through reload',function(){
    var s=setup(4,0,0,0); enter(s); enter(s); tick(s,9);
    var paid=s.level.players.get(0), unpaid=s.level.players.get(1), boss=s.server.entities.get(2);
    s.server.failGivePlayer=String(unpaid.getUuid()); boss.beaten=true; tick(s);
    equal(paid.given.size(),1,'successful recipient paid'); equal(unpaid.given.size(),0,'failure not marked paid');
    equal(s.server.giveAttempts,2,'one attempt each');
    reload(); tick(s,19); equal(s.server.giveAttempts,2,'retry is throttled');
    s.level.players.remove(unpaid); s.server.failGivePlayer=''; tick(s);
    s.level.players.add(unpaid); tick(s);
    equal(unpaid.given.size(),1,'eligible recipient returns and receives pending reward');
    equal(paid.given.size(),1,'paid recipient not repeated');
    equal(s.server.giveAttempts,3,'only unpaid player retried');
});
scenario('completion persists without current players and resets with a new area',function(){
    var s=setup(4,0,0,0); enter(s); tick(s,9);
    var oldPlayer=s.level.players.get(0), boss=s.server.entities.get(2);
    s.level.players.clear(); boss.beaten=true; tick(s); reload();
    assert(s.area.data.getBoolean('MainTargetDefeated'),'empty instance victory saved');
    s.level.players.add(oldPlayer); tick(s); equal(oldPlayer.given.size(),0,'absent player not a victory recipient');
    var fresh=setup(4,0,0,0); fresh.level.players.add(oldPlayer); tick(fresh,9);
    fresh.server.entities.get(2).beaten=true; tick(fresh);
    equal(oldPlayer.given.size(),1,'new area has fresh completion and eligibility');
});
scenario('bare UUID give is rejected while execute-as selects the intended player',function(){
    var s=setup(4,0,0,0); enter(s); var player=s.level.players.get(0), uuid=String(player.getUuid());
    equal(s.server.runCommandSilent('give '+uuid+' kubejs:touhou_return_to_overworld 1'),0,'old bare UUID command rejected');
    equal(player.given.size(),0,'invalid command cannot deliver');
    equal(s.server.runCommandSilent('execute in dynamicstage:stg_stage as '+uuid+' run give @s kubejs:touhou_return_to_overworld 1'),1,'entity selector resolves UUID');
    equal(player.given.size(),1,'self selector delivers to correct player');
});
scenario('full inventory drops one return item and remains paid after reload or freeing a slot',function(){
    var s=setup(4,0,0,0); enter(s); enter(s); tick(s,9);
    var full=s.level.players.get(0), other=s.level.players.get(1), boss=s.server.entities.get(2);
    full.inventoryFull=true; boss.beaten=true; tick(s);
    equal(full.given.size(),0,'full inventory has no insertion');
    equal(full.dropped.size(),1,'one physical drop delivered to full player');
    equal(String(full.dropped.get(0)),'kubejs:touhou_return_to_overworld','exact dropped item');
    equal(other.given.size(),1,'other player receives own reward'); equal(other.dropped.size(),0,'no cross-player drop');
    assert(s.area.data.getBoolean('ReturnRewarded_'+String(full.getUuid())),'successful overflow delivery marked paid');
    reload(); tick(s,40); deathCallback({entity:boss,server:s.server});
    full.inventoryFull=false; tick(s,40);
    equal(full.dropped.size(),1,'no repeated drops across reload or death callback');
    equal(full.given.size(),0,'freeing a slot does not pay again'); equal(s.server.giveAttempts,2,'exactly one delivery per recipient');
});
scenario('saved failed reward resumes without respawning or defeating the boss again, including overflow',function(){
    var s=setup(4,0,0,0); enter(s); tick(s,9);
    var player=s.level.players.get(0), boss=s.server.entities.get(2), uuid=String(player.getUuid());
    s.area.data.putBoolean('MainTargetDefeated',true);
    s.area.data.putBoolean('ReturnEligible_'+uuid,true);
    s.area.data.putLong('ReturnRetryDue',s.level.time+20);
    s.level.entities.remove(boss); s.server.entities.remove(boss); player.inventoryFull=true;
    reload(); tick(s,20); equal(player.dropped.size(),0,'saved retry deadline respected');
    tick(s); equal(player.dropped.size(),1,'pending reward delivered despite absent completed boss');
    assert(s.area.data.getBoolean('ReturnRewarded_'+uuid),'pending recipient recorded paid');
    equal(s.server.summonAttempts,3,'no boss resummon');
    reload(); tick(s,40); equal(player.dropped.size(),1,'recovery does not duplicate');
});
scenario('clear tellraw goes once to each rewarded player after successful give, including overflow and retries',function(){
    var s=setup(4,0,0,0); enter(s); enter(s); tick(s,9);
    var full=s.level.players.get(0), retry=s.level.players.get(1), boss=s.server.entities.get(2);
    var neighbor=Host.player(1040,3.5,49.5); s.level.players.add(neighbor);
    var spectator=Host.player(16,3.5,49.5); spectator.spectator=true; s.level.players.add(spectator);
    equal(full.messages.size(),0,'no clear message before victory');
    full.inventoryFull=true; s.server.failGivePlayer=String(retry.getUuid()); boss.beaten=true; tick(s);
    equal(full.dropped.size(),1,'overflow reward delivered');
    equal(full.messages.size(),1,'successful overflow receives clear message');
    equal(String(full.messages.get(0)),'你已击破关卡，使用物品返回主世界','exact requested wording');
    equal(retry.messages.size(),0,'failed reward does not send premature message');
    equal(neighbor.messages.size(),0,'no message to another instance');
    equal(spectator.messages.size(),0,'no message to spectator');
    reload(); s.server.failGivePlayer=''; tick(s,20);
    equal(retry.given.size(),1,'pending recipient eventually rewarded');
    equal(retry.messages.size(),1,'successful retry sends one message');
    equal(String(retry.messages.get(0)),'你已击破关卡，使用物品返回主世界','retry exact wording');
    var late=Host.player(16,3.5,49.5); s.level.players.add(late);
    reload(); tick(s,40); deathCallback({entity:boss,server:s.server});
    equal(full.messages.size(),1,'paid player not spammed after reload');
    equal(retry.messages.size(),1,'retry player not spammed after completion');
    equal(late.messages.size(),0,'late visitors receive no reward message');
});
Host.print('Cirno Stage 1 scenario groups: '+passes);
