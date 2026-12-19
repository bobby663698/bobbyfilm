"""Read version-bound evidence without modifying the project registry."""
import argparse, json, hashlib
from pathlib import Path

def lookup(reg, key, media=None):
    versions=reg["versions"]
    feedback=reg["feedback"]
    matches=[v for v in versions if key==v["id"]]
    direct=[f for f in feedback if f["id"]==key]
    if not matches and len(direct)==1:
        matches=[v for v in versions if v["id"]==direct[0].get("version_id")]
    if not matches and not direct: raise ValueError("Unknown version or feedback ID")
    if len(matches)>1 or len(direct)>1: raise ValueError("Ambiguous ID")
    v=matches[0] if matches else {}
    records=[f for f in feedback if f in direct or (v and f.get("version_id")==v["id"])]
    identity="unchecked"
    if media is not None:
        h=hashlib.sha256()
        with media.open("rb") as stream:
            for block in iter(lambda:stream.read(1048576),b""): h.update(block)
        identity=("matched" if h.hexdigest()==v["sha256"].lower() else "mismatch") if v.get("sha256") else "no_digest"
    return dict(version=v,feedback=records,identity=identity)

if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("registry",type=Path)
    p.add_argument("key")
    p.add_argument("--media",type=Path)
    a=p.parse_args()
    result=lookup(json.loads(a.registry.read_text(encoding="utf-8-sig")),a.key,a.media)
    print(json.dumps(result,ensure_ascii=False,indent=2))
    if a.media and result["identity"]!="matched": raise SystemExit(2)
