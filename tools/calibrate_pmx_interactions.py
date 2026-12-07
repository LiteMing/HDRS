#!/usr/bin/env python3
"""Generate reviewable MmdSkin interaction profiles or audit a directory of PMX models."""

import argparse
import json
import math
import re
import struct
import sys
import unicodedata
from collections import Counter, defaultdict
from dataclasses import dataclass
from pathlib import Path


@dataclass
class Vertex:
    position: tuple
    normal: tuple
    weights: tuple


@dataclass
class Material:
    name: str
    english: str
    index: int
    vertices: tuple


@dataclass
class Bone:
    name: str
    english: str
    position: tuple
    parent: int


@dataclass
class Mesh:
    vertices: list
    materials: list
    bones: list


class PmxReader:
    INDEX = {1: 'b', 2: 'h', 4: 'i'}

    def __init__(self, path):
        self.data = memoryview(path.read_bytes())
        self.cursor = 0

    def take(self, size):
        if size < 0 or self.cursor + size > len(self.data):
            raise ValueError(f'Truncated or invalid PMX section at byte {self.cursor}')
        start = self.cursor
        self.cursor += size
        return self.data[start:self.cursor]

    def read(self, fmt):
        values = struct.unpack('<' + fmt, self.take(struct.calcsize('<' + fmt)))
        return values[0] if len(values) == 1 else values

    def count(self):
        count = self.read('i')
        if not 0 <= count <= len(self.data) - self.cursor:
            raise ValueError(f'Invalid PMX section count {count}')
        return count

    def string(self):
        return self.take(self.count()).tobytes().decode(self.encoding)

    def xyz(self):
        x, y, z = self.read('3f')
        return x, y, -z

    def vertex(self, bone_index, extra_uv):
        position, normal = self.xyz(), self.xyz()
        self.take(8 + 16 * extra_uv)
        kind = self.read('B')
        if kind == 0:  # BDEF1
            weights = ((self.read(bone_index), 1.0),)
        elif kind in (1, 3):  # BDEF2, SDEF
            first, second, weight = self.read(bone_index * 2 + 'f')
            weights = ((first, weight), (second, 1 - weight))
            if kind == 3:
                self.take(36)
        elif kind in (2, 4):  # BDEF4, QDEF
            values = self.read(bone_index * 4 + '4f')
            weights = tuple(zip(values[:4], values[4:]))
        else:
            raise ValueError(f'Unknown PMX vertex weight type {kind}')
        self.take(4)
        if not all(map(math.isfinite, (*position, *normal, *(weight for _, weight in weights)))):
            raise ValueError('Non-finite PMX vertex data')
        return Vertex(position, normal, weights)

    def material(self, idx, indices, start, texture_size):
        name, english = self.string(), self.string()
        self.take(65 + 2 * texture_size + 1)
        self.take(1 if self.read('B') else texture_size)
        self.string()
        count = self.read('i')
        end = start + count
        if count < 0 or count % 3 or end > len(indices):
            raise ValueError(f'Invalid face range for material {name!r}')
        return Material(name, english, idx, tuple(sorted(set(indices[start:end])))), end

    def bone(self, bone_size, bone_index):
        name, english, position = self.string(), self.string(), self.xyz()
        parent = self.read(bone_index)
        self.take(4)
        flags = self.read('H')
        self.take(bone_size if flags & 1 else 12)
        if flags & 0x300:
            self.take(bone_size + 4)
        if flags & 0x400:
            self.take(12)
        if flags & 0x800:
            self.take(24)
        if flags & 0x2000:
            self.take(4)
        if flags & 0x20:
            self.take(bone_size + 8)
            for _ in range(self.count()):
                self.take(bone_size)
                if self.read('B'):
                    self.take(24)
        if not all(map(math.isfinite, position)):
            raise ValueError(f'Non-finite position for bone {name!r}')
        return Bone(name, english, position, parent)

    def mesh(self):
        if self.read('4s') != b'PMX ' or round(self.read('f'), 1) not in (2.0, 2.1):
            raise ValueError('Expected a PMX 2.0 or 2.1 file')
        header = self.take(self.read('B'))
        if len(header) < 8 or header[0] > 1 or header[1] > 4 or any(n not in self.INDEX for n in header[2:8]):
            raise ValueError('Unsupported PMX header')
        encoding, extra_uv, vertex_size, texture_size, _, bone_size, _, _ = header[:8]
        self.encoding = ('utf-16-le', 'utf-8')[encoding]
        bone_index = self.INDEX[bone_size]
        for _ in range(4):
            self.string()
        vertices = [self.vertex(bone_index, extra_uv) for _ in range(self.count())]
        count = self.count()
        indices = [index for index, in struct.iter_unpack(
            '<' + self.INDEX[vertex_size].upper(), self.take(count * vertex_size))]
        if any(index >= len(vertices) for index in indices):
            raise ValueError('Face references a missing vertex')
        for _ in range(self.count()):
            self.string()
        materials, end = [], 0
        for idx in range(self.count()):
            material, end = self.material(idx, indices, end, texture_size)
            materials.append(material)
        if end != len(indices):
            raise ValueError('PMX material ranges do not cover all faces')
        bones = [self.bone(bone_size, bone_index) for _ in range(self.count())]
        return Mesh(vertices, materials, bones)


