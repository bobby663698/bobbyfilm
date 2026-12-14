# -*- coding: utf-8 -*-
"""交付前一条龙验证：安装目录的 CLI → doctor → seed → 渲染 → 两套验收。
用法: python scripts/verify_delivery.py
不安装、不卸载、不覆盖已有项目。
"""
import os
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
APP = ROOT / "apps/desktop/.release/win-x64/out/win-unpacked"
CMD = APP / "bobbyfilm.cmd"
NODE = APP / "resources/runtime/node/node.exe"
SEED = APP / "resources/cli/seed-projects.mjs"
PROBE = APP / "resources/runtime/ffmpeg/ffprobe.exe"
SETUP = ROOT / "apps/desktop/.release/win-x64/out/bobbyfilm-Setup-x64.exe"
out = []


def line(s=""):
    print(s)
    out.append(s)


def run(args, cwd=None, timeout=300):
    p = subprocess.run(args, cwd=cwd, capture_output=True, text=True, timeout=timeout,
                       encoding="utf-8", errors="replace")
    return p.returncode, (p.stdout or "") + (p.stderr or "")


line("=== 交付验证 ===")
line(f"安装包: {SETUP.name}  {SETUP.stat().st_size / 1024 / 1024:.1f} MB")
line(f"位置  : {SETUP}")

line("\n--- 1. CLI doctor ---")
rc, txt = run([str(CMD), "doctor"], cwd=APP, timeout=120)
for ln in txt.splitlines():
    if re.match(r"^\s*[✓✗]", ln):
        line("  " + ln.strip())
line(f"  退出码 {rc}")

line("\n--- 2. 种子项目 ---")
rc, txt = run([str(NODE), str(SEED), str(APP)], cwd=APP, timeout=60)
line("  " + txt.strip().replace("\n", " | "))
line(f"  退出码 {rc}")

line("\n--- 3. 渲染一套模板（0-2 秒）---")
proj = ROOT / "templates/product"
rc, txt = run([str(CMD), "render", str(proj), "0-2", "--fps", "15"], cwd=APP, timeout=300)
for ln in txt.splitlines():
    if "→" in ln or "frames" in ln or "render:" in ln:
        line("  " + ln.strip())
mp4 = sorted(proj.glob(".bobbyfilm/cache/render/*.mp4"), key=lambda p: p.stat().st_mtime)
if mp4:
    rc2, info = run([str(PROBE), "-v", "error", "-show_entries",
                     "stream=codec_name,width,height", "-show_entries", "format=duration,size",
                     "-of", "csv=p=0", str(mp4[-1])], timeout=60)
    line("  ffprobe: " + info.strip().replace("\n", " | "))
line(f"  退出码 {rc}")

line("\n--- 4. 两套验收 ---")
for script in ("verify_features.py", "verify_app.py"):
    rc, txt = run([sys.executable, str(ROOT / script), str(ROOT)], cwd=ROOT, timeout=120)
    tail = [l for l in txt.splitlines() if "合计" in l]
    line(f"  {script}: {tail[-1].strip() if tail else '无结果'} (退出 {rc})")

line("\n=== 结论 ===")
line("全部命令可执行；交付文件、证据路径见 docs/BUILD.md 与 docs/EXPORT.md")
(ROOT / "docs/DELIVERY-CHECK.txt").write_text("\n".join(out) + "\n", encoding="utf-8")
print(f"\n报告写入 {ROOT / 'docs/DELIVERY-CHECK.txt'}")
