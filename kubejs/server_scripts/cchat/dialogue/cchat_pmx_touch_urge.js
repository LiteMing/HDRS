// SPDX-License-Identifier: AGPL-3.0-or-later
// ReSt's PMX touch balance. Each factor scales the NPC's own tactileContact weight.
(function () {
    var memoryTicks = 200;
    var gestureFactor = { stroke: 2, pull: 3, adjust: 3 };
    var keyGestureFactor = { stroke: 4, pull: 10, adjust: 10 };
    var ordinaryRepeatFloor = 0.5;
    var generic = /^(?:|body|skin|cloth|clothes|material|身体|身體|肌|皮肤|皮膚|体|衣服|上半身|下半身)$/;
    var englishPart = /^(?:face|cheek|eyes?|eyelashes|eyelash|eyebrow|brow|lips?|mouth|nose|hair|bangs|ponytail|twintail|ahoge|ears?|neck|nape|chest|breast|bust|waist|hips?|pelvis|tail|wings?)$/;
    var accessory = /^(?:ribbon|band|clip|pin|ring|cuff|lace|tie|collar|belt|bow|acc(?:essory)?|飾り?|饰|夹|夾|留め|リボン|髪布|发带|髮帶|耳环|耳環|腰带|腰帶|腰キャンセル)$/;
    var localPart = /^(?:左|右|両|前|後|后|横|侧|側|上|下|内|外|中|小|大|猫|狐|兔|兔子|うさ|ウサ|獣|兽|細い|アホ|あほ)*(?:顔|顏|脸|臉|頬|颊|脸颊|颊部|頰|臉頰|目|眼|眼睛|瞳|白目|眉|まつげ|鼻|口|口内|口角|嘴|嘴巴|嘴唇|唇|舌|歯|髪|髮|头发|頭髮|发|髪の毛|毛先|毛|耳|耳朵|首|颈|頸|脖子|うなじ|胸|胸口|胸部|腰|胯|骨盤|骨盆|尾巴|尻尾|しっぽ|シッポ|尾|翼|翅膀|羽根|羽)(?:部|根|先|元|端|毛先|中|上|下|前|後|后|左|右|戻|補助|辅助|輔助|骨)*$/;

    function label(value) {
        return String(value || '').normalize('NFKC')
            .replace(/([a-z])([A-Z])/g, '$1 $2').replace(/([A-Z])([A-Z][a-z])/g, '$1 $2')
            .toLowerCase().replace(/[^a-z\u3041-\u30ff\u3400-\u9fff]+/g, ' ').trim();
    }

    function keyPart(name) {
        if (matchingPart(name, clothingNames)) return false;
        var tokens = name.split(' ');
        var found = false;
        for (var i = 0; i < tokens.length; ++i) {
            if (accessory.test(tokens[i])) return false;
            if (englishPart.test(tokens[i]) || localPart.test(tokens[i])) found = true;
        }
        return found;
    }

    if (!Platform.isLoaded('mmdskin')) return;
    var Body = Java.loadClass('com.shiroha.mmdskin.api.BodyInteractionApi');
    var Tactile = Java.loadClass('com.owlmaddie.api.TactilePerceptionApi');
    var UUID = Java.loadClass('java.util.UUID');
    var Events = Java.loadClass('com.owlmaddie.tracker.NearbyEventTracker');
    var nearbyRadius = Java.loadClass('com.owlmaddie.perception.entity.NearbyEntityQueryService').CANDIDATE_RADIUS;
    var id = 'rest:pmx_touch';
    var bodies = Object.create(null);
    // Keep the original observation while a decision is in flight, including after release.
    var pending = new Map();
    var decisionWindowMs = 12000;
    var lastPruned = -1;
    var verbs = { stroke: '轻抚', pull: '拉扯', adjust: '捏' };
    var retired = false;
    // Enable while checking gestures in logs/kubejs/server.log. Log starts, part changes and ends.
    var traceSettlement = false;

    function name(value) {
        return String(value || '').replace(/[\x00-\x1f\x7f-\x9f\u200b-\u200f\u2028-\u202e\u2060-\u206f"<>\[\]{}]/g, ' ')
            .replace(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/ig, '').trim().slice(0, 28);
    }

    function point(input, prefix) {
        var result = [];
        for (var i = 0; i < 3; i++) {
            var raw = input.get(prefix + 'XYZ'[i]);
            if (raw == null || !isFinite(Number(raw))) return null;
            result.push(Number(raw));
        }
        return result;
    }

    // Match model labels locally. Only the anatomical/clothing description leaves the script.
    var hairAccessory = /髪飾|髮飾|发饰|髪布|发夹|发带|髮帶|hair (?:ribbon|clip|pin|band|tie|bow|ornament|accessory)/;
    var hair = /髪|髮|もみあげ|鬓|鬢|马尾|馬尾|ポニテ|sidelock|sideburn|头发|发束|前发|后发|刘海|瀏海|あほ毛|アホ毛|\bhair\b|bangs|ponytail|twintail|ahoge/;
    var clothingNames = [
        [hairAccessory, '发饰'], [/リボン|ribbon/, '缎带'],
        [/头饰|頭飾|\bhead (?:ornament|accessory)\b/, '头饰'],
        [/领巾|領巾|围巾|圍巾|ネクタイ|マフラー|\b(?:scarves|scarfs?|neckties?|neckwear|ties?)\b/, '领巾'],
        [/领口|領口|衣领|衣領|襟|衿|\bcollars?\b/, '衣领'],
        [/下着|内衣|內衣|衬裤|襯褲|shitagi|underwear/, '内衣'],
        [/袖|sode|sleeve/, '衣袖'], [/スカート|裙|skirt/, '裙摆'],
        [/袜|襪|靴下|\b(?:socks?|stockings?|tights?)\b/, '袜子'],
        [/靴|鞋|\b(?:shoes?|boots?|heels?)\b/, '鞋子'],
        [/裤|褲|ドロワーズ|\b(?:pants|shorts|trousers)\b/, '裤子'],
        [/袋口|口袋|\bpockets?\b/, '口袋'], [/帽|\bhat\b/, '帽子']
    ];
    var partNames = clothingNames.concat([
        [hair, '头发'],
        [/小指|小拇指|pinky|pinkie|little finger/, '小指'], [/親指|拇指|thumb/, '拇指'],
        [/人指|人差|食指|index/, '食指'], [/中指|middle finger/, '中指'], [/薬指|无名指|ring finger/, '无名指'],
        [/手首|手腕|wrist/, '手腕'], [/足首|脚踝|ankle/, '脚踝'], [/指|finger/, '手指'],
        [/睫|まつげ|eyelash/, '睫毛'], [/眉|brow/, '眉毛'], [/眼|目|eye/, '眼睛'],
        [/頬|颊|頰|cheek/, '脸颊'], [/(?:^| )口(?: |$)|口内|口角|嘴|唇|\b(?:mouth|lips?)\b/, '嘴'], [/顔|顏|脸|臉|face/, '脸'],
        // MMD's sided 足 bones are thighs. Keep this match separate from foot and toe labels.
        [/(?:^| )[左右]足(?: ?d)?(?: |$)|大腿|腿根|太もも|\b(?:thigh|upper ?leg|up ?leg)\b/, '大腿'],
        [/ひざ|膝|\bknee\b/, '膝盖'], [/小腿|\b(?:shin|calf|lower ?leg|(?:left|right) leg)\b/, '小腿'],
        [/つま先|足先|足尖|脚|\b(?:foot|feet|toes?)\b/, '脚'],
        [/肩|\b(?:clavicle|shoulder)\b/, '肩膀'], [/ひじ|肘|\belbow\b/, '手肘'],
        [/小臂|前臂|\b(?:fore ?arm|lower ?arm)\b/, '小臂'], [/腕|臂|\b(?:upper ?arm|arm)\b/, '手臂'],
        [/手|hand/, '手'], [/胸|breast|bust|chest/, '胸部'], [/腰|waist/, '腰部'],
        [/耳|\bear\b/, '耳朵'], [/首|颈|頸|neck|nape|うなじ/, '颈部'],
        [/尾|しっぽ|tail/, '尾巴'], [/翼|羽|wing/, '翅膀'],
        [/頭|头|head/, '头部'], [/上半身|upper body|torso/, '上半身'], [/下半身|lower body|pelvis|\bhips?\b/, '下半身']
    ]);

    // Unified garment roles (model semantics) -> the clothing words of the rules above. Roles not listed (outer_top,
    // sash, accessory) keep the bone-first reading: touching a coat over the chest is the chest.
    var garmentWords = {sleeve_left: '衣袖', sleeve_right: '衣袖', collar_tie: '领巾', skirt_outer: '裙摆', skirt_inner: '裙摆',
        headwear: '头饰', footwear: '鞋子', legwear: '袜子', underlayer_chest: '内衣', underlayer_lower: '裤子'};

    function matchingPart(name, rules) {
        for (var i = 0; i < rules.length; i++) {
            if (rules[i][0].test(name)) return rules[i][1];
        }
        return '';
    }

    function bodyPart(material, bone, morph, model) {
        if (model && typeof global !== 'undefined' && global.restModelSemantics
                && typeof global.restModelSemantics.lookupTouch === 'function') {
            var semantic = global.restModelSemantics.lookupTouch(model, material, bone, morph)
            // A garment the model's semantics name (unified role) speaks the same words as the keyword rules below.
            var word = semantic && semantic.role && Object.prototype.hasOwnProperty.call(garmentWords, semantic.role) ? garmentWords[semantic.role] : ''
            if (word) return (semantic.side === 'left' ? '左' : semantic.side === 'right' ? '右' : '') + word
            if (semantic && semantic.part && !semantic.garment) return semantic.part
        }
        var surface = label(material), joint = label(bone), shape = label(morph);
        var labels = [joint, surface, shape];
        // Hair accessories and garments may be weighted to a hair or torso bone.
        if (matchingPart(surface, clothingNames)
                || (hair.test(surface) && !hairAccessory.test(joint)))
            labels = [surface, joint, shape];
        var detail = labels.join(' ');
        var side = /左|\b(?:l|left)\b/.test(detail) ? '左' : /右|\b(?:r|right)\b/.test(detail) ? '右' : '';
        for (var i = 0; i < labels.length; i++) {
            var part = matchingPart(labels[i], partNames);
            if (!part) continue;
            if (part === '头发') {
                if (/ポニテ|ponytail|twintail|马尾|馬尾/.test(detail)) return side + '马尾';
                if (/もみあげ|鬓|鬢|sidelock|sideburn/.test(detail)) return side + '鬓发';
                if (/前|front|bangs|刘海|瀏海/.test(detail)) return side + '刘海';
                if (/後|后|back|rear/.test(detail)) return side + '后侧头发';
            }
            return side + part;
        }
        return /布|服|衣|cloth|fabric/.test(surface) ? '衣物' : '身体';
    }

    function sourceOf(ep) {
        return ep.name || (ep.nearbyPlayer ? '没看清是哪位玩家' : '来源不明');
    }

    function sameDirection(first, second) {
        return first.tidy === second.tidy && !!first.evidence === !!second.evidence;
    }

    function groupFacts(body, first, second) {
        first.count += second.count;
        first.previousTier = Math.max(first.previousTier, second.previousTier, second.tier);
        first.varied = first.varied || second.varied || first.tier !== second.tier;
        body.recent.splice(body.recent.indexOf(second),1);
    }

    function sample(body, ep, part, phase, tick) {
        var previous = body.recent[0];
        var fact = ep.fact;
        var source = sourceOf(ep);
        if (!fact || part !== fact.part) {
            if (fact) fact.released = true;
            fact = { part:part, gesture:ep.gesture, count:1, player:ep.player, source:source, state:ep.state };
            // Direction can first become measurable after begin. Keep the preceding run until release.
            ep.preceding = phase === 'begin' && part !== '身体' && part !== '衣物' && previous && previous.released
                && tick >= previous.last && tick - previous.last < memoryTicks && previous.player === ep.player
                && previous.source === source && previous.state === ep.state && previous.part === part
                && previous.gesture === ep.gesture ? previous : null;
            ep.fact = fact;
        } else if (ep.state !== fact.state || source !== fact.source) {
            ep.preceding = null;
            fact.count = 1;
            fact.source = source;
            fact.state = ep.state;
        }
        fact.evidence = ep.motion.evidence;
        fact.tidy = ep.motion.tidy === true;
        fact.tier = ep.motion.tier;
        if (fact.count === 1) {
            fact.previousTier = fact.tier;
            fact.varied = false;
        }
        fact.released = !ep.active;
        fact.last = tick;
        var index = body.recent.indexOf(fact);
        if (index >= 0) body.recent.splice(index, 1);
        body.recent.unshift(fact);
        if (body.recent.length > 2) body.recent.pop();
        if (fact.released && ep.preceding && body.recent[1] === ep.preceding && sameDirection(fact,ep.preceding))
            groupFacts(body,fact,ep.preceding);
    }

    function motionWord(gesture,tier,tidy) {
        if (!tidy) return actionWords[gesture][tier];
        if (gesture === 'adjust') return '整理还原';
        return tier === 1 ? '轻轻理顺' : '理顺';
    }

    function sensation(fact,previous) {
        var count = fact.count + (previous ? previous.count : 0);
        var strongestTier = Math.max(fact.tier, fact.previousTier, previous ? previous.previousTier : 0);
        var mixed = count > 1 && (fact.varied || fact.previousTier !== fact.tier ||
            (previous && (previous.varied || previous.tier !== fact.tier)));
        var word = motionWord(fact.gesture,mixed ? 0 : fact.tier,fact.tidy);
        var detail = fact.part + '被' + word + '了' + count + '次';
        if (mixed) {
            var strongest = fact.gesture === 'stroke' ? '，其中最快的一次是' : '，其中幅度最大的一次是';
            detail += strongest + motionWord(fact.gesture,strongestTier,fact.tidy);
        }
        if (fact.evidence) detail += '，' + motionDetail(fact.evidence);
        return detail + '，' + (fact.released ? '已松开' : '仍在接触');
    }

    // PMX model units for pulls, PMX units per server tick for strokes, relative weight for morphs.
    // Slot zero means no measurement; the other slots are the three measured intensity bands.
    var intensityScale = [1, 0.6, 1, 1.8];
    var thresholds = { stroke: [0.35, 1.1], pull: [0.6, 1.8], adjust: [0.15, 0.45] };
    var actionWords = {
        stroke: ['轻抚', '轻轻抚摸', '抚摸', '快速抚摸'],
        pull: ['拉扯', '轻轻拉扯', '中等幅度拉扯', '大幅拉扯'],
        adjust: ['捏', '轻轻捏动', '中等幅度捏动', '大幅捏动']
    };

    function rounded(n) { return Math.round(n * 100) / 100; }

    function motionDetail(e) {
        var direction = e.dyPmx != null ? '向下移动，幅度' + ['未知','较小','中等','较大'][e.tier] :
            '向原位回调，幅度' + ['未知','较小','中等','较大'][e.tier];
        if (e.elapsedTicks == null) return direction;
        return direction + (e.elapsedTicks === 0 ? '，变化发生在同一游戏刻内' : '，约用' + e.elapsedTicks + '游戏刻');
    }

    // Both PMX listeners use the same estimator and keep their own gesture-local sample.
    function motion(input, previous, tick, part) {
        var phase = String(input.get('phase')), gesture = String(input.get('gesture'));
        var last = previous || {tier:0};
        if (!thresholds[gesture] || (phase === 'update' && input.get('fresh') == false)) return last;
        if (!part) part = last.part && input.get('partChanged') != true ? last.part :
            bodyPart(input.get('material'), input.get('bone'), input.get('morph'), String(input.get('model') || ''));
        if (last.part && last.part !== part) last = {tier:0, point:last.point, time:last.time};
        var measured = input.get('sampleTick');
        var time = measured != null && isFinite(Number(measured)) ? Number(measured) : tick;
        var to = null, magnitude, tidy = false, evidence = null;
        var started = last.started;
        if (gesture === 'adjust') {
            var fromWeight = input.get('fromWeight'), weight = input.get('weight');
            if (fromWeight == null || weight == null) return last;
            magnitude = Math.abs(Number(weight) - Number(fromWeight));
            tidy = Number(weight) < Number(fromWeight) - 0.05;
        } else {
            var from = gesture === 'stroke' && last.point ? last.point : point(input, 'from');
            to = point(input, 'to');
            if (!from || !to) return last;
            var dx = to[0] - from[0], dy = to[1] - from[1], dz = to[2] - from[2];
            magnitude = Math.sqrt(dx * dx + dy * dy + dz * dz);
            if (gesture === 'pull') tidy = dy < -0.15 &&
                /^[左右]?(?:后侧头发|头发|马尾|鬓发|刘海|发饰|头饰|缎带|衣袖|衣领|领巾|裙摆|衣物|帽子|翅膀|尾巴)$/.test(part);
            if (gesture === 'stroke') magnitude /= Math.max(1, time - (last.time == null ? time : last.time));
        }
        if (!isFinite(magnitude) || (last.time != null && time < last.time)) return last;
        var tier = 0;
        if (phase !== 'begin' || magnitude > 0) {
            var limits = thresholds[gesture];
            tier = magnitude >= limits[1] ? 3 : magnitude >= limits[0] ? 2 : 1;
        }
        tier = Math.max(tier, last.tier);
        if (magnitude > 0 && started == null && last.time != null && !last.moved) started = last.time;
        var unchanged = gesture === 'adjust' ? last.weight === Number(weight) :
            last.point && last.point[0] === to[0] && last.point[1] === to[1] && last.point[2] === to[2];
        if (tidy) {
            evidence = {part:part, tier:tier, elapsedTicks:unchanged && last.evidence ? last.evidence.elapsedTicks :
                started == null ? null : time - started};
            if (gesture === 'adjust') {
                evidence.fromWeight = rounded(Number(fromWeight));
                evidence.weight = rounded(Number(weight));
            } else {
                evidence.dyPmx = rounded(dy);
                evidence.distancePmx = rounded(magnitude);
                if (tier === 3) tidy = false;
            }
        }
        return {tier:tier, word:motionWord(gesture,tier,tidy), tidy:tidy, evidence:evidence, changed:!unchanged, time:time, point:to, part:part,
            started:started, moved:last.moved || magnitude > 0, weight:gesture === 'adjust' ? Number(weight) : null, measured:true};
    }

    function traceSample(input, phase, npc, ep) {
        console.info(id + ' ' + phase + ' npc=' + npc + ' gestureId=' + ep.id + ' ' + JSON.stringify({
            gesture: ep.gesture, tier: ep.motion.tier, material: name(input.get('material')), bone: name(input.get('bone')),
            morph: name(input.get('morph')), pmx_from: point(input, 'from'), pmx_to: point(input, 'to'),
            fromWeight: input.get('fromWeight'), weight: input.get('weight'), sampleTick: input.get('sampleTick')
        }));
    }

    function prune(tick) {
        if (lastPruned === tick) return;
        lastPruned = tick;
        Object.keys(bodies).forEach(function (npc) {
            var contacts = bodies[npc].contacts;
            Object.keys(contacts).forEach(function (player) {
                var age = tick - contacts[player].last;
                if (age < 0 || age >= memoryTicks) delete contacts[player];
            });
            if (!Object.keys(contacts).length) delete bodies[npc];
        });
    }

    function currentBody(npc, scope) {
        var body = bodies[npc];
        if (body && scope && body.scope === scope) return body;
        delete bodies[npc];
        return null;
    }

    function capturePolicy(npc, player) {
        if (typeof global === 'undefined' || typeof global.cchatPmxTouchPolicy !== 'function') {
            return { identifyPlayer: true, urgeScale: 1 };
        }
        try {
            var policy = global.cchatPmxTouchPolicy(npc, player);
            var scale = policy && policy.urgeScale;
            return {
                identifyPlayer: !!policy && policy.identifyPlayer === true,
                impaired: !!policy && policy.impaired === true,
                state: policy && policy.sleeping === true ? '睡梦中隐约感觉到' :
                    policy && policy.hypnotized === true ? '催眠中隐约感觉到' :
                    // Drunk past tipsy or otherwise out of it (body_contact_state.js stateText, without its comma).
                    policy && policy.impaired === true && typeof policy.stateText === 'string' && policy.stateText ?
                        policy.stateText.replace(/，$/, '') : '',
                urgeScale: typeof scale === 'number' && isFinite(scale) && scale >= 0 && scale <= 1 ? scale : 1
            };
        } catch (error) {
            return { identifyPlayer: false, urgeScale: 1 };
        }
    }

    function canRecognizeNearbyPlayer(npcId, toucher) {
        var npc = toucher && toucher.level.getEntity(UUID.fromString(npcId));
        if (!npc) return false;
        var seen = false;
        Utils.server.players.forEach(function (candidate) {
            if (seen || !candidate.isAlive() || candidate.isSpectator() || candidate.isInvisible()
                    || !candidate.level.equals(npc.level) || npc.distanceToSqr(candidate) > nearbyRadius * nearbyRadius) return;
            var id = String(candidate.uuid);
            if (!capturePolicy(npcId, id).identifyPlayer) return;
            var observation = CreatureChatEvents.beginPlayerObservation(npcId, id);
            if (observation && observation.recognizedName()) seen = true;
        });
        return seen;
    }

    function updateSource(npc, ep, sampleScene) {
        if (!ep.name && !sampleScene) return;
        var toucher = Utils.server.getPlayerList().getPlayer(ep.playerId);
        if (ep.name && !ep.state && toucher && !toucher.isInvisible()) return;
        ep.name = '';
        ep.nearbyPlayer = !ep.state && canRecognizeNearbyPlayer(npc, toucher);
        // Keep attribution conservative even if visibility changes just before a delayed decision.
        if (ep.fact && ep.fact.state === ep.state && ep.fact.source !== sourceOf(ep)) {
            ep.preceding = null;
            ep.fact.source = sourceOf(ep);
            ep.fact.count = 1;
        }
    }

    function receive(input) {
        if (retired) return;
        var npc = String(input.get('npc')), player = String(input.get('player'));
        var gesture = String(input.get('gesture')), phase = String(input.get('phase'));
        if (!Object.prototype.hasOwnProperty.call(verbs, gesture)) return;
        var tick = Number(Utils.server.tickCount);
        prune(tick);
        var scope = String(Tactile.evidenceScope(npc));
        var body = currentBody(npc, scope);
        if (!scope) return;
        var ep = body && body.contacts[player];
        var actor = null;
        var policy = capturePolicy(npc, player);
        var gestureId = String(input.get('gestureId') || '');
        // Wake-up contact is handled by touch_dialogue_focus without a tactile reward or classification.
        if (policy.impaired) {
            if (ep && ep.id === gestureId) {
                consumeGesture(npc, player, gestureId);
                if (phase === 'end') ep.active = false;
            }
            return;
        }
        if (phase === 'begin') {
            if (ep && (ep.active || gestureId && ep.id === gestureId)) return;
            if (!body && Object.keys(bodies).length >= 256) return;
            if (body && !ep && Object.keys(body.contacts).length >= 8) {
                var ended = Object.keys(body.contacts).filter(function (p) { return !body.contacts[p].active; })
                    .sort(function (a, b) { return body.contacts[a].last - body.contacts[b].last; });
                if (!ended.length) return;
                delete body.contacts[ended[0]];
            }
            actor = CreatureChatEvents.beginPlayerObservation(npc, player);
            if (!actor) return;
            if (!body) {
                body = { scope: scope, contacts: Object.create(null), recent: [], lastEligible: -20 };
                bodies[npc] = body;
            }
            ep = { start: tick, player: player, gesture: gesture, id: gestureId, playerId: UUID.fromString(player), state: policy.state || '',
                name: policy.identifyPlayer && !policy.state ? String(actor.recognizedName() || '') : '', active: true };
            if (!ep.name && !ep.state) body.tenseUntil = tick + memoryTicks;
            body.contacts[player] = ep;
        } else if (!ep || !ep.active || ep.gesture !== gesture || ep.id !== gestureId
                || (phase !== 'end' && phase !== 'update')) {
            return;
        }
        ep.active = phase !== 'end';
        ep.last = tick;
        ep.model = String(input.get('model') || '');
        var materialName = String(input.get('material') || ''), bone = String(input.get('bone') || '');
        var morph = String(input.get('morph') || '');
        var part = ep.fact && ep.fact.part;
        if (!part || ep.material !== materialName || ep.bone !== bone || ep.morph !== morph) {
            part = bodyPart(materialName, bone, morph, ep.model);
            ep.material = materialName;
            ep.bone = bone;
            ep.morph = morph;
        }
        ep.motion = motion(input, ep.motion, tick, part);
        if (phase !== 'begin' && (input.get('fresh') == true || (phase === 'end' && ep.motion.changed)))
            ep.state = policy.state || '';
        updateSource(npc, ep, phase !== 'update' || input.get('partChanged') == true && input.get('fresh') == true);
        sample(body, ep, part, phase, tick);
        if (ep.receipt && (ep.motion.tier >= 2 || !ep.active || tick - ep.start >= 8)) ep.receipt();
        if (traceSettlement && (phase !== 'update' || input.get('partChanged') == true)) traceSample(input, phase, npc, ep);
        if (phase !== 'begin') return;
        var deferred = typeof global !== 'undefined' && typeof global.cchatPmxTouchAwaitingDecision === 'function'
            && global.cchatPmxTouchAwaitingDecision(npc, player);
        var material = label(input.get('material'));
        var semanticKey = typeof global !== 'undefined' && global.restModelSemantics
            && typeof global.restModelSemantics.lookupTouch === 'function'
            ? global.restModelSemantics.lookupTouch(ep.model, materialName, bone, morph) : null;
        var key = semanticKey && typeof semanticKey.sensitive === 'boolean' ? semanticKey.sensitive
            : keyPart(material) || (generic.test(material) && (keyPart(label(input.get('bone')))
                || (gesture === 'adjust' && keyPart(label(input.get('morph'))))));
        var baseFactor = (key ? keyGestureFactor[gesture] : gestureFactor[gesture]) * policy.urgeScale;
        if (tick - body.lastEligible < 20) return;
        body.lastEligible = tick;
        var payer = Utils.server.getPlayerList().getPlayer(ep.playerId);
        var world = payer && payer.level;
        var observer = world && world.getEntity(UUID.fromString(npc));
        // Capture at begin so a late part verdict cannot start another line after playback.
        var speech = typeof global.cchatPmxTouchSpeechWindow === 'function'
            ? global.cchatPmxTouchSpeechWindow(npc, player, gestureId) : null;
        ep.releaseSpeech = function () {
            ep.releaseSpeech = null;
            if (speech && speech.release) speech.release();
        };
        ep.settle = function (settledPart, tierAtPart, tidyAtPart) {
            ep.settle = null;
            ep.releaseSpeech = null;
            var currentPart = settledPart === ep.fact.part;
            var tier = currentPart ? ep.motion.tier : tierAtPart;
            var factor = baseFactor * intensityScale[tier];
            var word = motionWord(gesture,tier,currentPart ? ep.motion.tidy : tidyAtPart);
            var released = !ep.active || !currentPart;
            if (speech && !speech.accepts()) return;
            // Each receipt is one gesture. Stable wording lets CChat compact consecutive receipts.
            var before = traceSettlement ? Number(CreatureChatEvents.getTalkUrge(npc)) : 0;
            var repeatFloor = key && gesture !== 'stroke' ? 1 : ordinaryRepeatFloor;
            var settled;
            var description = ep.name ? word + '了你的' + settledPart : settledPart + '被' + word + '了';
            description += '1次，' + (released ? '当时已松开。' : '当时尚未松开。');
            if (currentPart && ep.motion.evidence) description += motionDetail(ep.motion.evidence) + '。';
            if (ep.name) {
                settled = actor.record('tactileContact', description, factor, repeatFloor);
            } else if (observer && payer.isAlive() && !payer.isSpectator() && observer.isAlive()
                    && Utils.server.getPlayerList().getPlayer(ep.playerId) === payer && payer.level === world
                    && world.getEntity(observer.uuid) === observer && !observer.isRemoved() && !payer.isRemoved()) {
                // dev+21 accepts a complete observation with an empty perceived name and the actual payer.
                settled = Events.recordPlayerObservation(observer, payer, 'tactileContact', description,
                    '', factor, repeatFloor);
            }
            if (!settled && speech && speech.release) speech.release();
            if (settled) {
                if (speech) speech.recorded();
                if (traceSettlement) console.info(id + ' settled npc=' + npc + ' gestureId=' + ep.id + ' factor=' + factor
                    + ' urge=' + before + ' -> ' + CreatureChatEvents.getTalkUrge(npc));
            }
        };
        if (deferred) {
            pending.set(gestureId, {npc:npc, player:player, scope:scope, ep:ep, deadline:Date.now() + decisionWindowMs});
        } else scheduleReceipt(ep, part, ep.motion.tier, ep.motion.tidy, tick);
    }

    function scheduleReceipt(ep, part, tier, tidy, tick) {
        // The begin packet normally has equal endpoints. Allow one motion sample (at most 8 ticks)
        // before pricing it, while still binding speech eligibility and the payer at begin.
        if (ep.receipt || !ep.settle) return;
        ep.receipt = function () {
            ep.receipt = null;
            if (ep.settle) ep.settle(part, tier, tidy);
        };
        if (!ep.motion.measured || ep.motion.tier >= 2 || !ep.active || tick - ep.start >= 8) ep.receipt();
    }

    // Judgment timing still gates the receipt. CHAT gets the sensation, not the classifier's prose.
    function recognizeGesture(npc, player, gestureId, name) {
        var body = currentBody(npc, String(Tactile.evidenceScope(npc)));
        var ep = body && body.contacts[player];
        if (!name || !ep || ep.id !== gestureId || ep.state || !ep.fact) return;
        var age = Number(Utils.server.tickCount) - ep.last;
        if (!ep.active && (age < 0 || age > 200)) return;
        ep.name = name;
        ep.preceding = null;
        ep.fact.source = name;
        ep.fact.count = 1;
        ep.fact.varied = false;
        ep.fact.previousTier = ep.fact.tier;
    }

    function resolveTouch(npc, player, gestureId, _outcome, earlierPart) {
        if (retired || !gestureId) return false;
        var saved = pending.get(gestureId);
        if (saved && (saved.npc !== npc || saved.player !== player)) return false;
        var scope = String(Tactile.evidenceScope(npc));
        var body = currentBody(npc, scope);
        var ep = saved ? saved.ep : body && body.contacts[player];
        if (saved && saved.scope !== scope) { pending.delete(gestureId); return false; }
        if (!ep || ep.id !== gestureId) return false;
        if (ep.active) updateSource(npc, ep, true);
        var part = ep.fact.part;
        if (earlierPart) {
            if (earlierPart[0] !== ep.gesture) return false;
            part = bodyPart(earlierPart[1], earlierPart[2], earlierPart[3], ep.model);
        }
        pending.delete(gestureId);
        var tier = earlierPart && Number(earlierPart[4]);
        if (tier !== 1 && tier !== 2 && tier !== 3) tier = 0;
        scheduleReceipt(ep, part, tier, earlierPart && earlierPart[5] === true, Number(Utils.server.tickCount));
        return true;
    }

    function consumeGesture(npc, player, gestureId) {
        if (retired || !gestureId) return false;
        var saved = pending.get(gestureId);
        if (saved && saved.npc === npc && saved.player === player) pending.delete(gestureId);
        var scope = String(Tactile.evidenceScope(npc));
        var body = currentBody(npc, scope);
        var ep = saved ? saved.ep : body && body.contacts[player];
        if (!ep || ep.id !== gestureId) return !!saved;
        var hadPending = !!(saved || ep.settle || ep.receipt);
        ep.settle = null;
        ep.receipt = null;
        if (ep.releaseSpeech) ep.releaseSpeech();
        return hadPending;
    }

    ServerEvents.tick(function () {
        if (retired || !pending.size) return;
        var now = Date.now();
        pending.forEach(function (saved, gestureId) {
            if (now >= saved.deadline) resolveTouch(saved.npc, saved.player, gestureId, '');
        });
    });

    function observe(json) {
        var req = JSON.parse(json);
        var tick = Number(req.serverTick);
        prune(tick);
        if (!bodies[req.npcId]) return null;
        var body = currentBody(req.npcId, String(Tactile.evidenceScope(req.npcId)));
        if (!body) return null;
        var facts = body.recent.filter(function (fact) { return tick >= fact.last && tick - fact.last < memoryTicks; });
        Object.keys(body.contacts).forEach(function (player) {
            var e = body.contacts[player];
            if (!e.active) return;
            updateSource(req.npcId, e, true);
            if (facts.indexOf(e.fact) < 0) facts.push(e.fact);
        });
        facts.sort(function (a, b) { return Number(a.released) - Number(b.released) || b.last - a.last; });
        // Show an ongoing repeat as a single run only while both actions still mean the same thing.
        var preceding = null;
        if (facts.length > 1 && !facts[0].released) {
            var latest = body.contacts[facts[0].player];
            if (latest && latest.fact === facts[0] && latest.preceding === facts[1] && sameDirection(facts[0],facts[1]))
                preceding = facts.splice(1,1)[0];
        }
        facts = facts.slice(0, 2);
        if (!facts.length) return null;
        var sameState = facts.every(function (f) { return f.state === facts[0].state; });
        var sameSource = facts.every(function (f) { return f.source === facts[0].source; });
        var state = sameState && facts[0].state ? facts[0].state + '，' : '';
        var source = sameSource ? facts[0].source + '：' : '';
        var lines = facts.map(function (f) {
            return (!sameState && f.state ? f.state + '，' : '') + (!sameSource ? f.source + '：' : '')
                + sensation(f,f === facts[0] ? preceding : null);
        });
        var tension = body.tenseUntil > tick && facts.some(function (f) { return !f.state && (f.source === '来源不明' || f.source === '没看清是哪位玩家'); });
        return JSON.stringify({ summary: state + source + lines.join('；') + (tension ? '，你一时有些紧张。' : '。') });
    }

    function requireRegistration(result) {
        if (!result.isSuccess()) throw Error(id + ' registration failed: ' + result.getMessage());
    }
    requireRegistration(CreatureChatEvents.registerPerceptionProducer(id, 'P1_LOCAL_ENHANCED', 10000));
    requireRegistration(CreatureChatEvents.registerPerceptionObserver(id, observe));
    CreatureChatEvents.onScriptUnload(function () {
        retired = true;
        pending.clear();
        if (global.cchatPmxRecognizeGesture === recognizeGesture) delete global.cchatPmxRecognizeGesture;
        if (global.cchatPmxTouchMotion === motion) delete global.cchatPmxTouchMotion;
        if (global.cchatPmxTouchResolve === resolveTouch) delete global.cchatPmxTouchResolve;
        if (global.cchatPmxTouchConsumeGesture === consumeGesture) delete global.cchatPmxTouchConsumeGesture;
        if (global.cchatPmxBodyPart === bodyPart) delete global.cchatPmxBodyPart;
        Body.unregister(id);
        bodies = Object.create(null);
    });
    global.cchatPmxRecognizeGesture = recognizeGesture;
    global.cchatPmxTouchMotion = motion;
    global.cchatPmxTouchResolve = resolveTouch;
    global.cchatPmxTouchConsumeGesture = consumeGesture;
    // Body-part word for a material + bone (+ morph) of a model, e.g. 肌1 + 左足首 -> 左脚踝. Used by care tools.
    global.cchatPmxBodyPart = bodyPart;
    Body.register(id, receive);
})();
