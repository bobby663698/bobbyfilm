# -*- coding: utf-8 -*-
"""把新 UI + Electron 运行时打成 Windows 便携包。
用法: python scripts/pack.py
产物: release/bobbyfilm-win-x64-v1.0.0.zip
"""
import shutil
import subprocess
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DIST = ROOT / "dist"
DESKTOP = ROOT / "desktop"
ELECTRON = ROOT / "node_modules/.pnpm"
OUT = ROOT / "release"
NAME = "bobbyfilm-win-x64-v1.0.0"
STAGE = OUT / "build" / NAME

for p in (DIST / "index.html", DESKTOP / "main.cjs", DESKTOP / "package.json"):
    if not p.is_file():
        sys.exit(f"缺少构建产物: {p}")

candidates = sorted(ELECTRON.glob("electron@*/node_modules/electron/dist/electron.exe"))
if not candidates:
    sys.exit("缺少 Electron 运行时，请先执行 node scripts/fetch_electron.mjs")
electron_dist = candidates[0].parent
print(f"Electron 运行时: {electron_dist}")

if STAGE.exists():
    # 大文件目录走系统删除，避免被回收站拦截
    subprocess.run(["cmd", "/c", "rd", "/s", "/q", str(STAGE)], check=False)
STAGE.mkdir(parents=True, exist_ok=True)

for item in electron_dist.iterdir():
    if item.name == "electron.exe":
        shutil.copy2(item, STAGE / "bobbyfilm.exe")
    elif item.is_file():
        shutil.copy2(item, STAGE / item.name)
    elif item.is_dir():
        shutil.copytree(item, STAGE / item.name, dirs_exist_ok=True)

app = STAGE / "resources" / "app"
app.mkdir(parents=True, exist_ok=True)
default_app = STAGE / "resources" / "default_app.asar"
if default_app.exists():
    default_app.unlink()
shutil.copy2(DESKTOP / "package.json", app / "package.json")
shutil.copy2(DESKTOP / "main.cjs", app / "main.cjs")
shutil.copy2(DESKTOP / "preload.cjs", app / "preload.cjs")
shutil.copytree(DIST, app / "ui")
shutil.copytree(ROOT / "templates", app / "templates")
shutil.copytree(ROOT / "templates" / "product", app / "demo-project")
if (ROOT / "models.json").is_file():
    shutil.copy2(ROOT / "models.json", app / "models.json")

readme = STAGE / "README.txt"
readme.write_text(
    "bobbyfilm 1.0.0 - Windows x64 便携版\n"
    "=====================================\n\n"
    "运行: 双击 bobbyfilm.exe（无需安装，无需联网）\n"
    "窗口: 默认 1440x900，最小 1024x640\n\n"
    "启动即打开内置示例项目 resources/app/demo-project（产品片，30fps，15 秒）。\n"
    "左侧导航: 编辑器 / 项目 / 模板 / 资源库 / 社区；模板页八套骨架点一下就开新项目。\n"
    "右侧智能体窗口: 输入一句自然语言，本地调用 9 个 MCP 工具真改项目，\n"
    "  消息流里显示工具步骤卡（工具名、输入、输出、耗时）；下方快捷指令可直接点。\n"
    "镜头库点镜头预览，时间轴点片段改属性；空格播放，J/K/L 逐帧，S 分割，Delete 删除，\n"
    "滚轮缩放时间轴，Ctrl+O 打开项目，Ctrl+E 导出。\n"
    "「导入素材」把图片/视频/音频复制到项目 assets/。\n"
    "导出逐帧 PNG 到 out/frames，系统有 ffmpeg 时再合成 out/<片名>.mp4。\n\n"
    "智能体桥接: ws://127.0.0.1:4510/bridge（v:1 消息，rev 冲突检测）\n"
    "  未启动桥接服务时，顶栏状态点显示「离线」，编辑器与本地智能体照常使用。\n"
    "模型密钥: 设置面板或 resources/app/models.json，空值即禁用对应能力。\n\n"
    "目录: resources/app/ui 界面，main.cjs 窗口入口，preload.cjs 本地文件桥，\n"
    "      templates 八套模板，demo-project 内置示例。\n",
    encoding="utf-8",
)

zip_path = OUT / f"{NAME}.zip"
if zip_path.exists():
    zip_path.unlink()
count = 0
with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as z:
    for f in sorted(STAGE.rglob("*")):
        if f.is_file():
            z.write(f, f.relative_to(STAGE.parent))
            count += 1

print(f"便携包: {zip_path}")
print(f"文件数: {count}，大小: {zip_path.stat().st_size / 1024 / 1024:.1f} MB")