def normalize(name):
    return ''.join(c for c in unicodedata.normalize('NFKC', name).casefold() if c.isalnum())


HEAD_ALIASES = ('頭', 'Head', 'head', '头', 'Bip001 Head', 'Bip01 Head', 'J_Bip_C_Head', 'mixamorig:Head')
JOINTS = {
    'head': (*HEAD_ALIASES, '头部', '頭部', 'ValveBiped.Bip01_Head1', 'DEF-head'),
    'neck': ('首', '頸', '颈', '脖子', 'Neck', 'Neck1', 'J_Bip_C_Neck'),
    'hips': ('下半身', '腰', '骨盤', '骨盆', 'Hips', 'Hip', 'Pelvis', 'J_Bip_C_Hips'),
    'spine': ('上半身', '脊柱', '脊椎', 'Spine', 'J_Bip_C_Spine'),
    'chest': ('上半身2', '上半身3', '胸', '胸部', 'Chest', 'UpperChest', 'Spine1', 'Spine2', 'J_Bip_C_Chest',
              'J_Bip_C_UpperChest'),
}
LIMBS = {
    'Shoulder': ('肩', '鎖骨', '锁骨', 'Shoulder', 'Collar', 'Clavicle'),
    'Arm': ('腕', '上腕', '上臂', '大臂', 'UpperArm', 'Arm'),
    'Forearm': ('ひじ', '肘', '前腕', '前臂', '小臂', 'Forearm', 'LowerArm', 'Elbow'),
    'Hand': ('手首', '手腕', '手掌', 'Hand', 'Wrist'),
    'Thigh': ('足', '足D', '腿', '大腿', 'UpperLeg', 'UpLeg', 'Thigh', 'ThighD'),
    'Leg': ('ひざ', 'ひざD', '膝', '膝D', '小腿', '下腿', 'LowerLeg', 'Leg', 'Calf', 'Knee', 'KneeD'),
    'Foot': ('足首', '足首D', '脚踝', '腳踝', '足先', 'つま先', 'Foot', 'FootD', 'Ankle', 'AnkleD', 'Toe', 'ToeBase'),
}
SIDES = (('left', '左', 'L'), ('right', '右', 'R'))
for side, jp, short in SIDES:
    for limb, names in LIMBS.items():
        JOINTS[side + limb] = tuple(alias for name in names for alias in
                                    (jp + name, side + name, short + name, name + short, 'J_Bip_' + short + '_' + name))
ALIASES = {normalize(name): joint for joint, names in JOINTS.items() for name in names}
RIG_PREFIX = re.compile(r'^(?:mixamorig|bip001|bip01|bip|def)')


