// At most two images per shot (64 shots), 220 descriptors per grey image.
// Only the frame index and inlier count return. Similar texture or background
// can still match, so these are suggestions for review, never object identity.
const match = String.raw`
import cv2 as cv, numpy as np, sys, json
cv.setNumThreads(2)
cv.setRNGSeed(3)
split = int(sys.argv[1])
frames = np.frombuffer(sys.stdin.buffer.read(), np.uint8).reshape(-1,192,192)
orb = cv.ORB_create(nfeatures=220,edgeThreshold=13,patchSize=21,nlevels=5)
bf = cv.BFMatcher(cv.NORM_HAMMING)
def descriptors(f):
    mask = cv.erode(np.uint8(f>1)*255,np.ones((11,11),np.uint8))
    keys, desc = orb.detectAndCompute(f,mask)
    return np.float32([k.pt for k in keys]), desc
parts = [descriptors(f) for f in frames]
def points(a,b):
    return {u.queryIdx:u.trainIdx for u,v in bf.knnMatch(a,b,k=2)
        if u.distance<50 and u.distance<.68*v.distance}
def score(a,b):
    p,d = a
    q,e = b
    if min(len(p),len(q))<18: return 0
    forward = points(d,e)
    if len(forward)<18: return 0
    back = points(e,d)
    pairs = [(i,j) for i,j in forward.items() if back.get(j)==i]
    if len(pairs)<18: return 0
    src,dst = np.int32(pairs).T
    M,good = cv.estimateAffinePartial2D(p[src], q[dst], method=cv.RANSAC,
        ransacReprojThreshold=2.2, maxIters=250, confidence=.995)
    if M is None or not .33 <= np.linalg.norm(M[:,0]) <= 3: return 0
    inside = good.ravel()==1
    if inside.sum()<18 or inside.mean()<.75: return 0
    if min(cv.contourArea(cv.convexHull(v)) for v in (p[src[inside]],q[dst[inside]]))<700: return 0
    return int(inside.sum())
print(json.dumps([max(((score(a,parts[k]),k) for k in range(split,len(parts))),default=(0,-1))
    for a in parts[:split]]))
`;

export async function matchReferences(frames, silent, runPython) {
  const entries=frames.filter(f=>!silent.includes(f.shot.path));
  const details=frames.filter(f=>silent.includes(f.shot.path));
  if(!entries.length || !details.length) return;
  const all=[...entries,...details];
  if(all.length>128) throw new Error('Frame budget exceeded');
  const out=await runPython(match,[String(entries.length)],Buffer.concat(all.map(f=>f.image)));
  const result=JSON.parse(out.toString());
  if(!Array.isArray(result) || result.length!==entries.length) throw new Error('Incomplete frame comparison');
  for(const [i,[inliers,k]] of result.entries()) {
    if(!Number.isInteger(inliers)||inliers<18 || !Number.isInteger(k)||k<entries.length||k>=all.length)continue;
    const {evidence}=entries[i].shot;
    if((evidence.reference?.inliers??0)<inliers) evidence.reference={path:all[k].shot.path,at:all[k].at,inliers};
  }
}
