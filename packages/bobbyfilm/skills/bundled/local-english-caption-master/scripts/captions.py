"""Read UTF-8 SRT, optionally compare a locked text and build BobbyFilm page clips."""
import argparse
import html
import json
from pathlib import Path
import re
import sys

STAMP = r"(\d{2,}):([0-5]\d):([0-5]\d),(\d{3})"
TIMES = re.compile(STAMP + r"\s+-->\s+" + STAMP)


def millis(parts):
    h, m, s, ms = map(int, parts)
    return ((h * 60 + m) * 60 + s) * 1000 + ms


def parse(raw):
    entries = []
    notes = []
    for i, block in enumerate(re.split(r"\n[ \t]*\n+", raw.lstrip("\ufeff").strip()), 1):
        lines = block.splitlines()
        timing = TIMES.fullmatch(lines[1].strip()) if len(lines) >= 3 else None
        if not timing or not lines[0].strip().isdigit():
            raise ValueError(f"block {i}: expected index, HH:MM:SS,mmm --> HH:MM:SS,mmm and text")
        if int(lines[0]) != i:
            notes.append(f"{i}: index is {lines[0]}")
        a, b = millis(timing.groups()[:4]), millis(timing.groups()[4:])
        if b <= a or (entries and a < entries[-1][1]):
            raise ValueError(f"block {i}: overlap, reversal or zero duration")
        text = "\n".join(lines[2:]).strip()
        if not text or re.search(r"<[^>]*>|\{\\", text):
            raise ValueError(f"block {i}: use plain text SRT")
        if len(lines) > 4:
            notes.append(f"{i}: more than two lines")
        prev = entries[-1][2] if entries else ""
        if re.search(r"[$£€]\s*$|\d[,.]$", prev) and re.match(r"\d", text) or (
                re.search(r"\d$", prev) and re.match(r"[%‰]|[,.]\d", text)):
            notes.append(f"{i-1}/{i}: check split amount")
        entries.append((a, b, text))
    return entries, notes


def page(duration, text):
    return """<!doctype html><meta charset="utf-8">
<style>
body{margin:0;color:white;font:600 min(5vw,6vh)/1.15 Arial,sans-serif}
#caption{position:absolute;top:68%;left:5%;width:90%;translate:0 -50%;
white-space:pre-wrap;text-align:center;text-shadow:0 2px 5px black,0 0 3px black}
</style><div id="caption">""" + html.escape(text) + """</div>
<script type="module">window.film={duration:""" + str(duration) + """,frame(t){}};window.bobby={duration:""" + str(duration) + """,frame(t){},draw(t){}}</script>"""


def build(entries, dest):
    if not re.fullmatch(r"[A-Za-z0-9_-]+", dest.name):
        raise ValueError("use a new ASCII letters/digits/hyphen/underscore folder")
    dest.mkdir(exist_ok=False)
    clips = []
    for i, (a, b, text) in enumerate(entries, 1):
        name = f"cue-{i:04d}.html"
        (dest / name).write_text(page((b-a)/1000, text), encoding="utf-8")
        clips.append(f'<iframe src="{dest.name}/{name}" at="{a/1000:.3f}"></iframe>')
    return "<section>\n" + "\n".join(clips) + "\n</section>"


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("srt", type=Path)
    p.add_argument("--locked", type=Path, help="UTF-8 final plain text without cue IDs/times")
    p.add_argument("--end-ms", type=int)
    p.add_argument("--pages", type=Path, help="new folder directly in film root; track printed on stdout")
    args = p.parse_args()
    entries, notes = parse(args.srt.read_text(encoding="utf-8-sig"))
    if args.end_ms is not None and entries[-1][1] > args.end_ms:
        raise ValueError("subtitle extends beyond film")
    if args.locked:
        expected = args.locked.read_text(encoding="utf-8-sig").split()
        actual = " ".join(t for _, _, t in entries).split()
        if actual != expected:
            n = next((i for i, (a,b) in enumerate(zip(actual,expected)) if a != b), min(len(actual),len(expected)))
            raise ValueError(f"locked text differs at token {n+1}")
    print(json.dumps(dict(cues=len(entries), end_ms=entries[-1][1], review=notes)), file=sys.stderr)
    if args.pages:
        print(build(entries, args.pages))


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError) as exc:
        sys.exit(str(exc))