def joint_for(name):
    key = RIG_PREFIX.sub('', normalize(name))
    joint = ALIASES.get(key)
    if joint:
        return joint
    for side, jp, short in SIDES:
        prefix = f'(?:{side}|jbip{short.lower()}|{short.lower()})'
        for limb, kanji, english in (('Arm', '腕', '(?:upper)?arm'),
                                     ('Forearm', '手', '(?:forearm|lowerarm|elbow|hand|wrist)'),
                                     ('Leg', '膝', '(?:lowerleg|leg|calf)')):
            stem = english + r'twist\d*'
            if re.fullmatch(f'{jp}{kanji}[捩ねじ]+\\d*|{prefix}{stem}|{stem}{short.lower()}', key):
                return side + limb
    return None


def rig_for(bones):
    direct = [joint_for(bone.name) or joint_for(bone.english) for bone in bones]
    joints = []
    for i, bone in enumerate(bones):
        joint = direct[i]
        visited = {i}
        parent = bone.parent
        while not joint and 0 <= parent < len(bones) and parent not in visited:
            visited.add(parent)
            joint = direct[parent]
            parent = bones[parent].parent
        joints.append(joint)
    named_heads = [i for i, bone in enumerate(bones) if joint_for(bone.name) == 'head']
    ordered_heads = [i for name in HEAD_ALIASES for i in named_heads if bones[i].name == name]
    head = next(iter(ordered_heads or named_heads or [i for i, joint in enumerate(direct) if joint == 'head']), None)
    return head, direct, joints


def scheme_for(name, bones):
    folded = unicodedata.normalize('NFKC', name).casefold()
    if folded in ('頭', '頭部'):
        if any(re.fullmatch(r'[左右](?:足|ひざ|膝|足首)[DdＤｄ]', b.name) for b in bones):
            return 'MMD Japanese with D-bones'
        return 'MMD Japanese'
    if folded in ('头', '头部'):
        return 'Chinese'
    for prefix, scheme in (('mixamorig', 'Mixamo'), ('bip', 'Bip'), ('j_bip', 'J_Bip')):
        if folded.startswith(prefix):
            return scheme
    return 'VRM/Unity or English aliases'


SKIN_NAME = re.compile(r'(?:肌|体肌|身體|身体|素体|素體|皮膚|皮肤|body|bodyskin|skin|skintone|skinbody|bodybase|体|體)\d*')
SKIN_HINT = re.compile(r'肌|身體|身体|皮膚|皮肤|skin|body')


def detect_materials(materials):
    candidates, selected = [], []
    names = Counter(material.name for material in materials)
    for material in materials:
        if not material.vertices:
            continue
        local, english = normalize(material.name), normalize(material.english)
        primary = SKIN_NAME.fullmatch(local) or (
            (not local or local.isdecimal()) and SKIN_NAME.fullmatch(english))
        if not primary and not (SKIN_HINT.search(local) or SKIN_HINT.search(english)):
            continue
        confident = bool(primary and names[material.name] == 1)
        candidates.append({'name': material.name, 'index': material.index, 'vertices': len(material.vertices),
                           'confidence': 'high' if confident else 'review'})
        if confident:
            selected.append(material)
    return candidates, selected


def select_materials(materials, names):
    by_name = defaultdict(list)
    for material in materials:
        by_name[material.name].append(material)
    for name in names:
        if len(by_name[name]) != 1 or not by_name[name][0].vertices:
            raise ValueError(f'Expected one non-empty material named {name!r}')
    return [by_name[name][0] for name in dict.fromkeys(names)]


def vector(values):
    return [round(value, 6) for value in values]


def weight_at(vertex, bone):
    return sum(weight for index, weight in vertex.weights if index == bone and weight > 0)


def bounds(points):
    return [(min(axis), max(axis)) for axis in zip(*points)]


