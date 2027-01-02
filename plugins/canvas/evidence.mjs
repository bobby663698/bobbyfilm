// Read-only diagnostics on the same grey samples used by the rough cut. Times are
// source seconds. Frames and face boxes are transient and never enter the API response.
import {motionEvidence} from './evidence-flow.mjs';
const side = 192;
const round = n => Math.round(n * 1000) / 1000;
const zones = ['bottom','top','middle'];
const bands = {bottom:[.68,.91],top:[.09,.32],middle:[.39,.62]};

// Keep the number of stderr metadata records bounded on multi-hour files. Match
// the audio stream's own sample rate and channels without downmixing or resampling.
export function peakFilter(stream, seconds) {
  const rate = Number(stream?.sample_rate);
  if (!Number.isInteger(rate) || rate < 1 || rate > 768000) return '';
  const size = Math.ceil(Math.max(.25, seconds / 3000) * rate);
  return ',asetnsamples=n='+size+':p=0,astats=metadata=1:reset=1:measure_perchannel=none:measure_overall=Peak_level,'+
    'ametadata=mode=print:key=lavfi.astats.Overall.Peak_level';
}

export function audioEvidence(log, video, audio, format) {
  if (!audio) return null;
  const peaks = [], quiet = [];
  const first = Number(audio.start_time);
  const picture = Number(video.start_time);
  const offsetMs = Number.isFinite(first-picture) ? Math.round((first-picture)*1000) : undefined;
  // ffmpeg rebases timestamps to container start by default.
  const shift = Number.isFinite(picture-Number(format?.start_time)) ? picture-Number(format.start_time) : 0;
  let at;
  for (const line of log.split(/\r?\n/)) {
    if (/^\[Parsed_ametadata_/.test(line)) {
      if (line.includes('pts_time:')) at = Number(line.split('pts_time:')[1])-shift;
      const raw = line.split('lavfi.astats.Overall.Peak_level=')[1];
      if (!raw || !Number.isFinite(at)) continue;
      if (Number.isFinite(Number(raw))) peaks.push({at:round(at),db:Number(raw)});
      at = undefined;
    } else {
      const span = line.match(/^\[(?:Parsed_)?silencedetect[^\]]*\]\s+silence_end:\s*([\d.e+-]+)\s*\|\s*silence_duration:\s*([\d.e+-]+)/i);
      if (span && Number.isFinite(Number(span[1])-Number(span[2]))) {
        const end=Number(span[1])-shift;
        quiet.push([round(end-Number(span[2])),round(end)]);
      }
    }
  }
  return {peaks,quiet,offsetMs};
}

// Work inside the scaled picture, ignoring the 192-square letterbox. FFmpeg
// autorotates a phone video before the scale/pad filters.
export function pictureRect(video) {
  const rotation = video.side_data_list?.find(s=>s.rotation!==undefined)?.rotation ?? video.tags?.rotate;
  const swap = Math.abs(Number(rotation)%180) === 90;
  const [w,h] = swap ? [video.height,video.width] : [video.width,video.height];
  const scale = side / Math.max(w,h);
  const width = Math.max(1,Math.round(w*scale)), height = Math.max(1,Math.round(h*scale));
  return {x:Math.floor((side-width)/2),y:Math.floor((side-height)/2),width,height};
}

function occupancy(frame, previous, boxes, rect) {
  const {x,y,width,height}=rect;
  const costs={}, obstructed={};
  for (const zone of zones) {
    const [a,b]=bands[zone];
    const y0=y+Math.floor(height*a), y1=y+Math.ceil(height*b);
    obstructed[zone]=boxes.some(([left,top,w,h])=>left+w>x+width*.08 && left<x+width*.92 &&
      top+h*1.1>=y0 && top-h*.1<=y1);
    let count=0, edges=0, movement=0;
    for (let row=Math.max(y+1,y0);row<y1;row++) {
      for (let col=x+Math.max(1,Math.floor(width*.08));col<x+width*.92;col++) {
        const i=row*side+col;
        if (Math.abs(frame[i]-frame[i-1])+Math.abs(frame[i]-frame[i-side])>38) edges++;
        if (previous) movement+=Math.min(1,Math.abs(frame[i]-previous[i])/48);
        count++;
      }
    }
    costs[zone]=(edges+.35*movement)/Math.max(1,count);
  }
  return {costs,obstructed};
}

function frameEvidence(frame, previous, boxes, rect) {
  let sum=0, lap=0, squares=0, count=0;
  for (let row=rect.y+1;row<rect.y+rect.height-1;row++) {
    for (let col=rect.x+1;col<rect.x+rect.width-1;col++) {
      const i=row*side+col, v=frame[i];
      const l=4*v-frame[i-1]-frame[i+1]-frame[i-side]-frame[i+side];
      sum+=v; lap+=l; squares+=l*l; count++;
    }
  }
  const n=Math.max(1,count);
  return {light:sum/n,sharpness:Math.max(0,squares/n-(lap/n)**2),...occupancy(frame,previous,boxes,rect)};
}

