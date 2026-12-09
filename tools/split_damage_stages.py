"""Split whole-body PMX damage-stage UV morphs into per-part stage morphs.

For every stage morph listed in ``kubejs/config/battle_damage.json`` (``damageStageMorphs``) the UV offsets
are grouped by the part whose ``materials`` own each vertex and written as new UV morphs
``<stage morph prefix>·<part label>·<n>``. The original stage morphs become group morphs that drive the
per-part morphs at weight 1, so existing sliders keep working. Morph indices of existing morphs are
unchanged and new morphs are appended, so display frames and other group morphs stay valid.

It also writes each part's stage morph names and the rest-space voxel regions of its stage cuts to
``kubejs/config/battle_damage_regions.json``. battle_damage.json is not modified.

Usage (from the pack root):  python tools/split_damage_stages.py "<model name in battle_damage.json>" [--dry-run]
The original PMX is copied to mmdskin-backups/ before it is rewritten. Running it again on a split model is a no-op.
"""
import json
import os
import shutil
import struct
import sys
import time
from collections import defaultdict

CELL = 0.25


class Reader:
    def __init__(self, data):
        self.b, self.o = data, 0

    def take(self, fmt):
        v = struct.unpack_from(fmt, self.b, self.o)
        self.o += struct.calcsize(fmt)
        return v

    def skip(self, n):
        self.o += n

    def text(self, enc):
        (n,) = self.take("<i")
        s = self.b[self.o:self.o + n]
        self.o += n
        return s.decode("utf-16-le" if enc == 0 else "utf-8")


def idx_fmt(size, signed=True):
    return {1: "<b", 2: "<h", 4: "<i"}[size] if signed else {1: "<B", 2: "<H", 4: "<i"}[size]


def parse(data):
    r = Reader(data)
    if data[:4] != b"PMX ":
        raise ValueError("not a PMX file")
    r.skip(8)
    (n,) = r.take("<B")
    g = list(data[9:9 + n])
    r.skip(n)
    enc, add_uv, vis, tis, mis, bis, mos, ris = g[:8]
    for _ in range(4):
        r.text(enc)
    (vc,) = r.take("<i")
    positions = []
    bone_size = {0: bis, 1: 2 * bis + 4, 2: 4 * bis + 16, 3: 2 * bis + 4 + 36, 4: 4 * bis + 16}
    for _ in range(vc):
        positions.append(r.take("<3f"))
        r.skip(12 + 8 + 16 * add_uv)
        (w,) = r.take("<B")
        r.skip(bone_size[w] + 4)
    (ic,) = r.take("<i")
    indices = struct.unpack_from("<%d%s" % (ic, idx_fmt(vis, False)[1]), data, r.o)
    r.skip(ic * vis)
    (tc,) = r.take("<i")
    for _ in range(tc):
        r.text(enc)
    (mc,) = r.take("<i")
    materials = []
    for _ in range(mc):
        name = r.text(enc)
        r.text(enc)
        r.skip(16 + 12 + 4 + 12 + 1 + 16 + 4 + tis + tis + 1)
        (shared,) = r.take("<B")
        r.skip(tis if shared == 0 else 1)
        r.text(enc)
        (faces,) = r.take("<i")
        materials.append((name, faces))
    (bc,) = r.take("<i")
    for _ in range(bc):
        r.text(enc)
        r.text(enc)
        r.skip(12 + bis + 4)
        (flags,) = r.take("<H")
        r.skip(bis if flags & 1 else 12)
        if flags & 0x300:
            r.skip(bis + 4)
        if flags & 0x400:
            r.skip(12)
        if flags & 0x800:
            r.skip(24)
        if flags & 0x2000:
            r.skip(4)
        if flags & 0x20:
            r.skip(bis + 8)
            (links,) = r.take("<i")
            for _ in range(links):
                r.skip(bis)
                (limited,) = r.take("<B")
                if limited:
                    r.skip(24)
    morph_start = r.o
    (morph_count,) = r.take("<i")
    sizes = {0: mos + 4, 1: vis + 12, 2: bis + 28, 3: vis + 16, 4: vis + 16, 5: vis + 16, 6: vis + 16, 7: vis + 16,
             8: mis + 1 + 16 + 12 + 4 + 12 + 16 + 4 + 16 + 16 + 16, 9: mos + 4, 10: ris + 1 + 24}
    morphs = []
    for _ in range(morph_count):
        begin = r.o
        name = r.text(enc)
        english = r.text(enc)
        panel, kind = r.take("<BB")
        (count,) = r.take("<i")
        body = r.o
        r.skip(count * sizes[kind])
        morphs.append({"name": name, "english": english, "panel": panel, "kind": kind, "count": count,
                       "body": body, "raw": data[begin:r.o]})
    return {"enc": enc, "vis": vis, "mos": mos, "positions": positions, "indices": indices,
            "materials": materials, "morph_start": morph_start, "morph_end": r.o, "morphs": morphs}