def mouth_profile(mesh, head, joints):
    if head is None:
        return None, []
    origin = mesh.bones[head].position
    mouth_names = {'口', '口内', '口腔', 'mouth', 'mouthinner', 'oralcavity', 'faceoralcavity', '牙口内'}
    cavity, face = [], []
    for material in mesh.materials:
        names = {normalize(material.name), normalize(material.english)}
        if names & mouth_names:
            cavity.extend(material.vertices)
        if any(re.fullmatch(r'(?:顔|脸|臉|face|head)\d*', name) for name in names):
            face.extend(material.vertices)
    face = [mesh.vertices[i] for i in sorted(set(face))
            if sum(w for bone, w in mesh.vertices[i].weights if 0 <= bone < len(joints)
                   and joints[bone] == 'head') >= .5]
    cavity = [mesh.vertices[i] for i in sorted(set(cavity)) if weight_at(mesh.vertices[i], head) >= .24]
    if not face and not cavity:
        return None, []
    face_scale = bounds([v.position for v in face])[0] if face else None
    if face_scale and face_scale[1] > face_scale[0]:
        scale = (face_scale[1] - face_scale[0]) / 2.5
    elif cavity:
        left, right = bounds([v.position for v in cavity])[0]
        scale = (right - left) / .8
    else:
        return None, []
    if scale <= 0:
        return None, []
    if cavity:
        left, right = bounds([v.position for v in cavity])[0]
        x = (left + right) / 2
        central = [v for v in cavity if abs(v.position[0] - x) <= .08 * scale] or cavity
        _, y, z = max(central, key=lambda v: v.position[2]).position
        target = (x, y, z + .025 * scale)
        lip = [v for v in face if math.dist(v.position, target) < .14 * scale]
        if lip:
            _, y, z = min(lip, key=lambda v: math.dist(v.position, target)).position
            target = (x, y, z)
        width = max(.84 * scale, right - left)
        evidence = cavity + lip
    else:
        # With no named cavity, sample the lower, central forward face near the head joint.
        x, y, z = origin
        lip = [v for v in face if abs(v.position[0] - x) <= .16 * scale
               and abs(v.position[1] - y - .12 * scale) <= .14 * scale and v.normal[2] > .3]
        if not lip:
            return None, []
        target = max(lip, key=lambda v: v.position[2]).position
        width = .84 * scale
        evidence = lip
    offset = vector(a - b for a, b in zip(target, origin))
    extra = max(0, width - .84 * scale)
    sizes = vector((width, .54 * scale + .75 * extra, .84 * scale + .5 * extra))
    if min(sizes) <= 0:
        return None, []
    return dict(zip(('bone', 'x', 'y', 'z', 'width', 'height', 'depth'),
                    (mesh.bones[head].name, *offset, *sizes))), evidence


FRONT = {'frontNeck', 'chest', 'abdomen'}
REAR = {'neck', 'back', 'lowerBack', 'hips'}
LABELS = {'neck': '后颈', 'frontNeck': '前颈', 'left': '左肩', 'right': '右肩', 'chest': '前胸',
          'back': '上背', 'abdomen': '腹部', 'lowerBack': '腰背', 'hips': '臀部'}
LIMB_LABELS = {'Arm': '上臂', 'Forearm': '前臂', 'Hand': '手', 'Thigh': '大腿', 'Leg': '小腿', 'Foot': '足'}
DIRT_FOR_MASSAGE = {'neck': 'back', 'frontNeck': 'chest', 'lowerBack': 'waist', 'hips': 'waist'}
for side, jp, _ in SIDES:
    LABELS.update({side + limb: jp + label for limb, label in LIMB_LABELS.items()})
    DIRT_FOR_MASSAGE.update({side + 'Forearm': side + 'Arm', side + 'Hand': side + 'Arm', side + 'Foot': side + 'Leg'})


def joint_weights(vertex, joints):
    weights = Counter()
    for index, weight in vertex.weights:
        if weight > 0 and 0 <= index < len(joints) and joints[index]:
            weights[joints[index]] += weight
    return weights


