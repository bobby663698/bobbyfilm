"""Flag word-level pauses and adjacent repeated spans. Never removes source words."""
import argparse
import json
import math
import re
from pathlib import Path


def review(words, gap=0.65):
    if not math.isfinite(gap) or gap <= 0:
        raise ValueError("need positive gap seconds")
    if not words:
        return {"status": "review only", "word_count": 0, "candidates": []}
    flags, normalized = [], []
    for i, word in enumerate(words):
        a, b = word["start"], word["end"]
        if not (math.isfinite(a) and math.isfinite(b) and 0 <= a < b):
            raise ValueError(f"invalid word {i}")
        if not isinstance(word["text"], str) or not word["text"].strip():
            raise ValueError(f"missing text at {i}")
        normalized.append(re.sub(r"[^\w'$%]", "", word["text"].lower()))
        if i:
            before = words[i-1]
            if a < before["start"]:
                raise ValueError(f"unsorted word {i}")
            delta = a - before["end"]
            if delta >= gap or delta < 0:
                flags.append(("gap" if delta > 0 else "overlap", i-1, i))
    for i in range(len(words)):
        for n in range(min(12, (len(words)-i)//2), 0, -1):
            span = normalized[i:i+n]
            if all(span) and span == normalized[i+n:i+2*n]:
                flags.append(("repeat", i, i+2*n-1))
                break
    result = []
    for kind, first, last in flags:
        result.append(dict(kind=kind, indices_inclusive=[first, last],
                           start=words[first]["start"], end=max(w["end"] for w in words[first:last+1]),
                           context=" ".join(w["text"].strip() for w in words[max(0, first-4):last+5])))
    return {"status": "review only", "word_count": len(words), "candidates": result}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("--gap", type=float, default=0.65)
    args = parser.parse_args()
    data = json.loads(args.source.read_text(encoding="utf-8-sig"))
    if not isinstance(data, dict) or not isinstance(data.get("words"), list):
        parser.error("source must be a JSON object with a \"words\" array of timed words")
    print(json.dumps(review(data["words"], args.gap), allow_nan=False))
