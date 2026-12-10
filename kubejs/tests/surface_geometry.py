"""Verify surface care against the four installed PMX meshes in their rest pose."""

import json
import math
import struct
from collections import Counter
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
import sys as _sys
_sys.path.insert(0, str(Path(__file__).resolve().parent))
from pack_files import read_config  # noqa: E402  (models moved to their own folder are merged in)
MODELS = {
    '不思幻式灵梦r18改': ('博麗 霊夢【不思議の幻想郷】ver3.00 R18 edit by 近卫坦克第四师.pmx', {'身体': 32427}, 'D'),
    '博麗霊夢 ver3.00 · 触摸与战损': ('model.pmx', {'肌': 7938}, ''),
    '宝改-早苗': ('宝改-早苗.pmx', {'Body': 2618}, ''),
    '宝改-幽々子': ('宝改-幽々子.pmx', {'肌1': 4883, '肌2': 1396}, 'D'),
}


def read_materials(path, material_names):
    """Read PMX 2.0/2.1 vertices, material face ranges and rest bones."""
    data = path.read_bytes()
    cursor = 0

    def read(fmt):
        nonlocal cursor
        layout = struct.Struct('<' + fmt)
        values = layout.unpack_from(data, cursor)
        cursor += layout.size
        return values[0] if len(values) == 1 else values

    def skip(size):
        nonlocal cursor
        cursor += size

    def string():
        length = read('i')
        start = cursor
        skip(length)
        return data[start:cursor].decode(encoding)

    def xyz():
        x, y, z = read('3f')
        return x, y, -z

    def index(width, unsigned=False):
        fmt = {1: 'b', 2: 'h', 4: 'i'}[width]
        return read(fmt.upper() if unsigned else fmt)

    assert read('4s') == b'PMX '
    assert round(read('f'), 1) in (2.0, 2.1)
    header_size = read('B')
    encoded, uv, vertex, texture, _, bone, _, _ = read('8B')
    skip(header_size - 8)
    encoding = ('utf-16-le', 'utf-8')[encoded]
    for _ in range(4):
        string()
    vertices = []
    for _ in range(read('i')):
        position, normal = xyz(), xyz()
        skip(8 + 16 * uv)
        kind = read('B')
        if kind == 0:
            weights = [(index(bone), 1.0)]
        elif kind in (1, 3):
            first, second, weight = index(bone), index(bone), read('f')
            weights = [(first, weight), (second, 1 - weight)]
            if kind == 3:
                skip(36)
        else:
            assert kind in (2, 4)
            bones = [index(bone) for _ in range(4)]
            weights = list(zip(bones, read('4f')))
        skip(4)
        vertices.append((position, normal, weights))
    indices = [index(vertex, unsigned=True) for _ in range(read('i'))]
    for _ in range(read('i')):
        string()
    meshes = {}
    end = 0
    for _ in range(read('i')):
        name = string()
        string()
        skip(65 + 2 * texture + 1)
        toon = read('B')
        skip(1 if toon else texture)
        string()
        start, end = end, end + read('i')
        if name in material_names:
            assert name not in meshes, f'Duplicate material {name} in {path}'
            meshes[name] = [vertices[i] for i in sorted(set(indices[start:end]))]
    assert end == len(indices)
    assert set(meshes) == set(material_names) and all(meshes.values()), path

    bones = []
    for _ in range(read('i')):
        name = string()
        string()
        position = xyz()
        parent = index(bone)
        skip(4)
        flags = read('H')
        skip(bone if flags & 1 else 12)
        if flags & 0x300:
            skip(bone + 4)
        if flags & 0x400:
            skip(12)
        if flags & 0x800:
            skip(24)
        if flags & 0x2000:
            skip(4)
        if flags & 0x20:
            skip(bone + 8)
            for _ in range(read('i')):
                skip(bone)
                if read('B'):
                    skip(24)
        bones.append((name, position, parent))
    return meshes, bones


DIRT_FOR_MASSAGE = {
    'neck': 'back', 'frontNeck': 'chest', 'lowerBack': 'waist', 'hips': 'waist',
    **{side + part: side + 'Arm' for side in ('left', 'right') for part in ('Forearm', 'Hand')},
    **{side + 'Foot': side + 'Leg' for side in ('left', 'right')},
}
TORSO_BONES = {
    'neck': '首', 'frontNeck': '首', 'left': '左肩', 'right': '右肩', 'back': '上半身2',
    'lowerBack': '上半身', 'chest': '上半身2', 'abdomen': '上半身', 'hips': '下半身',
}
FRONT = {'frontNeck', 'chest', 'abdomen'}
REAR = {'neck', 'back', 'lowerBack', 'hips'}


def score(point, center, radii):
    return sum(((value - origin) / radius) ** 2 for value, origin, radius in zip(point, center, radii))