def region_for(vertex, joints, torso):
    weights = joint_weights(vertex, joints)
    joint = weights.most_common(1)[0][0] if weights else 'spine'
    if joint.endswith('Shoulder'):
        return joint[:-len('Shoulder')]
    if joint.startswith(('left', 'right')):
        return joint
    _, y, z = vertex.position
    waist_y, chest_y, spine_z = torso
    front = vertex.normal[2] > 0 if abs(vertex.normal[2]) > .35 else z >= spine_z
    if joint == 'neck' or (joint == 'head' and y >= chest_y):
        return 'frontNeck' if front else 'neck'
    if y >= chest_y:
        return 'chest' if front else 'back'
    if front:
        return 'abdomen'
    return 'hips' if y < waist_y else 'lowerBack'


def fit_radii(points, center, minimum):
    axes = [max(minimum, max(abs(value - origin) for value in axis))
            for origin, axis in zip(center, zip(*points))]
    extent = math.sqrt(max(score(point, center, axes) for point in points))
    return vector(max(1, extent) * axis * 1.12 for axis in axes)


def score(point, center, radii):
    x, y, z = ((p - c) / r for p, c, r in zip(point, center, radii))
    return x*x + y*y + z*z


def surface_marker(vertices, zone, bones):
    masses = Counter()
    for vertex in vertices:
        for index, weight in vertex.weights:
            if 0 <= index < len(bones) and bones[index].name and weight > 0:
                masses[index] += weight
    middle = tuple((low + high) / 2 for low, high in bounds([v.position for v in vertices]))
    direction = 1 if zone in FRONT else -1 if zone in REAR else 0
    normals = [(v, math.hypot(*v.normal)) for v in vertices]
    # Prefer the highest aggregate deform weight with a usable marker, including D/twist bones.
    for index, _ in masses.most_common():
        options = [(v, length) for v, length in normals if length > 0 and weight_at(v, index) >= .24 and
                   (not direction or v.normal[2] * direction / length > .5)]
        if options:
            vertex, length = min(options, key=lambda item: math.dist(item[0].position, middle))
            return index, vertex.position, vector(n / length for n in vertex.normal)
    return None


def unique_zone(zone, material, regions):
    return f'{zone}_m{material.index}' if zone in regions else zone


def surface_profiles(mesh, materials, direct, joints):
    massage, dirt = {}, {}
    if not materials:
        return massage, dirt
    joint_positions = {joint: bone.position for bone, joint in zip(mesh.bones, direct) if joint}
    points = [mesh.vertices[i].position for material in materials for i in material.vertices]
    low, high = bounds(points)[1]
    scale = max(high - low, .01)
    spine = joint_positions.get('spine', (0, low + .55 * scale, 0))
    hips = joint_positions.get('hips', spine)
    neck = joint_positions.get('neck', (0, high, 0))
    torso = (hips[1], spine[1] + .48 * max(0, neck[1] - spine[1]), spine[2])
    minimum = max(.0001, .013 * scale)
    for material in materials:
        groups, dirt_groups = defaultdict(list), defaultdict(list)
        for index in material.vertices:
            vertex = mesh.vertices[index]
            zone = region_for(vertex, joints, torso)
            groups[zone].append(vertex)
            dirt_groups[DIRT_FOR_MASSAGE.get(zone, zone)].append(vertex.position)
        split = {'material': material.name} if len(materials) > 1 else {}
        for zone, vertices in groups.items():
            marker = surface_marker(vertices, zone, mesh.bones)
            if marker is None:
                continue
            bone, center, normal = marker
            facing = zone not in ('left', 'right')
            massage[unique_zone(zone, material, massage)] = {
                'bone': mesh.bones[bone].name, 'label': LABELS[zone], 'color': '0xA7DEEE',
                'offset': vector(a - b for a, b in zip(center, mesh.bones[bone].position)),
                'normal': normal, 'radii': fit_radii([v.position for v in vertices], center, minimum),
                'requireFacing': facing, 'minFacing': .05 if zone in FRONT | REAR else -.35, **split,
            }
        for zone, points in dirt_groups.items():
            center = vector((a + b) / 2 for a, b in bounds(points))
            radii = fit_radii(points, center, minimum)
            dirt[unique_zone(zone, material, dirt)] = {
                'center': center, 'radii': radii,
                'heatRadii': vector(min(.052 * scale, r * .55) for r in radii),
                'deposition': 'lowerSkin' if zone.endswith(('Thigh', 'Leg', 'Foot')) else 'upperSkin', **split,
            }
    return massage, dirt


