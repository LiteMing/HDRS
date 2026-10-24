"""Read-only, dependency-free typed NBT audit for the Cirno Stage 1 migration."""
import gzip
import hashlib
import io
import json
import struct
from pathlib import Path


class NbtReader:
    def __init__(self, data):
        self.stream = io.BytesIO(data)

    def read(self, count):
        value = self.stream.read(count)
        if len(value) != count:
            raise ValueError("Truncated NBT")
        return value

    def number(self, pattern):
        return struct.unpack(">" + pattern, self.read(struct.calcsize(pattern)))[0]

    def string(self):
        # Preserve exact modified-UTF8 bytes; all keys/state IDs used here are ASCII.
        return self.read(self.number("H"))

    def payload(self, kind):
        if kind in {1, 2, 3, 4, 5, 6}:
            return self.number({1: "b", 2: "h", 3: "i", 4: "q", 5: "f", 6: "d"}[kind])
        if kind == 8:
            return self.string()
        if kind in {7, 11, 12}:
            count = self.number("i")
            if count < 0:
                raise ValueError("Negative array length")
            if kind == 7:
                return self.read(count)
            return tuple(self.number("i" if kind == 11 else "q") for _ in range(count))
        if kind == 9:
            subtype, count = self.number("B"), self.number("i")
            if count < 0:
                raise ValueError("Negative list length")
            return subtype, tuple(self.payload(subtype) for _ in range(count))
        if kind == 10:
            compound = {}
            while True:
                subtype = self.number("B")
                if subtype == 0:
                    return compound
                name = self.string()
                if name in compound:
                    raise ValueError("Duplicate compound key")
                compound[name] = subtype, self.payload(subtype)
        raise ValueError(f"Unsupported NBT tag {kind}")


def load(path):
    reader = NbtReader(gzip.decompress(path.read_bytes()))
    kind, name = reader.number("B"), reader.string()
    assert kind == 10, "Root must be compound"
    value = reader.payload(kind)
    assert reader.stream.read() == b"", "Unexpected trailing NBT bytes"
    return name, value


def value(compound, key):
    return compound[key.encode()][1]


def block_map(root):
    palette = value(root, "palette")[1]
    records = value(root, "blocks")[1]
    result = {}
    for record in records:
        pos = value(record, "pos")[1]
        assert pos not in result, f"Duplicate block {pos}"
        state = palette[value(record, "state")]
        result[pos] = state, {k: v for k, v in record.items() if k != b"state"}
    return result


def audit(pack):
    original_path = pack / "backups/cirno_stage1/level1.original.nbt"
    active_path = pack / "kubejs/data/touhou/structures/level1.nbt"
    original_name, original = load(original_path)
    active_name, active = load(active_path)
    assert original_name == active_name, "Root name changed"
    expected_original = "daa71d46300523429f983c0cb0666a87610e9537c25d0749ade77ade9e2366bd"
    assert hashlib.sha256(original_path.read_bytes()).hexdigest() == expected_original, "Backup hash changed"
    assert value(original, "size")[1] == (32, 17, 64)
    assert set(active) == set(original) | {b"Loquat"}, "Unexpected root fields"
    for key in original.keys() - {b"palette", b"blocks"}:
        assert original[key] == active[key], f"Root field changed: {key!r}"
    before, after = block_map(original), block_map(active)
    assert set(before) == set(after), "Block positions changed"
    assert len(before) == 34816, "Unexpected structure block count"
    logic_ids = {b"minecraft:command_block", b"minecraft:repeating_command_block",
                 b"minecraft:chain_command_block", b"minecraft:repeater", b"minecraft:structure_block"}
    removed, counts, commands = [], {}, []
    for pos, (state, record) in before.items():
        block_id = value(state, "Name")
        new_state, new_record = after[pos]
        if block_id in logic_ids:
            assert new_state == {b"Name": (8, b"minecraft:air")}, f"Logic not explicitly air: {pos}"
            assert b"nbt" not in new_record, f"Logic NBT remains: {pos}"
            assert new_record == {k: v for k, v in record.items() if k != b"nbt"}, f"Logic record changed: {pos}"
            removed.append(pos)
            name = block_id.decode()
            counts[name] = counts.get(name, 0) + 1
            if b"nbt" in record and b"Command" in record[b"nbt"][1]:
                commands.append({"position": pos, "command": value(record[b"nbt"][1], "Command").decode("utf-8", errors="replace")})
        else:
            assert state == new_state, f"Block state/Properties changed: {pos}"
            assert record == new_record, f"Block data/NBT changed: {pos}"
    assert len(removed) == 21, "Unexpected removed logic count"
    for state, record in after.values():
        assert value(state, "Name") not in logic_ids | {b"minecraft:redstone_block"}
        assert b"nbt" not in record or b"Command" not in record[b"nbt"][1]
    areas = value(value(active, "Loquat"), "Areas")[1]
    bounds = [(2,0,5,18,17,21), (7,0,9,23,17,25), (8,0,27,24,17,43), (13,0,46,19,17,52)]
    assert len(areas) == 4
    for index, area in enumerate(areas, 1):
        assert value(area, "Type") == b"minecraft:box"
        assert set(value(area, "Tags")[1]) == {b"yh_cirno_stage1", f"yh_cirno_trigger_{index}".encode()}
        assert tuple(value(area, "AABB")[1]) == bounds[index-1]
        assert value(value(area, "Data"), "Encounter") == str(index).encode()
    return {
        "block_records": len(before), "preserved_scene_records": len(before)-len(removed),
        "logic_replaced_with_explicit_air": counts, "loquat_areas": len(areas),
        "original_sha256": expected_original,
        "active_sha256": hashlib.sha256(active_path.read_bytes()).hexdigest(),
        "original_commands": commands,
    }


if __name__ == "__main__":
    import argparse
    parser = argparse.ArgumentParser()
    parser.add_argument("--pack", type=Path, default=Path(__file__).resolve().parents[2])
    parser.add_argument("--commands", action="store_true")
    args = parser.parse_args()
    result = audit(args.pack)
    if not args.commands:
        result.pop("original_commands")
    print(json.dumps(result, ensure_ascii=True, indent=2))
