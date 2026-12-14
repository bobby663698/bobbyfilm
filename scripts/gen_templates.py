# -*- coding: utf-8 -*-
"""生成 bobbyfilm 的 8 套模板，每套是完整可打开的影片文件夹。"""
import json
import sys
from pathlib import Path

ROOT = Path(sys.argv[1]) if len(sys.argv) > 1 else Path("D:/bobbyfilm")
OUT = ROOT / "templates"

TEMPLATES = [
    ("product", "产品片", "16:9", 30, 15),
    ("mosaic-reveal", "照片马赛克揭晓", "16:9", 30, 8),
    ("2d-scene", "2D 动画", "16:9", 24, 12),
    ("vertical-ads", "竖屏广告", "9:16", 30, 9),
    ("lesson", "教学图表", "16:9", 30, 20),
    ("slides", "演示文稿", "16:9", 30, 18),
    ("charts", "数据图表", "16:9", 30, 10),
    ("beat-cut", "卡点剪辑", "9:16", 30, 12),
]

SHOT = """<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><style>
html,body{margin:0;height:100%;background:#0E1116;color:#E6EAF0;
font:500 48px Inter,"PingFang SC",sans-serif;display:grid;place-items:center;gap:12px}
span{color:#F5A623}
</style></head><body><div id="s">bobby<span>film</span></div><script>
window.draw = function(t){
  document.getElementById('s').style.opacity = String(Math.min(1, t / 0.6));
  document.getElementById('s').style.transform = 'scale(' + (1 + 0.04 * Math.sin(t)) + ')';
};
</script></body></html>
"""

FILM = """<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<title>bobbyfilm</title></head><body>
<!-- 剪辑清单由 project.bobby.json 描述，镜头在 shots/<id>/index.html -->
<div id="bobbyfilm-stage"></div>
<script type="module" src="./runtime.mjs"></script>
</body></html>
"""

RUNTIME = """const project = await (await fetch('./project.bobby.json')).json();
const stage = document.getElementById('bobbyfilm-stage');
for (const shot of project.shots) {
  const frame = document.createElement('iframe');
  frame.src = `./shots/${shot.id}/index.html`;
  frame.style.cssText = 'border:0;width:100%;aspect-ratio:' + project.aspect.replace(':', '/');
  stage.appendChild(frame);
}
export function drawAt(shotId, t) {
  const frame = [...stage.querySelectorAll('iframe')]
    .find(f => f.src.includes('/shots/' + shotId + '/'));
  return frame?.contentWindow?.draw?.(t);
}
"""


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    for name, title, aspect, fps, duration in TEMPLATES:
        d = OUT / name
        (d / "shots" / "intro").mkdir(parents=True, exist_ok=True)
        (d / "assets").mkdir(parents=True, exist_ok=True)
        (d / "out").mkdir(parents=True, exist_ok=True)
        (d / "assets" / ".gitkeep").write_text("", encoding="utf-8")
        (d / "out" / ".gitkeep").write_text("", encoding="utf-8")
        (d / "meta.json").write_text(json.dumps({
            "name": title, "aspect": aspect, "fps": fps,
            "duration_seconds": duration, "spec": 1,
        }, ensure_ascii=False, indent=2), encoding="utf-8")
        (d / "project.bobby.json").write_text(json.dumps({
            "version": 1, "title": title, "fps": fps, "resolution": "1080p",
            "aspect": aspect, "duration_seconds": duration,
            "shots": [{"id": "intro", "in": 0, "out": duration, "track": "video-1"}],
        }, ensure_ascii=False, indent=2), encoding="utf-8")
        (d / "bobbyfilm.html").write_text(FILM, encoding="utf-8")
        (d / "runtime.mjs").write_text(RUNTIME, encoding="utf-8")
        (d / "shots" / "intro" / "index.html").write_text(SHOT, encoding="utf-8")
        (d / "beats.json").write_text(json.dumps({
            "bpm": 120, "offset_ms": 0,
            "beats": [round(i * 60000 / 120) for i in range(int(duration * 2))],
        }, ensure_ascii=False, indent=2), encoding="utf-8")
        print(f"  + templates/{name}")
    print(f"模板 {len(TEMPLATES)} 套已生成")
    return 0


if __name__ == "__main__":
    sys.exit(main())