MIN_COVERAGE = .99
MIN_INNER_COVERAGE = .93


def verify(mesh, materials, head, mouth, evidence, massage, dirt):
    errors, markers, coverage = [], {}, {}
    mouth_check = None
    if mouth and head is not None:
        dims = [mouth[name] for name in ('width', 'height', 'depth')]
        center = tuple(a + mouth[n] for a, n in zip(mesh.bones[head].position, ('x', 'y', 'z')))
        proximity = min(math.dist(v.position, center) for v in evidence)
        mouth_check = {'nearest_mouth_vertex': round(proximity, 6), 'evidence_vertices': len(evidence)}
        if not all(map(math.isfinite, (*center, *dims))) or min(dims) <= 0 or proximity > min(dims) * .3:
            errors.append('Mouth receiver is degenerate or too far from the measured mouth surface')
    else:
        errors.append('No measurable mouth surface or head bone')
    if not materials:
        errors.append('No automatic skin material selection. Supply --skin-materials to calibrate surfaces.')

    named_bones = {}
    for i, bone in enumerate(mesh.bones):
        named_bones.setdefault(bone.name, (i, bone.position))
    for material in materials:
        vertices = [mesh.vertices[i] for i in material.vertices]
        massage_shapes, dirt_shapes = [], []
        for name, region in massage.items():
            if region.get('material', materials[0].name) != material.name:
                continue
            index, origin = named_bones[region['bone']]
            center = tuple(a + b for a, b in zip(origin, region['offset']))
            normal, radii = region['normal'], region['radii']
            if not all(map(math.isfinite, (*center, *normal, *radii))) or min(radii) <= 0:
                errors.append(f'{name}: non-finite marker or degenerate radii')
                continue
            massage_shapes.append((center, radii))
            nearest = min(math.dist(v.position, center) for v in vertices)
            nearby = [v for v in vertices if math.dist(v.position, center) < .002 and math.hypot(*v.normal) > 0]
            dot_and_weight = [(sum(a*b for a, b in zip(v.normal, normal)) / math.hypot(*v.normal), weight_at(v, index))
                              for v in nearby]
            supported = [(dot, weight) for dot, weight in dot_and_weight if dot >= .985 and weight >= .24]
            dot, weight = max(supported or dot_and_weight, default=(0, 0))
            markers[name] = {'surface_distance': round(nearest, 6), 'normal_dot': round(dot, 6),
                             'bone_weight': round(weight, 6)}
            if not supported or not math.isclose(math.hypot(*normal), 1, abs_tol=.002):
                errors.append(f'{name}: marker lacks a matching surface normal or deform bone weight')
            zone = re.sub(r'_m\d+$', '', name)
            if (zone in FRONT and normal[2] <= .5) or (zone in REAR and normal[2] >= -.5):
                errors.append(f'{name}: marker faces the wrong side of the torso')
        for name, region in dirt.items():
            if region.get('material', materials[0].name) != material.name:
                continue
            center, radii, heat = region['center'], region['radii'], region['heatRadii']
            if not all(map(math.isfinite, (*center, *radii, *heat))) or min(*radii, *heat) <= 0:
                errors.append(f'{name}: non-finite dirt region or degenerate radii')
                continue
            dirt_shapes.append((center, radii))
        total = len(vertices)
        massage_hits, dirt_hits, interior = 0, 0, 0
        for vertex in vertices:
            point = vertex.position
            massage_hits += any(score(point, center, radii) <= 1 for center, radii in massage_shapes)
            nearest_dirt = min((score(point, center, radii) for center, radii in dirt_shapes), default=math.inf)
            dirt_hits += nearest_dirt <= 1
            interior += nearest_dirt <= .8
        coverage[material.name] = {'vertices': total, 'massage': massage_hits, 'skin_care': dirt_hits,
                                   'skin_care_inner': interior}
        if min(massage_hits, dirt_hits) / total < MIN_COVERAGE or interior / total < MIN_INNER_COVERAGE:
            errors.append(f'{material.name}: insufficient skin vertex coverage')
        for center, _ in massage_shapes:
            if not any(score(center, dirt_center, radii) <= 1 for dirt_center, radii in dirt_shapes):
                errors.append(f'{material.name}: massage marker outside the skin-care regions')
                break
    return {'passed': not errors, 'mouth': mouth_check, 'markers': markers, 'coverage': coverage, 'errors': errors}


