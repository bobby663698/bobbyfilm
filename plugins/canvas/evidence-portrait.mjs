// Local-only, request-scoped worker. Do not call visionModel(): the asset
// helper may download a missing model. Read only our manifest-pinned bundle.
import {Worker,workerData,parentPort,isMainThread} from 'node:worker_threads';
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';

const task='canvas-portrait-v1';
const side=192;
const zones={top:.16,middle:.5,bottom:.78};

function inputOf(rgb,rect) {
  const width=Math.max(32,Math.round(rect.width/32)*32);
  const height=Math.max(32,Math.round(rect.height/32)*32);
  const size=width*height;
  const data=new Float32Array(3*size);
  for(let row=0;row<height;row++)for(let col=0;col<width;col++){
    const x=rect.x+Math.floor((col+.5)*rect.width/width);
    const y=rect.y+Math.floor((row+.5)*rect.height/height);
    const src=(y*side+x)*3;
    for(let c=0;c<3;c++)data[c*size+row*width+col]=rgb[src+c]/127.5-1;
  }
  return {width,height,data};
}

function measure(values,w,h) {
  if(values.length!==w*h||!values.every(Number.isFinite))throw Error('Invalid portrait result');
  let foreground=0;
  const occupied=[];
  for(let i=0;i<values.length;i++)if(values[i]>.6)foreground++;
  for(const [zone,level] of Object.entries(zones)){
    const start=Math.floor(Math.max(0,level-.09)*h);
    const end=Math.ceil(Math.min(1,level+.09)*h);
    let count=0,total=0;
    for(let y=start;y<end;y++)for(let x=Math.floor(w*.1);x<w*.9;x++){
      if(values[y*w+x]>.6)count++;
      total++;
    }
    if(count>.38*total)occupied.push(zone);
  }
  return {portrait:Math.round(foreground*1000/values.length)/1000,occupied};
}

async function analyze(frames) {
  const anchor=import.meta.resolve('bobbyfilm/kernel/vision-models');
  const {VISION_MODELS}=await import(anchor);
  const spec=VISION_MODELS['portrait.onnx'];
  const bytes=await readFile(new URL('../models/vision/portrait.onnx',anchor));
  if(!spec.bundled || bytes.length!==spec.bytes || createHash('sha256').update(bytes).digest('hex')!==spec.sha256)
    throw Error('Unavailable local portrait model');
  const ort=createRequire(anchor)('onnxruntime-web/wasm');
  ort.env.wasm.numThreads=1;
  const session=await ort.InferenceSession.create(bytes,{executionProviders:['wasm']});
  const result=[];
  try{
    for(const {rgb,rect} of frames){
      const {width,height,data}=inputOf(rgb,rect);
      const tensor=new ort.Tensor('float32',data,[1,3,height,width]);
      let output;
      try{
        output=await session.run({[session.inputNames[0]]:tensor});
        const alpha=output[session.outputNames.at(-1)];
        result.push(measure(alpha.data,width,height));
      }finally{
        tensor.dispose();
        for(const o of Object.values(output??{}))o.dispose();
      }
    }
  }finally{await session.release();}
  return result;
}

if(!isMainThread&&workerData?.task===task){
  // Block runtime network fallback inside this dedicated worker.
  globalThis.fetch=async()=>{throw Error('Offline inference only')};
  parentPort.postMessage(await analyze(workerData.frames));
}

// Select one midpoint per shot first, then fill from the ends. Copy only the
// selected thumbnails. Neither the pixels nor per-pixel masks enter the report.
export function collectPortraits(queue,track,rect,rgb) {
  if(!track?.frames.length||!rgb||Math.min(rect.width,rect.height)<48)return;
  const stride=side*side*3;
  const used=new Set();
  for(const [priority,fraction] of [.5,.18,.82].entries()){
    const frame=track.frames[Math.floor(track.frames.length*fraction)];
    if(used.has(frame)||['black','bright'].includes(frame.risk))continue;
    used.add(frame);
    const start=Math.round(frame.at/track.step)*stride;
    const copy=Uint8Array.from(rgb.subarray(start,start+stride));
    if(copy.length===stride)queue.push({priority,frame,rect,rgb:copy});
  }
}

export async function attachPortraits(queue,signal) {
  signal.throwIfAborted();
  if(!queue.length)return;
  const ordered=queue.slice().sort((a,b)=>a.priority-b.priority);
  const primary=ordered.filter(item=>item.priority===0);
  const selected=primary.length<=24?ordered.slice(0,24):
    Array.from({length:24},(_,i)=>primary[Math.floor((i+.5)*primary.length/24)]);
  const frames=selected.map(({rect,rgb})=>({rect,rgb}));
  const worker=new Worker(new URL('./evidence-portrait.mjs',import.meta.url),{
    workerData:{task,frames},execArgv:[],transferList:frames.map(f=>f.rgb.buffer),
  });
  let timer,abort;
  try{
    const result=await new Promise((resolve,reject)=>{
      abort=()=>reject(signal.reason);
      timer=setTimeout(()=>reject(new Error('Local portrait timeout')),20000);
      signal.addEventListener('abort',abort,{once:true});
      worker.once('message',resolve);
      worker.once('error',reject);
      worker.once('exit',()=>reject(new Error('Local portrait interrupted')));
    });
    signal.throwIfAborted();
    if(!Array.isArray(result)||result.length!==frames.length)throw Error('Incomplete portrait result');
    for(const [i,stats] of result.entries())Object.assign(selected[i].frame,stats);
  }finally{
    clearTimeout(timer);
    signal.removeEventListener('abort',abort);
    await worker.terminate();
  }
}