def facing(camera, center, region):
    direction = [a - b for a, b in zip(camera, center)]
    dot = sum(a * b for a, b in zip(direction, region['normal'])) / math.sqrt(sum(x * x for x in direction))
    return region['requireFacing'] is False or dot >= region.get('minFacing', -.08)


def expected_bones(model, suffix):
    bones = dict(TORSO_BONES)
    if model == '宝改-幽々子':
        bones.update(lowerBack='下半身', abdomen='下半身')
    for side, prefix in [('left', '左'), ('right', '右')]:
        for key, name in [('Arm', '腕'), ('Forearm', '手捩2' if model == '宝改-幽々子' else 'ひじ'),
                          ('Hand', '手首'), ('Thigh', '足' + suffix), ('Leg', 'ひざ' + suffix)]:
            bones[side + key] = prefix + name
        if model != '宝改-早苗':
            bones[side + 'Foot'] = prefix + '足首' + suffix
    return bones


def materials(profile):
    return profile.get('materials', [profile.get('material')])


def nearest(scored):
    return min((key for key, distance in scored.items() if distance <= 1), key=scored.get, default=None)


def weighted_vertices(mesh, bone_indices):
    return sum(any(index in bone_indices and weight > 1e-4 for index, weight in weights) for _, _, weights in mesh)


def verify_weights(model, meshes, names):
    if model == '宝改-早苗':
        indices = {index for name, (index, _) in names.items()
                   if name.startswith(('左足首', '右足首', '左足先', '右足先', '左つま先', '右つま先'))}
        assert indices and len(meshes['shose']) == 918
        assert weighted_vertices(meshes['Body'], indices) == 0
        shoe_count = weighted_vertices(meshes['shose'], indices)
        assert shoe_count == len(meshes['shose'])
        print(f'{model} | foot bone weights: Body=0, shose={shoe_count}')
    elif model == '宝改-幽々子':
        standard = {names[side + bone][0] for side in ('左', '右') for bone in ('足', 'ひざ', '足首')}
        deform = {names[side + bone][0] for side in ('左', '右') for bone in ('足D', 'ひざD', '足首D')}
        assert weighted_vertices(meshes['肌2'], standard) == 0
        deform_count = weighted_vertices(meshes['肌2'], deform)
        assert deform_count > 0
        print(f'{model} | 肌2 leg/ankle bone weights: standard=0, D={deform_count}')
        for side in ('左', '右'):
            assert weighted_vertices(meshes['肌1'], {names[side + 'ひじ'][0]}) == 0
            assert weighted_vertices(meshes['肌1'], {names[side + '手捩2'][0]}) > 0
        upper_torso_min = min(p[1] for p, _, _ in meshes['肌1'] if abs(p[0]) < 2.1)
        lower_torso_max = max(p[1] for p, _, _ in meshes['肌2'])
        assert upper_torso_min > lower_torso_max
        print(f'{model} | torso material edges: 肌1 min y={upper_torso_min:.4f}, 肌2 max y={lower_torso_max:.4f}')