export function shotEvidence(cut, {samples,step,frames,boxes,rect,sound,director}, candidates) {
  const issues=[];
  const issue=(code,at,message)=>{
    if (!issues.some(i=>i.code===code)) issues.push({code,at:round(at),message});
  };
  const within=at=>at>=cut.start && at<cut.end;
  const row=[];
  let still=0;
  for(let i=0;i<samples.length;i++) {
    const at=round(i*step);
    if(!within(at)) continue;
    const previous=row.length ? frames[i-1] : null;
    const sample=samples[i];
    const faces=boxes?.[i] ?? [];
    const obs=frameEvidence(frames[i],previous,faces,rect);
    row.push({...sample,...obs,at,i});
    if(obs.light<8) issue('black',at,'抽帧接近黑屏，请检查闪黑或淡出。');
    else if(obs.light<26) issue('dark',at,'抽帧偏暗，请检查主体曝光。');
    else if(obs.light>242) issue('bright',at,'抽帧接近全白，请检查高光。');
    else if(obs.sharpness<18 && sample.texture<.05) issue('blur',at,'抽帧边缘信息少，可能失焦或画面本身平坦。');
    if(previous && sample.change>=42) issue('motion',at,'相邻抽帧变化较大，请检查动作、转场或抖动。');
    if(obs.obstructed.bottom) issue('face-caption',at,'检测到人脸靠近下方字幕区，请检查位置。');
    still=previous && sample.change<.45 && step<=1 && obs.sharpness>=18 ? still+1 : 0;
    if(still*step>=2) issue('freeze',at-still*step,'连续抽帧近乎静止，请核对是否刻意停留。');
  }
  if(!row.length || step>1) issue('sparse',cut.start,'取样不足或间隔较长，无法排除短时异常。');
  const {flow,movementAt,shakeAt}=motionEvidence(row,frames,rect,step);
  if(shakeAt!==undefined) issue('shake',shakeAt,'画面整体移动方向多次反转，请检查是否为镜头晃动。');
  const avg=(fn,items=row)=>items.reduce((sum,f)=>sum+fn(f),0)/Math.max(1,items.length);
  // Prefer any entirely clear band. If all three intersect a face at some
  // point, prefer the least frequent overlap instead of one arbitrary frame.
  const penalty=zone=>Number(row.some(f=>f.obstructed[zone]))*5 + avg(f=>Number(f.obstructed[zone]))*2 + avg(f=>f.costs[zone])+
    ({bottom:0,top:.07,middle:.12})[zone];
  const captionZone=zones.slice().sort((a,b)=>penalty(a)-penalty(b))[0];
  const conflict=row.find(f=>f.obstructed[captionZone]);
  if(conflict) issue('caption-risk',conflict.at,'三个字幕区均可能遮脸，请手动排版。');

  // Retain at most two representative grey frames per shot, held only until all
  // requested sources have been scanned. Copy to avoid retaining the full clip.
  if(candidates && row.length) {
    for (const i of new Set([Math.floor(row.length*.3),Math.floor(row.length*.7)])) {
      const sample=row[i];
      if(sample.light<26 || sample.light>242 || sample.sharpness<18) continue;
      const image=Buffer.alloc(side*side);
      for(let y=rect.y+2;y<rect.y+rect.height-2;y++) {
        const x=y*side+rect.x+2;
        if(rect.width>4) frames[sample.i].copy(image,x,x,x+rect.width-4);
      }
      for (const [x,y,w,h] of boxes?.[sample.i]??[]) {
        for(let k=y;k<Math.min(side,y+h);k++) image.fill(0,k*side+x,k*side+Math.min(side,x+w));
      }
      candidates.push({at:sample.at,image});
    }
  }

  let peakDb;
  if(sound) {
    if(Math.abs(sound.offsetMs)>=100) issue('offset',cut.start,'音频起点相对画面 '+sound.offsetMs+' 毫秒，仅为流时间戳差，请核听。');
    for(const [start,end] of sound.quiet) {
      const a=Math.max(start,cut.start), b=Math.min(end,cut.end);
      if(b-a>=1.2) { issue('silence',a,'检测到约 '+(b-a).toFixed(1)+' 秒低电平，请核对是否需要保留。'); break; }
    }
    const peak=sound.peaks.filter(p=>within(p.at)).reduce((best,p)=>!best || p.db>best.db ? p : best,null);
    if(peak) {
      peakDb=round(peak.db);
      if(peakDb>=-.3) issue('peak',peak.at,'采样峰值接近或达到满刻度，请核听是否失真。');
    }
  }
  // Sparse time-indexed evidence for plan revision. Never return face boxes,
  // pixel coordinates, thumbnails or recognition data in the response.
  const track=director?{step,faceChecked:Array.isArray(boxes),frames:row.map((f,i)=>{
    const motion=movementAt.get(f.at)??'unknown';
    const risk=f.light<8?'black':f.light<26?'dark':f.light>242?'bright':
      f.sharpness<18&&f.texture<.05?'blur':i&&f.change>=42?'motion':
      motion==='reverse'&&shakeAt!==undefined?'shake':'';
    const clarity=Math.round(100*Math.min(1,Math.log2(1+f.sharpness/18)/5));
    return {at:f.at,face:f.face,motion,clarity,risk,
      blocked:zones.filter(z=>f.obstructed[z]),busy:zones.filter(z=>f.costs[z]>.38)};
  })}:undefined;
  if(track&&step<=1){
    // The summary reports the first freeze once. The selector needs every
    // affected sample so it cannot simply move one frame into the freeze.
    let head=0;
    for(let i=1;i<=row.length;i++){
      if(i<row.length&&row[i].change<.45&&row[i].sharpness>=18)continue;
      if((i-1-head)*step>=2)for(let j=head;j<i;j++)track.frames[j].risk||='freeze';
      head=i;
    }
  }
  return {samples:row.length,flow,...(track&&{track}),faceRatio:round(avg(f=>Number(f.face))),motion:round(avg(f=>f.change,row.slice(1))),
    texture:round(avg(f=>f.texture)),brightness:round(avg(f=>f.light)),sharpness:round(avg(f=>f.sharpness)),
    captionZone,audio:!!sound,issues:issues.sort((a,b)=>a.at-b.at),
    ...(peakDb!==undefined && {peakDb}),...(sound?.offsetMs!==undefined && {offsetMs:sound.offsetMs})};
}
