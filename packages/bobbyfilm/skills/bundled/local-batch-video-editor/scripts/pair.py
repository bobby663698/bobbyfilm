"""Read-only MOV/TXT inventory. No guessing across folders."""
import argparse, json, re
from pathlib import Path

def inventory(root):
    if not root.is_dir():
        raise ValueError("Missing input folder")
    files = sorted(p for p in root.rglob("*") if p.is_file())
    videos = [p for p in files if p.suffix.lower() in (".mov",".mp4",".m4v",".mkv",".webm")]
    texts = [p for p in files if p.suffix.lower()==".txt"]
    def matches(v,t):
        return v.parent==t.parent and re.fullmatch(re.escape(v.stem)+r"(?:_\d{8}_\d{6,9})?",t.stem,re.I)
    pairs = {v:[t for t in texts if matches(v,t)] for v in videos}
    def rel(p): return p.relative_to(root).as_posix()
    rows=[]
    for v,ts in pairs.items():
        status="missing" if not ts else "ambiguous" if len(ts)>1 or any(ts[0] in other for w,other in pairs.items() if w!=v) else "empty" if not ts[0].stat().st_size else "paired"
        rows.append(dict(video=rel(v),texts=list(map(rel,ts)),status=status))
    return dict(source_count=len(rows),paired=sum(r["status"]=="paired" for r in rows),rows=rows,
                unmatched_texts=[rel(t) for t in texts if not any(t in ts for ts in pairs.values())])
if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder",type=Path)
    print(json.dumps(inventory(parser.parse_args().folder),ensure_ascii=False,indent=2))
