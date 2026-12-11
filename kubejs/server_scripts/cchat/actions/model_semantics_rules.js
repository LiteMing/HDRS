// priority: 10
// SPDX-License-Identifier: AGPL-3.0-or-later
// Rules for the parts of a PMX annotation that need no judgement, applied around the LLM (model_semantics.js loads
// after this file and refuses to annotate without it):
//  - presetMaterials: skin, face, hair and body parts (horns, tails, wings) by material name, texture, bones and
//    size, before the LLM sees the summary (they are left out of its table);
//  - repairGarments: what the LLM gets wrong in garments: one material on both arms becomes a left and a right
//    sleeve, an inner skirt inside an outer skirt becomes its own garment, a garment without a hide morph takes the
//    morph that fades exactly its materials or whose name says so (裸足, 靴消し, ...).
// Pure functions over the summary; no model, material or morph name of any particular model.
;(function () {
    'use strict'

    var VERSION = 1

    var SKIN_NAME = /肌|身体|素体|皮肤|^体$|^首$|^脚$|\bbody\b|\bskin\b/i
    var SKIN_TEXTURE = /body|skin|hada|nakd|naked|nude|肌|素体|身体/i
    var NOT_SKIN = /肌着|肌襦袢|目|眼|口|歯|舌|涙|汗|照れ|青ざめ|顔|絆創膏|ニプレス|eye|brow|mouth|tooth|teeth|tongue|blush|tear|sweat|face|hair|髪/i
    // Face materials, most specific first: [pattern, part].
    var FACE_PARTS = [
        [/白目|眼白|eyeball|eye_?white|whites? of eye|sclera/i, '眼白'], [/ハイライト|highlight|高光|^HL\d*$|_hi$/i, '高光'],
        [/まつ毛|まつげ|睫|lash|mascara/i, '睫毛'], [/眉|brow/i, '眉毛'], [/瞳|目|眼|eye/i, '眼睛'],
        [/口内|口腔|oral|mouth|^口|嘴/i, '口腔'], [/歯|牙|tooth|teeth/i, '牙齿'], [/舌|tongue/i, '舌头'],
        [/照れ|赤面|紅潮|blush|頬|ほほ|ほっぺ|cheek/i, '脸红'], [/涙|tear/i, '眼泪'], [/汗|sweat/i, '汗'], [/青ざめ|pale/i, '脸色发青'],
        [/はぅ|はう|ハート|heart|きらきら|ぐるぐる|表情|emotion|expression|facial/i, '表情特效'], [/鼻|nose/i, '鼻子'],
        [/顔|^かお$|脸|面部|face/i, '脸']]
    var NOT_FACE = /袖口|眼鏡|メガネ|glass|目隠し|blindfold|眼帯|patch|マスク|mask|お面|リボン|ribbon|band|バンド|カチューシャ|帽|hat|飾|ピン|clip|イヤリング|(^|[_\s-])ear|耳/i
    var HAIR_NAME = /髪|hair|ヘア|もみあげ|アホ毛|あほ毛|くせ毛|細い毛|ポニー|ツインテ|おさげ|三つ編み|bangs|ponytail|twintail|头发|前发|后发|侧发|鬓发|发丝|发轮廓/i
    var NOT_HAIR = /リボン|ribbon|飾|ゴム|ピン|clip|バンド|band|カチューシャ|ヘッドドレス|留め|縛り|bow|ornament|tie|带|饰|夹|绳/i
    var BODY_NAME = [[/角|ツノ|^つの$|horn/i, '角'], [/尻尾|しっぽ/i, '尾巴'], [/翼|wing/i, '翅膀']]
    var BODY_BONE = [[/角|ツノ|horn/i, '角'], [/尻尾|しっぽ|(^|[_.\s])tail/i, '尾巴'], [/翼|wing/i, '翅膀']]
    var NOT_BODY = /リボン|ribbon|飾|アクセ|ピン|clip|bow|ornament|pony|ポニー|twin|ツイン|髪|hair|マント|cape|cloak|服|衣|帽|hat/i
    // Bones of the limbs and torso; a face material carries none of them.
    var LIMB_BONE = /上半身|下半身|腕|ひじ|肘|手|指|足|ひざ|膝|つま先|スカ|袖|おっぱい|胸|尻|腰|arm|elbow|hand|finger|leg|knee|thigh|foot|toe|spine|hips|chest|breast/i
    var LIMB_JOINTS = /^(HIPS|SPINE|CHEST|UPPER_CHEST|(LEFT|RIGHT)_(?!EYE))/
    var ARM_BONE = /腕|ひじ|肘|手捩|arm|elbow/i
    var NOT_ARM = /手首|指|hand|finger|wrist|肩|shoulder/i
    var INNER_NAME = /内裙|内衬|衬裙|インナー|inner|under|ペチ|パニエ|petti|pann?ier/i
    var NOT_INNER = /内側|内侧|inside/i
    var HIDE_WORD = /消|off|ＯＦＦ|オフ|なし|無し|非表示|hide|脱|外し|裸足|素足|barefoot/i
    // Words naming a garment of each role in a morph name; legwear before footwear (靴下 holds 靴).
    var ROLE_WORDS = [
        ['legwear', /靴下|ソックス|ニーソ|ストッキング|タイツ|足袋|sock|stocking|tights/i],
        ['footwear', /靴|くつ|シューズ|ブーツ|サンダル|下駄|草履|shoe|boot|裸足|素足|barefoot/i],
        ['headwear', /帽|ハット|キャップ|ヘッドドレス|hat|cap/i],
        ['sleeve_left', /袖|sleeve/i], ['sleeve_right', /袖|sleeve/i],
        ['skirt_outer', /スカート|skirt/i], ['skirt_inner', /スカート|skirt|ペチ|パニエ/i],
        ['sash', /帯|ベルト|belt|sash/i], ['collar_tie', /ネクタイ|スカーフ|tie|scarf/i],
        ['outer_top', /上着|ジャケット|コート|ベスト|シャツ|ブラウス|jacket|coat|shirt|vest|top/i]]

    function own(obj, key) { return obj && Object.prototype.hasOwnProperty.call(obj, key) ? obj[key] : undefined }
    function sideOf(name) {
        name = String(name || '')
        if (/^左|[_.\s-][Ll]$|^[Ll][_.\s-]|left/i.test(name)) return 'left'
        if (/^右|[_.\s-][Rr]$|^[Rr][_.\s-]|right/i.test(name)) return 'right'
        return ''
    }
    function firstPart(table, text) {
        for (var i = 0; i < table.length; i++) if (table[i][0].test(text)) return table[i][1]
        return ''
    }
    function limbBones(summary) {
        var out = Object.create(null), joints = summary.humanoidBones || {}
        Object.keys(joints).forEach(function (joint) { if (LIMB_JOINTS.test(joint)) out[String(joints[joint])] = true })
        return out
    }
    function headOnly(material, limbs) {
        return (material.topBones || []).every(function (bone) { return !limbs[bone] && !LIMB_BONE.test(bone) })
    }
    function torsoBone(bone, summary) {
        var j = summary.humanoidBones || {}
        return bone === j.HIPS || bone === j.SPINE || bone === j.CHEST || bone === j.UPPER_CHEST || /上半身|下半身/.test(bone)
    }

    // {materialName: {role, part, side, sensitive}} for the materials the rules settle.
    function presetMaterials(summary) {
        var out = Object.create(null), materials = (summary && summary.materials) || [], limbs = limbBones(summary || {})
        function put(name, role, part, side) { if (!own(out, name)) out[name] = {role: role, part: part, side: side || '', sensitive: false} }
        // Skin: by name as MmdSkin's underlay analyser does; else the largest body-textured material on the torso.
        var named = materials.filter(function (m) { return SKIN_NAME.test(m.name) && !NOT_SKIN.test(m.name) })
        if (!named.length) {
            var bodies = materials.filter(function (m) {
                return SKIN_TEXTURE.test(String(m.texture || '')) && !NOT_SKIN.test(m.name) && !HAIR_NAME.test(m.name) &&
                    (m.topBones || []).some(function (bone) { return torsoBone(bone, summary) })
            }).sort(function (a, b) { return (Number(b.verts) || 0) - (Number(a.verts) || 0) })
            named = bodies.slice(0, 1)
        }
        named.forEach(function (m) { put(m.name, 'skin_base', '身体皮肤', '') })
        materials.forEach(function (m) {
            var name = String(m.name), bones = m.topBones || []
            if (own(out, name)) return
            var face = !NOT_FACE.test(name) && headOnly(m, limbs) && firstPart(FACE_PARTS, name)
            if (face) return put(name, 'face', face, sideOf(name))
            if (HAIR_NAME.test(name) && !NOT_HAIR.test(name) && bones.every(function (bone) { return !limbs[bone] || torsoBone(bone, summary) }))
                return put(name, 'hair', /前髪|前发|bangs/i.test(name) ? '前发' : /後|うしろ|后|back/i.test(name) ? '后发' :
                    /横|もみあげ|side/i.test(name) ? '鬓发' : '头发', sideOf(name))
            if (NOT_BODY.test(name)) return
            // By name, or when every main bone is a horn / tail / wing bone of one kind.
            var body = firstPart(BODY_NAME, name), bone = ''
            if (!body && bones.length && bones.every(function (b) { return !NOT_BODY.test(b) && firstPart(BODY_BONE, b) === firstPart(BODY_BONE, bones[0]) })) {
                body = firstPart(BODY_BONE, bones[0]); bone = bones[0]
            }
            if (body) put(name, 'other', body, sideOf(name) || sideOf(bone))
        })
        return out
    }

    function nextId(garments, role) {
        if (!own(garments, role)) return role
        for (var n = 2; n <= 9; n++) if (!own(garments, role + '#' + n)) return role + '#' + n
        return null
    }
    function dropEmpty(garments, notes) {
        Object.keys(garments).forEach(function (id) {
            if (garments[id].materials.length) return
            delete garments[id]; notes.push(id + ' emptied')
        })
        Object.keys(garments).forEach(function (id) { if (garments[id].penetrateTo && !own(garments, garments[id].penetrateTo)) garments[id].penetrateTo = null })
    }

    // Fixes validated garments in place; returns short notes of what changed.
    function repairGarments(garments, summary, names, preset) {
        var notes = [], materials = summary.materials || [], joints = summary.humanoidBones || {}
        if (!garments) return notes
        // Labels left in Japanese (kana) take the neutral Chinese word of their role.
        var labels = global.restGarments && global.restGarments.LABELS || {}
        Object.keys(garments).forEach(function (id) {
            var g = garments[id]
            if (/[\u3040-\u30ff]/.test(g.label || '') && labels[g.role]) { notes.push(id + ' label ' + g.label + ' -> ' + labels[g.role]); g.label = labels[g.role] }
        })
        // An inner layer never penetrates to an outer one (the answer sometimes points the link the wrong way).
        Object.keys(garments).forEach(function (id) {
            var g = garments[id], target = g.penetrateTo && own(garments, g.penetrateTo)
            if (g.layer === 'inner' && target && target.layer !== 'inner') { notes.push(id + ' inner no longer penetrates to ' + g.penetrateTo); g.penetrateTo = null }
        })
        // Settled materials are never garments.
        Object.keys(garments).forEach(function (id) {
            var g = garments[id], kept = g.materials.filter(function (m) { return !own(preset, m) })
            if (kept.length !== g.materials.length) { notes.push(id + ' lost preset materials'); g.materials = kept }
        })
        dropEmpty(garments, notes)

        // Sleeves: a material whose main bones are all arm bones of both sides is a pair of sleeves sharing it.
        var both = materials.filter(function (m) {
            if (own(preset, m.name)) return false
            var bones = m.topBones || [], sides = Object.create(null)
            var arms = bones.length > 0 && bones.every(function (bone) {
                var side = sideOf(bone) || (bone === joints.LEFT_UPPER_ARM || bone === joints.LEFT_LOWER_ARM ? 'left' :
                    bone === joints.RIGHT_UPPER_ARM || bone === joints.RIGHT_LOWER_ARM ? 'right' : '')
                if (!side || !ARM_BONE.test(bone) || NOT_ARM.test(bone)) return false
                sides[side] = true; return true
            })
            return arms && sides.left && sides.right
        }).map(function (m) { return String(m.name) }).filter(function (n, i, all) { return all.indexOf(n) === i })
        var leftBone = joints.LEFT_UPPER_ARM && names.bones[joints.LEFT_UPPER_ARM] ? String(joints.LEFT_UPPER_ARM) : null
        if (both.length && leftBone) {
            var template = null
            Object.keys(garments).forEach(function (id) {
                var g = garments[id], taken = g.materials.filter(function (m) { return both.indexOf(m) >= 0 })
                if (!taken.length) return
                if (/^sleeve_/.test(g.role) && !template) template = g
                g.materials = g.materials.filter(function (m) { return both.indexOf(m) < 0 })
            })
            dropEmpty(garments, notes)
            var left = nextId(garments, 'sleeve_left'), right = left && nextId(garments, 'sleeve_right')
            if (left && right) {
                var base = {cloth: template ? template.cloth : 'cotton', layer: template ? template.layer : 'outer',
                    label: template && template.label ? template.label.replace(/^[左右]/, '') : '袖',
                    confidence: template ? template.confidence : 0.7}
                var sleeve = function (side, region) {
                    var g = {role: 'sleeve_' + side, materials: both.slice(), cloth: base.cloth, layer: base.layer, side: side,
                        penetrateTo: null, morphs: {stage: [], hide: null, loosen: [], variants: {}}, confidence: base.confidence, label: base.label}
                    if (template && template.side === side) { g.morphs = template.morphs; g.penetrateTo = template.penetrateTo }
                    if (region) g.region = {bones: [leftBone], minWeight: 0.5}
                    return g
                }
                garments[left] = sleeve('left', true)
                garments[right] = sleeve('right', false)
                notes.push('sleeves ' + left + '/' + right + ' share ' + both.join(','))
            }
        }

        // Inner skirts: a material named as an inner layer inside an outer skirt is its own garment under it.
        Object.keys(garments).forEach(function (id) {
            var g = garments[id]
            if (g.role !== 'skirt_outer' || g.materials.length < 2) return
            var inner = g.materials.filter(function (m) { return INNER_NAME.test(m) && !NOT_INNER.test(m) })
            if (!inner.length || inner.length === g.materials.length) return
            var innerId = nextId(garments, 'skirt_inner')
            if (!innerId) return
            g.materials = g.materials.filter(function (m) { return inner.indexOf(m) < 0 })
            garments[innerId] = {role: 'skirt_inner', materials: inner, cloth: g.cloth, layer: 'inner', side: '', penetrateTo: null,
                morphs: {stage: [], hide: null, loosen: [], variants: {}}, confidence: g.confidence, label: '内裙'}
            if (!g.penetrateTo) g.penetrateTo = innerId
            notes.push(innerId + ' from ' + id + ': ' + inner.join(','))
        })
        var inners = Object.keys(garments).filter(function (id) { return garments[id].role === 'skirt_inner' })
        Object.keys(garments).forEach(function (id) {
            if (garments[id].role !== 'skirt_outer' || garments[id].penetrateTo || !inners.length) return
            garments[id].penetrateTo = inners[0]; notes.push(id + ' penetrates to ' + inners[0])
        })

        // Hide morphs: the morph fading exactly (part of) this garment's materials; else one whose name says so.
        var used = Object.create(null), byIndex = Object.create(null)
        materials.forEach(function (m) { byIndex[m.index] = String(m.name) })
        Object.keys(garments).forEach(function (id) { if (garments[id].morphs.hide) used[garments[id].morphs.hide] = true })
        var faded = (summary.morphs || []).map(function (morph) {
            var mats = (morph.mats || []).filter(function (x) { return Number(x.effectiveAlphaDelta) < -0.5 })
                .map(function (x) { return byIndex[x.materialIndex] }).filter(function (n, i, all) { return n && all.indexOf(n) === i })
            return {name: String(morph.name), mats: mats}
        }).filter(function (x) { return x.mats.length && names.morphs[x.name] })
        var allNames = Object.keys(names.morphs)
        Object.keys(garments).forEach(function (id) {
            var g = garments[id]
            if (g.morphs.hide) return
            var best = null, bestCount = 0
            faded.forEach(function (x) {
                if (used[x.name] || !x.mats.every(function (m) { return g.materials.indexOf(m) >= 0 })) return
                if (x.mats.length > bestCount) { best = x.name; bestCount = x.mats.length }
            })
            if (!best) {
                var words = ROLE_WORDS.filter(function (w) { return w[0] === g.role })[0]
                best = allNames.filter(function (name) {
                    if (used[name] || !HIDE_WORD.test(name)) return false
                    var side = sideOf(name)
                    if (side && g.side && side !== g.side) return false
                    var named = g.materials.some(function (m) { return m.length >= 2 && name.indexOf(m) >= 0 })
                    var worded = words && words[1].test(name)
                    // 靴下 names legwear, not footwear.
                    if (g.role === 'footwear' && /靴下|sock/i.test(name)) worded = false
                    return named || worded
                })[0] || null
            }
            if (best) { g.morphs.hide = best; used[best] = true; notes.push(id + ' hide ' + best) }
        })
        return notes.slice(0, 16)
    }

    global.restModelRules = {VERSION: VERSION, presetMaterials: presetMaterials, repairGarments: repairGarments, sideOf: sideOf}
})()
