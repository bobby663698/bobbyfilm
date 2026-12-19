"""Read local video or ip_ingest shot_index.json, write JSON candidates to stdout."""
import argparse
import json
import math
import statistics
from pathlib import Path


def read_shots(path):
    if path.suffix.lower() == ".json":
        return json.loads(path.read_text(encoding="utf-8-sig"))["shots"]
    from scenedetect import detect, AdaptiveDetector
    def seconds(timecode):
        return timecode.seconds if hasattr(timecode, "seconds") else timecode.get_seconds()

    return [dict(start=seconds(a), end=seconds(b))
            for a, b in detect(str(path), AdaptiveDetector(), start_in_scene=True)]


def profile(shots):
    windows = []
    last = 0
    for i, shot in enumerate(shots):
        a, b = shot["start"], shot["end"]
        if not (math.isfinite(a) and math.isfinite(b) and last <= a < b):
            raise ValueError(f"invalid interval at shot {i}")
        windows.append(dict(id=shot.get("shot_id", i), start=a, end=b,
                            midpoint=(a+b)/2, duration=round(b-a, 6)))
        last = b
    if not windows:
        raise ValueError("no shots found")
    return dict(status="visual candidates only", windows=windows,
                median_seconds=statistics.median(w["duration"] for w in windows),
                covered_seconds=sum(w["duration"] for w in windows))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("--compare", type=Path)
    args = parser.parse_args()
    result = {"reference": profile(read_shots(args.source))}
    if args.compare:
        result["draft"] = profile(read_shots(args.compare))
    print(json.dumps(result, allow_nan=False))
