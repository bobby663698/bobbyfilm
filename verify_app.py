# -*- coding: utf-8 -*-
"""完整版（原版界面 + 桌面壳）验收。
用法: python verify_app.py D:/bobbyfilm
"""
import json
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(sys.argv[1]) if len(sys.argv) > 1 else Path("D:/bobbyfilm")
rows = []


def check(name, ok, detail=""):
    rows.append((name, bool(ok), detail))


def text(rel):
    p = ROOT / rel
    return p.read_text(encoding="utf-8", errors="ignore") if p.is_file() else ""


# 1. 窗口页
dist = ROOT / "apps/desktop/shell/dist"
index = dist / "index.html"
html = text("apps/desktop/shell/dist/index.html")
check("窗口页 index.html", index.is_file(), "apps/desktop/shell/dist/index.html")
m = re.search(r'assets/(main-[\w-]+\.js)', html)
check("窗口页入口引用", bool(m), m.group(1) if m else "no main-*.js")
check("窗口页入口文件", bool(m) and (dist / "assets" / m.group(1)).is_file(), m.group(1) if m else "")
check("对话栏容器", 'id="bf-chat"' in html)
check("编辑器根节点", 'id="root"' in html)

# 2. 主进程与 preload
check("主进程", (ROOT / "apps/desktop/src/main.mjs").is_file())
check("preload", (ROOT / "apps/desktop/src/preload.cjs").is_file())
main = text("apps/desktop/src/main.mjs")
check("主进程加载窗口页", "shell/dist" in main or "BOBBYFILM_EDITOR_DIR" in main)

# 3. Editor 服务（撞名修复后）
server_file = ROOT / "packages/bobbyfilm/editor/server/server.mjs"
server = text("packages/bobbyfilm/editor/server/server.mjs")
check("服务入口存在", server_file.is_file())
if server_file.is_file():
    r = subprocess.run(["node", "--check", str(server_file)], capture_output=True, text=True)
    check("服务语法通过", r.returncode == 0, (r.stderr or "").strip().splitlines()[:1])
check("服务对象已改名", "const editorService = {" in server)
check("服务返回对象", "return editorService;" in server)
check("无重复 editor 对象", "const editor = {\n    origin" not in server)

# 4. 品牌
flavor = text("apps/desktop/src/flavor.mjs")
release = text("apps/desktop/scripts/release.mjs")
check("bundleId 自有", "com.bobbyfilm.desktop" in flavor, re.search(r"bundleId: '([^']+)'", flavor).group(1) if "bundleId:" in flavor else "")
check("appId 自有", "com.bobbyfilm.desktop" in release)
check("无 dev.bobbyfilm 残留", "dev.bobbyfilm" not in flavor and "dev.bobbyfilm" not in release)

# 5. 更新源（默认关闭）
try:
    product = json.loads(text("packages/bobbyfilm/product.json") or "{}")
    check("默认无更新源", product.get("desktop", {}).get("updates", None) == "",
          repr(product.get("desktop", {}).get("updates")))
except json.JSONDecodeError:
    check("默认无更新源", False, "product.json 非法")

# 6. CLI 与模板
check("CLI 入口", (ROOT / "packages/bobbyfilm/bin/bobbyfilm.mjs").is_file())
tpl = ROOT / "templates"
templates = sorted(p.name for p in tpl.iterdir() if (p / "meta.json").is_file()) if tpl.is_dir() else []
check("模板 8 套", len(templates) == 8, ", ".join(templates))
check("示例项目", (ROOT / "templates/product/project.bobby.json").is_file())

# 7. 品牌清零（源码层）
grep = subprocess.run(
    ["grep", "-rIiE", "openfilm|open-film", "--exclude-dir=.git", "--exclude-dir=node_modules",
     "--exclude-dir=release", "--exclude-dir=dist", "--exclude=LICENSE",
     "--exclude=verify_app.py", "--exclude=verify_features.py",
    "--exclude=UPSTREAM-0.5.7-CHANGELOG.md", "--exclude=UPSTREAM-0.5.7-PORTED.md", "--exclude=FULL-UPGRADE-PLAN.md", "--exclude=UPSTREAM-0.5.3-TO-0.5.7.md",
    "--exclude=UPSTREAM-0.5.7-CHANGELOG.md", "--exclude=UPSTREAM-0.5.7-PORTED.md",
    "--exclude-dir=models", str(ROOT)],
    capture_output=True, text=True)
hits = [ln for ln in grep.stdout.splitlines() if ln.strip()]
check("源码层旧品牌清零", not hits, hits[:2])

# 输出
for name, ok, detail in rows:
    line = f"  [{'PASS' if ok else 'FAIL'}] {name}"
    if not ok and detail:
        line += f"  ->  {detail}"
    print(line)
passed = sum(1 for _, ok, _ in rows if ok)
print("=" * 70)
print(f"  合计 {len(rows)} 项：通过 {passed}，失败 {len(rows) - passed}")
sys.exit(0 if passed == len(rows) else 1)
