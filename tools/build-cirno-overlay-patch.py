"""Preserve the deployed customized JAR; replace only a verified compiled overlay class."""
import argparse
import copy
import hashlib
import json
import re
import subprocess
import zipfile
from pathlib import Path

CLASS = "vibe/liteming/dynamicstage/stage/StageArenaSnapshot.class"
MODS = "META-INF/mods.toml"
BASE_SHA256 = "ad20fb1091dfb4c7c00cf843b7b5156664020f8189ec5be7bdc75545c98336b6"
COMPILED_SHA256 = "5e5d1a99f2fce92a90192f2138bf8657439fa8103601af7dfa1c11fbbfceb647"
VERSION = "1.6.5-cirno.2"


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def method_sections(javap, jar):
    result = subprocess.run([str(javap), "-classpath", str(jar), "-c", "-p",
                             "vibe.liteming.dynamicstage.stage.StageArenaSnapshot"],
                            capture_output=True, check=True)
    source = result.stdout.decode("utf-8", errors="replace").replace("\r\n", "\n")
    sections = {}
    current = "preamble"
    for line in source.splitlines():
        if re.match(r"^  (public|private|protected|static).*[;{]$", line):
            current = line
        sections.setdefault(current, []).append(line)
    return sections


def main():
    pack = Path(__file__).resolve().parents[1]
    parser = argparse.ArgumentParser()
    parser.add_argument("--base", type=Path, default=pack / "mods/backup/dstage-forge-1.6.5-cirno-base-20261015.jar")
    parser.add_argument("--compiled", type=Path, default=Path("D:/IdeaProjects/Dynamic-Stage-cirno-runtime/forge/build/libs/dstage-forge-1.6.5-cirno.1.jar"))
    parser.add_argument("--output", type=Path, default=Path("D:/IdeaProjects/Dynamic-Stage-cirno-runtime/forge/build/libs/dstage-forge-1.6.5-cirno.2.jar"))
    parser.add_argument("--javap", type=Path, default=Path("C:/Program Files/Eclipse Adoptium/jdk-17.0.16.8-hotspot/bin/javap.exe"))
    args = parser.parse_args()
    assert sha(args.base) == BASE_SHA256, "Unexpected customized base JAR"
    assert sha(args.compiled) == COMPILED_SHA256, "Unexpected compiled patch JAR"
    assert args.output.resolve() not in {args.base.resolve(), args.compiled.resolve()}
    old_methods, new_methods = method_sections(args.javap, args.base), method_sections(args.javap, args.compiled)
    assert old_methods.keys() == new_methods.keys(), "Class signatures changed"
    changed_methods = [k for k in old_methods if old_methods[k] != new_methods[k]]
    assert len(changed_methods) == 1 and " void overlay(" in changed_methods[0], changed_methods
    assert "boolean" in changed_methods[0]
    assert any("LoquatArenaCompat.clearAreas" in line for line in new_methods[changed_methods[0]])
    with zipfile.ZipFile(args.base) as base, zipfile.ZipFile(args.compiled) as compiled:
        assert not any(re.search(r"META-INF/.*\.(SF|RSA|DSA)$", name, re.I) for name in base.namelist()), "Signed JAR requires a different workflow"
        metadata = base.read(MODS)
        metadata, count = re.subn(rb'(?m)^version="1\.6\.5"', ('version="' + VERSION + '"').encode(), metadata)
        assert count == 1, "Unexpected base version metadata"
        replacement = compiled.read(CLASS)
        with zipfile.ZipFile(args.output, "w") as output:
            for info in base.infolist():
                data = replacement if info.filename == CLASS else metadata if info.filename == MODS else base.read(info)
                output.writestr(copy.copy(info), data)
        with zipfile.ZipFile(args.output) as output:
            assert base.namelist() == output.namelist(), "Archive entries changed"
            assert output.testzip() is None
            changed_entries = [name for name in base.namelist() if base.read(name) != output.read(name)]
            assert set(changed_entries) == {CLASS, MODS}, changed_entries
    print(json.dumps({"output": str(args.output), "version": VERSION,
                      "sha256": sha(args.output), "changed_methods": changed_methods,
                      "changed_entries": changed_entries,
                      "all_other_entries_preserved": True}, indent=2))


if __name__ == "__main__":
    main()