def model_details(mesh, head, direct, joints, candidates, selected):
    name = mesh.bones[head].name if head is not None else None
    valid_joints = set(direct) - {None, 'head'}
    has_torso = bool(valid_joints & {'hips', 'spine', 'chest'})
    skin_support = any(sum(weight for joint, weight in joint_weights(mesh.vertices[i], joints).items()
                           if joint in valid_joints) >= .24
                       for material in selected for i in material.vertices)
    if head is None:
        readiness = None
    elif selected and has_torso and skin_support:
        readiness = 'L2 surface-calibratable'
    elif has_torso and not selected:
        readiness = 'needs manual skin material selection'
    else:
        readiness = 'L1 feeding-ready'
    return {'bone_scheme': scheme_for(name, mesh.bones) if name else None, 'head_bone': name,
            'runtime_head_alias': name in HEAD_ALIASES, 'feeding_ready': head is not None,
            'skin_material_candidates': candidates, 'selected_skin_materials': [
                {'name': material.name, 'vertices': len(material.vertices)} for material in selected],
            'readiness': readiness}


def calibrate(path, skin_names, run_verification):
    mesh = PmxReader(path).mesh()
    head, direct, joints = rig_for(mesh.bones)
    candidates, selected = detect_materials(mesh.materials)
    if skin_names is not None:
        selected = select_materials(mesh.materials, skin_names)
    report = {'model': path.parent.name, 'pmx': str(path), **model_details(mesh, head, direct, joints, candidates, selected)}
    mouth, evidence = mouth_profile(mesh, head, joints)
    massage, dirt = surface_profiles(mesh, selected, direct, joints)
    names = [material.name for material in selected]
    selection = {'material': names[0]} if len(names) == 1 else {'materials': names}
    report.update(feeding_mouth=mouth, massage_regions={**selection, 'regions': massage},
                  skin_care={**selection, 'regions': dirt})
    if run_verification:
        report['verification'] = verify(mesh, selected, head, mouth, evidence, massage, dirt)
    return report


PROP_WORDS = ('prop', 'option', 'weapon', 'accessory', 'sword', 'spear', 'staff', 'wand', 'bow', 'gun',
              'knife', 'broom', 'fan', 'umbrella', '御幣', 'お祓い棒', '扇', 'グングニル', '箒',
              '武器', '道具', '装備', 'オプション', 'ナイフ', 'リコーダー', '傘')


def likely_prop(path):
    name = path.stem.casefold()
    return any(word in name if not word.isascii() else re.search(r'(?<![^\W_])' + word + r'(?![^\W_])', name)
               for word in PROP_WORDS)


