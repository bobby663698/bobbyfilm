# -*- coding: utf-8 -*-
"""Windows 安装包入口：先清产物目录，再跑 electron 打包。
用法: python scripts/release_win.py
产物: apps/desktop/.release/x64/out/
"""
import os
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CLEAN = [
    ROOT / "apps/desktop/shell/dist",
    ROOT / "packages/bobbyfilm/editor/ui/dist",
]

for d in CLEAN:
    if d.exists():
        subprocess.run(["cmd", "/c", "rd", "/s", "/q", str(d)], check=False)
    d.mkdir(parents=True, exist_ok=True)
    print(f"cleared {d.relative_to(ROOT)}")

env = {k: v for k, v in os.environ.items() if k not in ("ELECTRON_RUN_AS_NODE", "NODE_OPTIONS")}
env["CSC_IDENTITY_AUTO_DISCOVERY"] = "false"
# GitHub 上的 builder 二进制（nsis / winCodeSign）在国内直连会超时，走镜像
env["ELECTRON_BUILDER_BINARIES_MIRROR"] = "https://npmmirror.com/mirrors/electron-builder-binaries/"
env["ELECTRON_MIRROR"] = "https://npmmirror.com/mirrors/electron/"
# 默认跳过 ffmpeg 与 headless 浏览器（GitHub 直连慢），node 走 npmmirror 拉进来给 CLI 用
if "--with-runtime" in sys.argv:
    pass
elif "--no-runtime" in sys.argv:
    env["BOBBYFILM_SKIP_RUNTIME"] = "all"
else:
    env["BOBBYFILM_NODE_DIST"] = "https://npmmirror.com/mirrors/node/v24.22.3"
    # 本机已备好的 ffmpeg/ffprobe（npm 镜像取的）与浏览器（Playwright 缓存改 revision）
    local_ffmpeg = Path(os.getenv("BOBBYFILM_TOOLS", "<tools-root>")) / "ffmpeg-win64"
    if (local_ffmpeg / "ffmpeg.exe").is_file():
        env["BOBBYFILM_FFMPEG_DIR"] = str(local_ffmpeg)
    local_browsers = Path(os.getenv("BOBBYFILM_TOOLS", "<tools-root>")) / "ms-playwright"
    if (local_browsers / "chromium_headless_shell-1248").is_dir():
        env["BOBBYFILM_BROWSERS_DIR"] = str(local_browsers)

# pnpm 在 corepack 缓存里只有 pnpm.cjs，生成 .cmd shim 让 release.mjs 的 execFileSync 能找到
local = Path(os.environ.get("LOCALAPPDATA", ""))
pnpm_cjs = sorted(local.glob("node/corepack/v1/pnpm/*/bin/pnpm.cjs"), reverse=True)
if pnpm_cjs:
    shim_dir = Path(os.environ.get("TEMP", ".")) / "bf-shims"
    shim_dir.mkdir(parents=True, exist_ok=True)
    shim = shim_dir / "pnpm.cmd"
    node_exe = shutil.which("node") or "node"
    shim.write_text(f'@echo off\r\n"{node_exe}" "{pnpm_cjs[0]}" %*\r\n', encoding="utf-8")
    env["PATH"] = f"{shim_dir}{os.pathsep}{env.get('PATH', '')}"
    env["BOBBYFILM_PNPM_CJS"] = str(pnpm_cjs[0])
    print(f"pnpm cjs -> {pnpm_cjs[0]}")

r = subprocess.run(
    ["node", "scripts/release.mjs", "--platform=win", "--arch=x64"],
    cwd=ROOT / "apps/desktop", env=env,
)
# CLI（bobbyfilm 包 + bobbyfilm.cmd）由 release.mjs 的 afterPack 调 apps/desktop/scripts/extract-cli.mjs 写入，
# 因此 win-unpacked 与安装包都自带；这里不再补第二步。
sys.exit(r.returncode)
