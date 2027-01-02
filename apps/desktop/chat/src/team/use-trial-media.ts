import React from 'react';
import {teamCut} from 'bobbyfilm/editor-ui/lib/team-cut.ts';

// Some camera codecs expose sound and time updates but no video frames.
// Prepare the same local playback copy as the editor's own source player.
export function useTrialMedia(project:string,path?:string){
  let src='';
  try{if(path)src=teamCut(project).preview(path);}catch{ /* project closed */ }
  const [state,set]=React.useState<{for:string;copy?:string;failed?:boolean}>();
  const [retry,setRetry]=React.useState('');
  const fallback=state?.for===src?state:undefined;
  React.useEffect(()=>{
    if(!src||!path||retry!==src||fallback)return;
    const controller=new AbortController();
    const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(45000)]);
    const request=async()=>{
      try{
        const copy=await teamCut(project).preparePreview?.(path,signal);
        if(!controller.signal.aborted)set({for:src,copy,failed:!copy});
      }catch{if(!controller.signal.aborted)set({for:src,failed:true});}
    };
    void request();
    return ()=>controller.abort();
  },[project,path,src,retry,fallback]);
  const error=()=>{
    if(fallback?.copy)set({for:src,failed:true});
    else setRetry(src);
  };
  return {url:fallback?.copy??src,failed:!!path&&(!src||!!fallback?.failed),
    preparing:!!src&&retry===src&&!fallback,error,
    ready:(v:HTMLVideoElement)=>{
      if(v.videoWidth>0&&v.videoHeight>0)return true;
      v.pause();error();return false;
    }};
}
