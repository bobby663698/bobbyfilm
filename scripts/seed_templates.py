# -*- coding: utf-8 -*-
"""把 8 套合规模板装进本机项目库，让离线也有能打开、能渲染的项目。
用法: python scripts/seed_templates.py [--dest <项目库目录>] [--force]
默认项目库: ~/Videos/BobbyFilm/Projects（与 bobbyfilm doctor 显示的 Projects 一致）
"""
import json
import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "templates"
dest = Path.home() / "Videos" / "BobbyFilm" / "Projects"
force = "--force" in sys.argv
if "--dest" in sys.argv:
    dest = Path(sys.argv[sys.argv.index("--dest") + 1])

dest.mkdir(parents=True, exist_ok=True)
made, skipped = [], []
for folder in sorted(p for p in SRC.iterdir() if (p / "meta.json").is_file()):
    meta = json.loads((folder / "meta.json").read_text(encoding="utf-8"))
    target = dest / meta["name"]
    if target.exists() and not force:
        skipped.append(meta["name"])
        continue
    if target.exists():
        shutil.rmtree(target, ignore_errors=True)
    shutil.copytree(folder, target)
    # 项目库里的项目要有自己的 id 与 .bobbyfilm 目录（Editor 打开时补，但先建好更稳）
    (target / ".bobbyfilm").mkdir(exist_ok=True)
    made.append(meta["name"])

print(f"项目库: {dest}")
print(f"新增 {len(made)}: {'、'.join(made) if made else '（无）'}")
print(f"跳过 {len(skipped)}: {'、'.join(skipped) if skipped else '（无）'}")