def encode_text(s, enc):
    raw = s.encode("utf-16-le" if enc == 0 else "utf-8")
    return struct.pack("<i", len(raw)) + raw


def encode_morph(name, english, panel, kind, entries, enc):
    return encode_text(name, enc) + encode_text(english, enc) + struct.pack("<BBi", panel, kind, len(entries)) + b"".join(entries)


def main(argv, root=None):
    if len(argv) < 2:
        print(__doc__)
        return 2
    model_name, dry = argv[1], "--dry-run" in argv
    root = root or os.getcwd()
    cfg_path = os.path.join(root, "kubejs", "config", "battle_damage.json")
    cfg = json.load(open(cfg_path, encoding="utf-8"))
    model = cfg["models"][model_name]
    pmx_path = os.path.join(root, model["pmx"].replace("/", os.sep))
    data = open(pmx_path, "rb").read()
    pmx = parse(data)
    enc, vis, mos = pmx["enc"], pmx["vis"], pmx["mos"]
    names = [m["name"] for m in pmx["morphs"]]
    stage_names = model.get("damageStageMorphs") or []
    if not stage_names:
        raise SystemExit("model has no damageStageMorphs")

    material_of = {}
    cursor = 0
    vertex_materials = defaultdict(set)
    for mi, (mname, faces) in enumerate(pmx["materials"]):
        for v in pmx["indices"][cursor:cursor + faces]:
            vertex_materials[v].add(mname)
        cursor += faces
    for pid, part in model["parts"].items():
        for mname in part.get("materials", []):
            material_of[mname] = pid

    stage_kinds = [pmx["morphs"][names.index(s)]["kind"] for s in stage_names]
    if all(k == 0 for k in stage_kinds):
        print("already split; regenerating regions only")
        split = False
    elif any(k != 3 for k in stage_kinds):
        raise SystemExit("stage morphs must all be UV morphs (kind 3) before splitting")
    else:
        split = True

    per_part = defaultdict(lambda: defaultdict(list))  # part -> stage -> raw entries
    moved = defaultdict(lambda: defaultdict(set))       # part -> stage -> vertices
    if split:
        for si, sname in enumerate(stage_names):
            m = pmx["morphs"][names.index(sname)]
            for k in range(m["count"]):
                off = m["body"] + k * (vis + 16)
                v = struct.unpack_from(idx_fmt(vis, False), data, off)[0]
                owners = {material_of[x] for x in vertex_materials[v] if x in material_of}
                if len(owners) != 1:
                    raise SystemExit("vertex %d of %s belongs to %s; cannot split cleanly" % (v, sname, owners or "no part"))
                pid = owners.pop()
                per_part[pid][si].append(data[off:off + vis + 16])
                moved[pid][si].add(v)
    else:
        for si, sname in enumerate(stage_names):
            group = pmx["morphs"][names.index(sname)]
            for k in range(group["count"]):
                sub, _ = struct.unpack_from(idx_fmt(mos) + "f", data, group["body"] + k * (mos + 4))
                m = pmx["morphs"][sub]
                pid = m["english"].split(" ")[1]
                for j in range(m["count"]):
                    off = m["body"] + j * (vis + 16)
                    moved[pid][si].add(struct.unpack_from(idx_fmt(vis, False), data, off)[0])

    # Regions: voxels holding vertices of triangles cut on every corner, so partial edge triangles stay intact.
    regions = {}
    for pid, stages in moved.items():
        rows = []
        for si in range(len(stage_names)):
            cut = stages.get(si, set())
            cells = set()
            tri = pmx["indices"]
            for t in range(0, len(tri), 3):
                a, b, c = tri[t], tri[t + 1], tri[t + 2]
                if a in cut and b in cut and c in cut:
                    for v in (a, b, c):
                        p = pmx["positions"][v]
                        cells.add(tuple(int((p[i]) // CELL) for i in range(3)))
            rows.append([n for cell in sorted(cells) for n in cell])
        regions[pid] = rows
    prefix = stage_names[0].split(" ")[0].split("·")[0]
    stage_morphs = {pid: ["%s·%s·%d" % (prefix, model["parts"][pid].get("label", pid), si + 1)
                          for si in range(len(stage_names))] for pid in sorted(moved)}
    for pid in sorted(moved):
        print(pid, [len(moved[pid].get(si, ())) for si in range(len(stage_names))],
              "verts; cells", [len(r) // 3 for r in regions[pid]])

    if dry:
        return 0
    if split:
        morphs = [m["raw"] for m in pmx["morphs"]]
        appended = []
        new_index = {}
        for pid in sorted(per_part):
            for si in range(len(stage_names)):
                entries = per_part[pid].get(si)
                if not entries:
                    continue
                new_index[(pid, si)] = len(morphs) + len(appended)
                appended.append(encode_morph(stage_morphs[pid][si], "damage %s %d" % (pid, si + 1), 4, 3, entries, enc))
        for si, sname in enumerate(stage_names):
            i = names.index(sname)
            entries = [struct.pack(idx_fmt(mos) + "f", new_index[(pid, si)], 1.0)
                       for pid in sorted(per_part) if (pid, si) in new_index]
            old = pmx["morphs"][i]
            morphs[i] = encode_morph(old["name"], old["english"], old["panel"], 0, entries, enc)
        if len(morphs) + len(appended) >= (1 << (8 * mos - 1)):
            raise SystemExit("too many morphs for the morph index size")
        out = (data[:pmx["morph_start"]] + struct.pack("<i", len(morphs) + len(appended)) + b"".join(morphs)
               + b"".join(appended) + data[pmx["morph_end"]:])
        backup_dir = os.path.join(root, "mmdskin-backups")
        os.makedirs(backup_dir, exist_ok=True)
        backup = os.path.join(backup_dir, "%s-before-stage-split-%s.pmx" % (
            model_name.replace("·", "_").replace(" ", "_"), time.strftime("%Y%m%d-%H%M%S")))
        shutil.copyfile(pmx_path, backup)
        check = parse(out)
        assert [m["name"] for m in check["morphs"]][:len(names)] == names
        with open(pmx_path, "wb") as f:
            f.write(out)
        print("backup", backup)
        print("wrote", pmx_path, len(data), "->", len(out), "bytes,", len(appended), "morphs added")

    regions_path = os.path.join(root, "kubejs", "config", "battle_damage_regions.json")
    all_regions = json.load(open(regions_path, encoding="utf-8")) if os.path.exists(regions_path) else {}
    all_regions[model_name] = {"cell": CELL, "parts": {pid: {"morphs": stage_morphs[pid], "cells": regions[pid]}
                                                       for pid in sorted(regions)}}
    with open(regions_path, "w", encoding="utf-8", newline="\n") as f:
        json.dump(all_regions, f, ensure_ascii=False, separators=(",", ":"))
        f.write("\n")
    print("updated", regions_path)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
