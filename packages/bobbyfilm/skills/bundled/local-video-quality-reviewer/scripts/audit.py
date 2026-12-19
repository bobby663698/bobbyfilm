"""Read-only local file preflight. Never creates a review approval."""
import argparse
import hashlib
import json
from pathlib import Path
import shutil
import subprocess


def digest(path):
    h = hashlib.sha256()
    with path.open("rb") as f:
        for block in iter(lambda: f.read(1048576), b""):
            h.update(block)
    return h.hexdigest()


def run(*args):
    return subprocess.check_output(args, encoding="utf-8", errors="replace")


def packets(probe, path, kind):
    rows = json.loads(run(probe, "-v", "error", "-select_streams", kind + ":0",
                          "-show_packets", "-show_data_hash", "sha256",
                          "-show_entries", "packet=pts_time,dts_time,duration_time,data_hash,flags:packet_side_data",
                          "-of", "json", path))["packets"]
    if not rows or any("data_hash" not in r for r in rows):
        return None  # no usable packet hashes: reported as a mismatch, not a crash
    return hashlib.sha256(json.dumps(rows, sort_keys=True).encode()).hexdigest()


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("video", type=Path)
    p.add_argument("--ffprobe", default=shutil.which("ffprobe"))
    p.add_argument("--ffmpeg", default=shutil.which("ffmpeg"))
    p.add_argument("--allow-silent", action="store_true")
    p.add_argument("--baseline", type=Path)
    p.add_argument("--preserve", choices=["audio", "video"])
    a = p.parse_args()
    if not (a.ffprobe and a.ffmpeg and a.video.is_file()):
        p.error("Need local video, --ffprobe and --ffmpeg")
    if bool(a.baseline) != bool(a.preserve) or (a.baseline and not a.baseline.is_file()):
        p.error("--baseline LOCAL_FILE and --preserve go together")
    before = digest(a.video)
    data = json.loads(run(a.ffprobe, "-v", "error", "-show_entries",
        "format=duration,format_name:stream=index,codec_type,codec_name,width,height,avg_frame_rate,start_time,duration,sample_rate,channels:stream_disposition=attached_pic:stream_side_data=rotation",
        "-of", "json", a.video))
    data.update(sha256=before, viewed=False, listened=False)
    errors = []
    for kind in (["video"] if a.allow_silent else ["video", "audio"]):
        if not any(s["codec_type"] == kind and not s.get("disposition", {}).get("attached_pic")
                   for s in data["streams"]):
            errors.append("Missing " + kind)
    proc = subprocess.run([a.ffmpeg, "-nostdin", "-v", "error", "-xerror", "-i",
                           a.video, "-map", "0:V?", "-map", "0:a?", "-f", "null", "-"],
                          stderr=subprocess.PIPE, encoding="utf-8", errors="replace")
    if proc.returncode or proc.stderr.strip():
        errors.append("Decode: " + proc.stderr[-500:])
    if a.baseline:
        kind = "V" if a.preserve == "video" else "a"
        data["baseline_sha256"] = digest(a.baseline)
        before_pk = packets(a.ffprobe, a.baseline, kind)
        after_pk = packets(a.ffprobe, a.video, kind)
        same = before_pk is not None and before_pk == after_pk
        data["first_" + a.preserve + "_packets_equal"] = same
        if not same:
            errors.append("Packet mismatch or unavailable" if before_pk is None or after_pk is None else "Packet mismatch")
    if digest(a.video) != before:
        errors.append("File changed during inspection")
    data["technical_errors"] = errors
    print(json.dumps(data, indent=2))
    return int(bool(errors))


if __name__ == "__main__":
    raise SystemExit(main())
