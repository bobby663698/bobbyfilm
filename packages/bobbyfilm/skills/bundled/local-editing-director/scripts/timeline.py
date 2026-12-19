"""Create a new single-track BobbyFilm rough cut from verified local media."""
import argparse, json, shutil, subprocess
from decimal import Decimal
from pathlib import Path

def duration(probe,path):
    out=subprocess.check_output([probe,"-v","error","-select_streams","v:0","-show_entries",
        "stream=duration:format=duration","-of","json",str(path)])
    data=json.loads(out)
    stream=data["streams"][0]
    return Decimal(str(stream.get("duration") or data["format"]["duration"]))

def build(plan, destination, probe):
    width,height=plan["size"]
    if not all(type(v) is int and 0<v<=16384 for v in (width,height)) or not plan["clips"]:
        raise ValueError("Invalid frame or empty cut")
    assets={}
    at=Decimal(0)
    lines=[]
    for clip in plan["clips"]:
        path=Path(clip["source"])
        if not path.is_absolute() or not path.is_file() or path.suffix.lower() not in (".mov",".mp4",".m4v",".webm"):
            raise ValueError("Expected absolute video path")
        if path not in assets:
            assets[path]=(f"assets/source-{len(assets)+1:03d}{path.suffix.lower()}", duration(probe,path))
        name,total=assets[path]
        start,end=map(lambda k:Decimal(str(clip[k])),("in","out"))
        if not 0<=start<end<=total: raise ValueError(f"Invalid clip range for {path}")
        lines.append(f'<video src="{name}#t={start:f},{end:f}" at="{at:f}" style="object-fit:contain"></video>')
        at+=end-start
    destination.mkdir(parents=True,exist_ok=False)
    (destination/"assets").mkdir()
    for src,(target,_) in assets.items(): shutil.copyfile(src,destination/target)
    with (destination/"bobbyfilm.html").open("x",encoding="utf-8") as f:
        f.write(f'<!doctype html>\n<html><head><meta charset="utf-8"><meta name="viewport" content="width={width}, height={height}"></head>\n<body><section>\n')
        f.write("\n".join(lines)+"\n</section></body></html>\n")
    return str(at)

if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("plan",type=Path)
    p.add_argument("destination",type=Path)
    p.add_argument("--ffprobe",default="ffprobe")
    a=p.parse_args()
    print(build(json.loads(a.plan.read_text(encoding="utf-8-sig"),parse_float=Decimal),a.destination,a.ffprobe))
