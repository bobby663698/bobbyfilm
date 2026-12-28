# -*- coding: utf-8 -*-
"""Windows 安装包入口：先清产物目录，再跑 electron 打包。
用法: python scripts/release_win.py [--official | --no-official] [--feed=https://下载域名/desktop] [--with-runtime | --no-runtime]
产物: apps/desktop/.release/win-x64/out/

默认按官方构建（--official）：更新源取 packages/bobbyfilm/product.official.json 的 desktop.updates，
或由 --feed= / 环境变量 BOBBYFILM_UPDATES_URL 给出；没有可用更新源会直接报错，不会悄悄打成不能在线更新的包。
--no-official 用 product.json（更新源为空：设置里在线更新显示为关闭）。"""
import os
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OFFICIAL = "--no-official" not in sys.argv
FEED = next((a.split("=", 1)[1].strip() for a in sys.argv if a.startswith("--feed=") and "=" in a), "")

def ffmpeg_new_enough(exe, minimum=(5, 1)):
    """A local ffmpeg is only usable if `ffmpeg -version` reports at least minimum.
    Old builds (e.g. the 2018 N-92722 that ships in some mirrors) lack -fps_mode and
    break exports; their version line has no 'ffmpeg version X.Y' number at all."""
    import re, subprocess
    try:
        out = subprocess.run([str(exe), "-version"], capture_output=True, text=True, timeout=10).stdout
    except Exception:
        return False
    m = re.search(r"ffmpeg version (\d+)(?:\.(\d+))?", out)
    if not m:
        return False
    return (int(m.group(1)), int(m.group(2) or 0)) >= minimum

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
# npm pack / electron-builder write big temp files (hundreds of MB). On a machine where C: is full they fail with
# ENOSPC even when the build output is on another drive. Put every temp/cache on a data drive with room instead.
tmp_drive = None
for letter in "DEFG":
    drive = Path(f"{letter}:\\")
    if not drive.exists():
        continue
    try:
        if shutil.disk_usage(drive).free >= 2 * 1024**3:
            tmp_drive = drive
            break
    except OSError:
        pass
if tmp_drive:
    build_tmp = tmp_drive / "bobbyfilm-build-tmp"
    (build_tmp / "npm-cache").mkdir(parents=True, exist_ok=True)
    env["TMP"] = env["TEMP"] = env["TMPDIR"] = str(build_tmp)
    env["npm_config_cache"] = str(build_tmp / "npm-cache")
    print(f"build temp -> {build_tmp}")
# GitHub 上的 builder 二进制（nsis / winCodeSign）在国内直连会超时，走镜像
env["ELECTRON_BUILDER_BINARIES_MIRROR"] = "https://npmmirror.com/mirrors/electron-builder-binaries/"
# npmmirror 的 electron 二进制会间歇 502；华为云镜像稳定，且本地缓存可命中
env["ELECTRON_MIRROR"] = "https://mirrors.huaweicloud.com/electron/"
# 默认跳过 ffmpeg 与 headless 浏览器（GitHub 直连慢），node 走 npmmirror 拉进来给 CLI 用
if "--with-runtime" in sys.argv:
    pass
elif "--no-runtime" in sys.argv:
    env["BOBBYFILM_SKIP_RUNTIME"] = "all"
else:
    env["BOBBYFILM_NODE_DIST"] = "https://npmmirror.com/mirrors/node/v24.22.3"
    # 本机已备好的 ffmpeg/ffprobe（npm 镜像取的）与浏览器（Playwright 缓存改 revision）
    # 只有版本够新才用本地的：很多镜像的 "ffmpeg-win64" 其实是 2018 年老版（无 -fps_mode），
    # 用了它导出会坏。不合格就让 release.mjs 按钉死的 9.0.2 从 gyan.dev 下载。
    # 指名道姓给的（BOBBYFILM_FFMPEG_DIR / BOBBYFILM_BROWSERS_DIR）先看：那是人自己指的。
    given_ffmpeg = os.getenv("BOBBYFILM_FFMPEG_DIR")
    if given_ffmpeg:
        local_ffmpeg = Path(given_ffmpeg)
        if (local_ffmpeg / "ffmpeg.exe").is_file() and ffmpeg_new_enough(local_ffmpeg / "ffmpeg.exe"):
            env["BOBBYFILM_FFMPEG_DIR"] = str(local_ffmpeg)
            print(f"ffmpeg as it was given: {local_ffmpeg}")
        else:
            print(f"the ffmpeg given is missing or too old: {local_ffmpeg}")
    else:
        local_ffmpeg = Path(os.getenv("BOBBYFILM_TOOLS", "<tools-root>")) / "ffmpeg-win64"
        if (local_ffmpeg / "ffmpeg.exe").is_file() and ffmpeg_new_enough(local_ffmpeg / "ffmpeg.exe"):
            env["BOBBYFILM_FFMPEG_DIR"] = str(local_ffmpeg)
        else:
            print("local ffmpeg missing or too old; release will fetch the pinned 9.0.2")
    given_browsers = os.getenv("BOBBYFILM_BROWSERS_DIR")
    if given_browsers:
        env["BOBBYFILM_BROWSERS_DIR"] = given_browsers
        print(f"browsers as they were given: {given_browsers}")
    else:
        local_browsers = Path(os.getenv("BOBBYFILM_TOOLS", "<tools-root>")) / "ms-playwright"
        if (local_browsers / "chromium_headless_shell-1248").is_dir():
            env["BOBBYFILM_BROWSERS_DIR"] = str(local_browsers)

# pnpm 在 corepack 缓存里只有 pnpm.cjs，生成 .cmd shim 让 release.mjs 的 execFileSync 能找到
local = Path(os.environ.get("LOCALAPPDATA", ""))
pnpm_cjs = sorted(local.glob("node/corepack/v1/pnpm/*/bin/pnpm.cjs"), reverse=True)
if pnpm_cjs:
    shim_dir = Path(env.get("TEMP", os.environ.get("TEMP", "."))) / "bf-shims"
    shim_dir.mkdir(parents=True, exist_ok=True)
    shim = shim_dir / "pnpm.cmd"
    node_exe = shutil.which("node") or "node"
    shim.write_text(f'@echo off\r\n"{node_exe}" "{pnpm_cjs[0]}" %*\r\n', encoding="utf-8")
    env["PATH"] = f"{shim_dir}{os.pathsep}{env.get('PATH', '')}"
    env["BOBBYFILM_PNPM_CJS"] = str(pnpm_cjs[0])
    print(f"pnpm cjs -> {pnpm_cjs[0]}")

if FEED:
    env["BOBBYFILM_UPDATES_URL"] = FEED
    print(f"update feed: {FEED}")
elif OFFICIAL:
    print("update feed: from packages/bobbyfilm/product.official.json (or --feed= / BOBBYFILM_UPDATES_URL)")
else:
    print("update feed: none (--no-official)")

r = subprocess.run(
    ["node", "scripts/release.mjs", "--platform=win", "--arch=x64"] + (["--official"] if OFFICIAL else []),
    cwd=ROOT / "apps/desktop", env=env,
)
# CLI（bobbyfilm 包 + bobbyfilm.cmd）由 release.mjs 的 afterPack 调 apps/desktop/scripts/extract-cli.mjs 写入，
# 因此 win-unpacked 与安装包都自带；这里不再补第二步。
sys.exit(r.returncode)
