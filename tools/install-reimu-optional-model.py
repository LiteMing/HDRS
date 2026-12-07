"""Install the optional B model from a local copy of the ReSt Reimu variant."""

import argparse
import hashlib
from pathlib import Path
import shutil
import tempfile


MODEL = "博麗霊夢 ver3.00 · 触摸与战损"
FILES = ("model.pmx", "model.mmdskin.json", "れどめ.txt")
DIRECTORIES = ("tex", "anims")


def inventory(root):
    files = [root / name for name in FILES]
    for name in DIRECTORIES:
        folder = root / name
        if not folder.is_dir():
            raise ValueError(f"缺少目录 {folder}")
        files.extend(file for file in folder.rglob("*") if file.is_file())
    return [file.relative_to(root) for file in files]


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").digest()


def install(source, game_dir):
    files = inventory(source)
    with (source / "model.pmx").open("rb") as stream:
        if stream.read(4) != b"PMX ":
            raise ValueError("model.pmx 不是有效的 PMX 文件")
    models = game_dir / "3d-skin" / "EntityPlayer"
    target = models / MODEL
    if target.exists():
        if all((target / file).is_file() and digest(source / file) == digest(target / file) for file in files):
            return target
        raise ValueError(f"目标位置已有另一份模型 {target}")
    models.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=models) as staging:
        staged_model = Path(staging) / MODEL
        for file in files:
            staged_file = staged_model / file
            staged_file.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(source / file, staged_file)
        staged_model.rename(target)
    return target


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, required=True, help="本地已取得授权的 B 模型目录")
    parser.add_argument("--game-dir", type=Path, required=True, help="目标 Minecraft 实例目录")
    args = parser.parse_args()
    try:
        if not args.game_dir.is_dir():
            raise ValueError(f"游戏目录不存在 {args.game_dir}")
        print(install(args.source, args.game_dir))
    except (OSError, ValueError) as error:
        parser.exit(1, f"{error}\n")


if __name__ == "__main__":
    main()
