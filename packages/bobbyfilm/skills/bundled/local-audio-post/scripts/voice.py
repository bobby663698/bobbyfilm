"""Measure one audio stream and optionally create a separate denoised voice WAV."""
import argparse
import json
from pathlib import Path
import re
import shutil
import subprocess


def measure(ffmpeg, source, track):
    proc = subprocess.run([ffmpeg, "-nostdin", "-hide_banner", "-nostats", "-i",
                           str(source), "-map", f"0:a:{track}", "-af",
                           "loudnorm=print_format=json", "-f", "null", "-"],
                          stderr=subprocess.PIPE, encoding="utf-8", errors="replace")
    block = re.search(r'\{\s*"input_i"[^}]*\}', proc.stderr)
    if proc.returncode or not block:
        raise ValueError(proc.stderr[-700:])
    metrics = json.loads(block.group())
    return {k: v for k, v in metrics.items() if k.startswith("input_")}


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("source", type=Path)
    p.add_argument("--track", type=int, default=0)
    p.add_argument("--ffmpeg", default=shutil.which("ffmpeg"))
    p.add_argument("--voice-only", action="store_true")
    p.add_argument("--wav", type=Path)
    p.add_argument("--reduction-db", type=float, default=4)
    a = p.parse_args()
    if not a.ffmpeg or not a.source.is_file() or a.track < 0:
        p.error("Need --ffmpeg, local source and nonnegative audio track index.")
    if a.wav and (not a.voice_only or a.wav.suffix.lower() != ".wav" or
                  a.wav.exists() or not 0.01 <= a.reduction_db <= 12):
        p.error("Require --voice-only, unused WAV name and reduction 0.01..12 dB")
    report = {"audio_index": a.track, "before": measure(a.ffmpeg, a.source, a.track),
              "listened": False}
    if a.wav:
        subprocess.run([a.ffmpeg, "-nostdin", "-v", "error", "-xerror", "-n",
                        "-i", str(a.source), "-map", f"0:a:{a.track}",
                        "-af", f"afftdn=nr={a.reduction_db}", "-c:a", "pcm_s24le",
                        str(a.wav)], check=True)
        report.update(after=measure(a.ffmpeg, a.wav, 0), reduction_db=a.reduction_db)
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
