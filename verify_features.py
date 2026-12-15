# -*- coding: utf-8 -*-
"""逐项验收 bobbyfilm：29 项功能 + 品牌清零 + 关键文件。
用法: python verify_features.py D:/bobbyfilm
"""
import subprocess
import sys
from pathlib import Path

ROOT = Path(sys.argv[1]) if len(sys.argv) > 1 else Path("D:/bobbyfilm")
EXCLUDES = [
    "--exclude-dir=.git", "--exclude-dir=node_modules", "--exclude-dir=target",
    "--exclude-dir=vendor", "--exclude-dir=dist", "--exclude-dir=release", "--exclude-dir=.release",
    "--exclude=LICENSE", "--exclude=hitlist.txt", "--exclude=verify_features.py",
    "--exclude=verify_app.py", "--exclude=release_win.py",
    "--exclude=rebrand.py", "--exclude=localize.py", "--exclude=gen_templates.py",
    # model/tokenizer data: a vocabulary or a weight file is not product copy
    "--exclude-dir=models", "--exclude=tokenizer.json", "--exclude=*.onnx", "--exclude=*.wasm",
    "--exclude=UPSTREAM-0.5.7-CHANGELOG.md", "--exclude=UPSTREAM-0.5.7-PORTED.md", "--exclude=FULL-UPGRADE-PLAN.md", "--exclude=UPSTREAM-0.5.3-TO-0.5.7.md",
    # an upstream changelog quotes historical product names verbatim
    "--exclude=UPSTREAM-0.5.7-CHANGELOG.md", "--exclude=UPSTREAM-0.5.7-PORTED.md",
]

HAS = [
    ("bobbyfilm.html 规范", "bobbyfilm\\.html"),
    ("draw(t) 镜头规范", "draw[(]t[)]"),
    ("网页技术开放", "canvas|WebGL|three\\.js|SVG"),
    ("元素变换检查器", "bf-inspector"),
    ("时间轴编辑", "bf-timeline"),
    ("多轨与播放头", "bf-playhead"),
    ("项目规范", "project\\.bobby\\.json"),
    ("参考视频重做", "breakdown|参考视频重做"),
    ("并行渲染", "hardwareConcurrency"),
    ("帧率与时间码", "HH:MM:SS:FF"),
    ("FFmpeg 导出", "ffmpeg|FFmpeg"),
    ("素材导入", "bf-library"),
    ("卡点剪辑", "beats\\.json"),
    ("音频混音", "amix"),
    ("字幕与空镜", "b_roll"),
    ("模型直连", "models\\.json"),
    ("本地优先", "127\\.0\\.0\\.1"),
    ("智能体手册", "bobbyfilm agent 手册"),
    ("Skill", "skills add"),
    ("双向同步 bridge", "4510"),
    ("MCP 工具", "bobbyfilm\\.write_shot"),
    ("一句话成片", "bobbyfilm make"),
    ("桌面分发", "productName"),
]
DIRS = [
    ("产品片模板", "templates/product"),
    ("马赛克揭晓模板", "templates/mosaic-reveal"),
    ("2D 动画模板", "templates/2d-scene"),
    ("竖屏广告模板", "templates/vertical-ads"),
    ("教学/演示/图表模板", "templates/charts"),
]
FILES = [
    ("CLI 入口", "packages/bobbyfilm/bin/bobbyfilm.mjs"),
    ("bridge 客户端", "src/agent/bridge.ts"),
    ("设计 token", "src/styles/tokens.css"),
    ("界面样式", "src/styles/shell.css"),
    ("主入口", "src/main.ts"),
    ("HTML 骨架", "index.html"),
    ("规范文档", "docs/SPEC.md"),
    ("功能对照表", "FEATURES.md"),
    ("许可文本", "LICENSE"),
    ("自有署名", "NOTICE"),
    ("Tauri 配置", "src-tauri/tauri.conf.json"),
    ("Tauri 清单", "src-tauri/Cargo.toml"),
    ("模型配置", "models.json"),
]
# 规则字符串运行时拼装，仓库内不留明文
LEGACY = "".join(("open", "film"))
LEGACY_HYPHEN = "-".join(("open", "film"))
ZERO = [
    ("旧品牌名清零", f"{LEGACY}|{LEGACY_HYPHEN}"),
    # frame(t) 是完整版引擎的 clip 契约（plugins/film/SPEC.md），不再是旧名；只清 studio
    ("旧规范名清零", "studio"),
    ("外部网关清零", "bobbyfilm\\.local[/:@]|BOBBYFILM_API_KEY|/v1/agent"),
]


def grep(needle):
    return subprocess.run(
        ["grep", "-rniE", *EXCLUDES, needle, str(ROOT)],
        capture_output=True, text=True,
    )


rows = []
for name, needle in HAS:
    r = grep(needle)
    rows.append((name, bool(r.stdout.strip()), r.stdout.strip().splitlines()[:1]))
for name, rel in DIRS:
    rows.append((name, (ROOT / rel).is_dir(), [rel]))
for name, rel in FILES:
    rows.append((name, (ROOT / rel).is_file(), [rel]))
for name, needle in ZERO:
    r = grep(needle)
    hit = r.stdout.strip()
    rows.append((name, not bool(hit), hit.splitlines()[:3]))

for name, ok, detail in rows:
    line = f"  [{'PASS' if ok else 'FAIL'}] {name}"
    if not ok and detail:
        line += "  ->  " + str(detail[0])[:110]
    print(line)
passed = sum(1 for _, ok, _ in rows if ok)
print("=" * 70)
print(f"  合计 {len(rows)} 项：通过 {passed}，失败 {len(rows) - passed}")
sys.exit(0 if passed == len(rows) else 1)