def preferred_model(files, folder):
    # Match the MmdSkin catalog's folder selection. Every PMX variant is still audited.
    ordered = sorted(files, key=lambda path: path.name.casefold())
    normalized_folder = normalize(folder.name)
    for path in ordered:
        if path.name.casefold() == 'model.pmx':
            return path
    for path in ordered:
        if normalize(path.stem).startswith(normalized_folder):
            return path
    candidates = [path for path in ordered if not likely_prop(path)] or ordered
    if len(candidates) == 1:
        return candidates[0]
    largest, second = sorted(candidates, key=lambda path: -path.stat().st_size)[:2]
    return largest if largest.stat().st_size > 1.5 * second.stat().st_size else candidates[0]


def pmx_files(path, recursive=False):
    files = path.rglob('*') if recursive else path.iterdir()
    return sorted(file for file in files if file.is_file() and file.suffix.casefold() == '.pmx')


def scan(directory):
    models, counts = [], Counter()
    errors, files_scanned = 0, 0
    folders = [directory, *sorted(path for path in directory.iterdir() if path.is_dir())]
    for folder in folders:
        files = pmx_files(folder, recursive=folder != directory)
        if not files:
            continue
        top_level = [file for file in files if file.parent == folder]
        chosen = preferred_model(top_level, folder) if top_level else None
        variants = []
        for path in files:
            row = {'pmx': path.relative_to(directory).as_posix()}
            files_scanned += 1
            try:
                mesh = PmxReader(path).mesh()
                head, direct, joints = rig_for(mesh.bones)
                candidates, selected = detect_materials(mesh.materials)
                row.update(model_details(mesh, head, direct, joints, candidates, selected))
            except (OSError, ValueError, struct.error) as error:
                errors += 1
                row['error'] = str(error)
            variants.append(row)
        primary = next((row for path, row in zip(files, variants) if path == chosen), None)
        if primary and primary.get('readiness'):
            counts[primary['readiness']] += 1
        models.append({'folder': folder.relative_to(directory).as_posix(), 'primary': primary, 'files': variants})
    return {'directory': str(directory), 'folders': len(models), 'pmx_files': files_scanned,
            'parse_errors': errors, 'primary_readiness_counts': dict(counts), 'models': models}


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument('--model', type=Path, help='PMX file or MmdSkin model folder')
    mode.add_argument('--scan-dir', type=Path, help='audit model folders and PMX variants')
    parser.add_argument('--summary', action='store_true', help='emit the read-only directory audit')
    parser.add_argument('--skin-materials', help='comma-separated exact local PMX material names')
    parser.add_argument('--verify', action='store_true', help='check generated geometry and exit 1 if it fails')
    parser.add_argument('--output', type=Path, help='write the calibration JSON to a UTF-8 file')
    args = parser.parse_args(argv)
    if args.scan_dir and (not args.summary or args.skin_materials is not None or args.verify or args.output):
        parser.error('--scan-dir requires --summary and accepts no calibration options')
    if args.model and args.summary:
        parser.error('--summary requires --scan-dir')
    try:
        if args.scan_dir:
            report = scan(args.scan_dir)
            failed = report['parse_errors'] > 0
        else:
            path = args.model
            if path.is_dir():
                files = pmx_files(path)
                if not files:
                    raise ValueError(f'No PMX files in {path}')
                path = preferred_model(files, path)
            if args.output and args.output.resolve() == path.resolve():
                raise ValueError('--output must differ from the input PMX')
            names = None if args.skin_materials is None else [name.strip() for name in args.skin_materials.split(',')]
            if names is not None and not all(names):
                raise ValueError('--skin-materials requires non-empty names')
            report = calibrate(path, names, args.verify)
            failed = args.verify and not report['verification']['passed']
        data = json.dumps(report, ensure_ascii=False, allow_nan=False, indent=2) + '\n'
        if args.output:
            args.output.write_text(data, encoding='utf-8')
        else:
            sys.stdout.reconfigure(encoding='utf-8')
            sys.stdout.write(data)
        return int(failed)
    except (OSError, ValueError, struct.error) as error:
        parser.exit(2, f'{parser.prog}: {error}\n')


if __name__ == '__main__':
    sys.exit(main())