def verify_material(model, material, mesh, names, dirt, massage):
    centers = {}

    def dirt_scores(point):
        return {key: score(point, region['center'], region['radii']) for key, region in dirt.items()}

    def massage_scores(point, camera=None):
        return {key: score(point, center, massage[key]['radii']) for key, center in centers.items()
                if camera is None or facing(camera, center, massage[key])}

    for key, region in dirt.items():
        assert all(radius > 0 for radius in (*region['radii'], *region['heatRadii']))
        assert nearest(dirt_scores(region['center'])) == key, (model, material, key)

    for key, region in massage.items():
        index, origin = names[region['bone']]
        center = tuple(a + b for a, b in zip(origin, region['offset']))
        centers[key] = center
        assert math.isclose(math.sqrt(sum(x * x for x in region['normal'])), 1, abs_tol=.002)
        assert all(radius > 0 for radius in region['radii'])
        near = [weights for point, normal, weights in mesh if math.dist(point, center) < .002
                and sum(a * b for a, b in zip(normal, region['normal'])) > .985]
        assert near, (model, material, key, 'marker must land on skin with the measured normal')
        if model.startswith('宝改-'):
            assert any(bone == index and weight >= .24 for weights in near for bone, weight in weights), (model, key)
        assert nearest(dirt_scores(center)) == DIRT_FOR_MASSAGE.get(key, key), (model, material, key)
        if key in FRONT | REAR:
            direction = 1 if key in FRONT else -1
            assert center[2] * direction > 0 and region['normal'][2] * direction > .5
            assert facing((0, center[1], 40 * direction), center, region), (model, key)
            assert not facing((0, center[1], -40 * direction), center, region), (model, key)
        if key.startswith(('left', 'right')):
            assert center[0] * (1 if key.startswith('left') else -1) > 0

    for key, center in centers.items():
        camera = tuple(p + n * 40 for p, n in zip(center, massage[key]['normal']))
        assert nearest(massage_scores(center, camera)) == key, (model, material, key)
        if key in FRONT | REAR:
            opposite = REAR if key in FRONT else FRONT
            assert nearest(massage_scores(center, (0, center[1], 40 if key in FRONT else -40))) not in opposite

    assignments = Counter()
    dirt_inner = 0
    for point, normal, _ in mesh:
        scores = dirt_scores(point)
        winner = nearest(scores)
        assert winner, (model, material, point, 'uncovered dirt vertex')
        assignments[winner] += 1
        dirt_inner += scores[winner] <= .8
        massage_winner = nearest(massage_scores(point))
        assert massage_winner, (model, material, point, 'uncovered massage vertex')
        x, y, z = point
        if y < 10.35 and abs(x) > .05:
            opposite = 'right' if x > 0 else 'left'
            assert not winner.startswith(opposite), (model, material, point, winner)
            assert not massage_winner.startswith(opposite), (model, material, point, massage_winner)
            if abs(normal[0]) > .55 and x * normal[0] > 0:
                side_hit = nearest(massage_scores(point, (40 if x > 0 else -40, y, z)))
                assert not side_hit or not side_hit.startswith(opposite), (model, material, point, side_hit)
        if y >= 11.4 and abs(x) < 1.02 and abs(z) > .25 and z * normal[2] > 0 and abs(normal[2]) > .5:
            front = z > 0
            torso_hit = nearest(massage_scores(point, (0, y, 40 if front else -40)))
            assert torso_hit not in (REAR if front else FRONT), (model, material, point, torso_hit)
            if y <= 15.75:
                opposite = ('back', 'waist') if front else ('chest', 'abdomen')
                assert winner not in opposite, (model, material, point, winner)
    assert set(assignments) == set(dirt)
    assert dirt_inner / len(mesh) >= .93
    ymin, ymax = min(v[0][1] for v in mesh), max(v[0][1] for v in mesh)
    print(f'{model} | {material} | y=[{ymin:.4f}, {ymax:.4f}] | dirt and massage {len(mesh)}/{len(mesh)} (100.00%), '
          f'dirt inner {dirt_inner/len(mesh):.2%} | {len(centers)} bone, normal and center hits')
    print('  nearest dirt region: ' + ', '.join(f'{key}={assignments[key]}' for key in dirt))


def verify():
    config_dir = ROOT / 'kubejs/config'
    skin_cfg = read_config('skin_care.json')
    massage_cfg = read_config('massage_regions.json')
    assert set(skin_cfg['models']) == set(massage_cfg['models']) == set(MODELS)
    assert skin_cfg['overlayLimit'] == 16
    for model, (file, counts, suffix) in MODELS.items():
        skin = skin_cfg['models'][model]
        massage = massage_cfg['models'][model]
        assert set(materials(skin)) == set(materials(massage)) == set(counts)
        garments = skin.get('garments', {})
        material_names = set(counts) | {region['material'] for region in garments.values()}
        meshes, bones = read_materials(ROOT / '3d-skin/EntityPlayer' / model / file, material_names)
        names = {name: (index, position) for index, (name, position, _) in enumerate(bones)}
        verify_weights(model, meshes, names)
        dirt_regions, massage_regions = skin['regions'], massage['regions']
        for key, region in {**dirt_regions, **garments}.items():
            assert region['deposition'] in skin_cfg['deposition']
            assert all(layer in skin['layers'] for layer in region.get('coveredBy', []))
            if key in garments:
                assert region['layer'] in skin['layers']
                radius = skin_cfg['deposition'][region['deposition']]['radius']
                radii = [r * radius for r in region['radii']]
                inside = sum(score(point, region['center'], radii) < 1 for point, _, _ in meshes[region['material']])
                assert inside >= 10, (model, key, region['material'], inside)
        assert {key: region['bone'] for key, region in massage_regions.items()} == expected_bones(model, suffix)
        assert set(dirt_regions) == {DIRT_FOR_MASSAGE.get(key, key) for key in massage_regions}
        assert len(dirt_regions) == 12
        assert all(region.get('material', skin.get('material')) in counts for region in dirt_regions.values())
        assert all('material' not in region or region['material'] in counts for region in massage_regions.values())
        verified = set()
        for material, count in counts.items():
            mesh = meshes[material]
            assert len(mesh) == count
            dirt = {key: r for key, r in dirt_regions.items() if r.get('material', skin.get('material')) == material}
            local = {key: r for key, r in massage_regions.items() if r.get('material', material) == material}
            verify_material(model, material, mesh, names, dirt, local)
            verified.update(local)
        assert verified == set(massage_regions)


if __name__ == '__main__':
    verify()
