// Work only on the downscaled, letterboxed grey samples gathered by auto-shots.
// A coherent translation suggests movement of the view. A residual confined to
// part of the frame is a local change, not proof of a gesture or object class.
const side=192;
const radius=12;
const grid=6;
const cells=grid*grid;
const ratio=(n,d)=>d?Math.round(1000*n/d)/1000:0;

function positions(rect) {
  const {x,y,width,height}=rect;
  const indices=[];
  for(let j=0;j<grid;j++)for(let i=0;i<grid;i++){
    for(let v=0;v<4;v++)for(let u=0;u<4;u++){
      const col=x+radius+Math.floor((i+(u+.5)/4)*(width-radius*2)/grid);
      const row=y+radius+Math.floor((j+(v+.5)/4)*(height-radius*2)/grid);
      indices.push(row*side+col);
    }
  }
  return indices;
}

function changes(current,previous,indices,delta) {
  const errors=[];
  for(let k=0;k<indices.length;k+=16){
    let diff=0;
    for(let j=k;j<k+16;j++){
      const i=indices[j];
      diff+=Math.min(64,Math.abs(current[i]-previous[i+delta]));
    }
    errors.push(diff/16);
  }
  return errors;
}

function movement(current,previous,indices) {
  const raw=changes(current,previous,indices,0);
  const affected=raw.filter(v=>v>=6).length;
  if(affected<cells*.5) return {local:affected>=2,x:0,y:0};
  // Bounded integer-translation search, two samples per cell. A one-direction
  // pan should not be reported as shake. Prefer smaller shifts on periodic detail.
  let best=Infinity,x=0,y=0;
  for(let dy=-radius;dy<=radius;dy++)for(let dx=-radius;dx<=radius;dx++){
    const delta=dy*side+dx;
    let cost=(dx*dx+dy*dy)*.1;
    for(let j=0;j<indices.length && cost<best;j+=8){
      const at=indices[j+((j/8)*5%8)];
      cost+=Math.min(64,Math.abs(current[at]-previous[at+delta]));
    }
    if(cost<best){best=cost;x=dx;y=dy;}
  }
  if(x===0 && y===0)return {local:false,x:0,y:0};
  const aligned=changes(current,previous,indices,y*side+x);
  const improved=aligned.filter((value,i)=>raw[i]>=6 && value<raw[i]*.55).length;
  if(improved<cells*.45 || improved<affected*.6)return {local:false,x:0,y:0};
  const residual=aligned.filter(v=>v>=6).length;
  return {local:residual>=2 && residual<cells*.45,x,y};
}

export function motionEvidence(row,frames,rect,step) {
  let pairs=0,local=0,global=0,turns=0,at;
  const movementAt=new Map();
  if(step<=1 && row.length>=2 && Math.min(rect.width,rect.height)>=48){
    const indices=positions(rect);
    let last;
    for(let j=1;j<row.length;j++){
      const move=movement(frames[row[j].i],frames[row[j-1].i],indices);
      pairs++;
      if(move.local)local++;
      if(move.x||move.y)global++;
      const camera=!!(move.x||move.y);
      movementAt.set(row[j].at,camera?(move.local?'mixed':'camera'):
        move.local?'local':row[j].change<2?'still':'change');
      if(last){
        const dot=last.x*move.x+last.y*move.y;
        const norms=Math.hypot(last.x,last.y)*Math.hypot(move.x,move.y);
        if(norms>=9 && dot<-.65*norms){
          turns++;
          movementAt.set(row[j].at,'reverse');
          at??=row[j].at;
        }
      }
      last=move;
    }
  }
  const flow={pairs,local:ratio(local,pairs),global:ratio(global,pairs),jitter:ratio(turns,Math.max(0,pairs-1))};
  return {flow,movementAt,shakeAt:turns>=2 && flow.jitter>=.4 ? at : undefined};
}

// Keep three small luminance sketches per shot in the request only. Require
// similar duration, framing, local appearance and order across all three views.
// A shared backdrop or one matching still cannot establish a repeat.
export function detailSketch(cut,{frames,step,rect}) {
  const {x,y,width,height}=rect;
  if(step>1 || Math.min(width,height)<48)return;
  const indices=[];
  for(let i=0;i<frames.length;i++){
    const at=Math.round(i*step*1000)/1000;
    if(at>=cut.start&&at<cut.end)indices.push(i);
  }
  if(indices.length<3)return;
  const parts=[];
  for(const fraction of [.12,.5,.88]){
    const frame=frames[indices[Math.floor(fraction*indices.length)]];
    const values=[];
    for(let j=0;j<12;j++)for(let i=0;i<12;i++){
      let total=0,count=0;
      const x0=x+Math.floor(i*width/12), x1=x+Math.floor((i+1)*width/12);
      const y0=y+Math.floor(j*height/12), y1=y+Math.floor((j+1)*height/12);
      for(let r=y0;r<y1;r++)for(let c=x0;c<x1;c++){
        total+=frame[r*side+c];count++;
      }
      values.push(total/count);
    }
    // Do not declare featureless walls, fades or monochrome cards duplicates.
    if(Math.max(...values)-Math.min(...values)<28)return;
    parts.push(values);
  }
  return {width,height,parts,duration:cut.end-cut.start};
}

function near(a,b) {
  if(a.width!==b.width || a.height!==b.height || Math.abs(a.duration-b.duration)>.1)return false;
  return a.parts.every((part,j)=>{
    let total=0;
    for(const [k,v] of part.entries()){
      const diff=Math.abs(b.parts[j][k]-v);
      if(diff>10)return false;
      total+=diff;
    }
    return total/part.length<2.5;
  });
}
export function markRepeatedDetails(shots,silentPaths,collect) {
  const seen=[];
  for(const shot of shots){
    if(!silentPaths.includes(shot.path))continue;
    const sketch=collect.get(shot.evidence)?.sketch;
    if(!sketch)continue;
    const found=seen.find(entry=>near(entry.sketch,sketch));
    if(found)shot.evidence.duplicate={path:found.path,start:found.start};
    else seen.push({path:shot.path,start:shot.start,sketch});
  }
}
