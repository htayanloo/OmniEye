import { useCallback, useEffect, useRef, useState } from "react";
import { request } from "./api.ts";
import { Preview } from "./Preview.tsx";
import { cropFrame } from "./ReviewPhoto.tsx";
import { appendPhotos } from "./photos.ts";
import { directions, labels, type Pose } from "./pose.ts";

export function CameraEnrollment({stream,takePhoto,add,busy}:{
  stream:string; takePhoto:(frame:Blob)=>void; add:(image:string)=>void; busy:boolean;
}) {
  const [auto,enable] = useState(false);
  const [message,tell] = useState("");
  const latest = useRef<Blob|undefined>(undefined);
  const sample = useCallback((blob:Blob)=>{latest.current=blob;},[]);
  const collected = useRef(new Set<string>());
  useEffect(()=>{
    if(!auto || busy) return;
    const controller = new AbortController();
    const {signal} = controller;
    let timer:number;
    let best: {frame:Blob; pose:Pose}|undefined;
    async function check() {
      const frame = latest.current;
      latest.current = undefined;
      try {
        if(!frame || document.hidden) { best=undefined; return; }
        const [image] = await appendPhotos([], [frame]);
        const pose:Pose = await (await request("webcam/pose","POST",{image},signal)).json();
        if(signal.aborted || document.hidden) return;
        const angle = pose.direction;
        if(!Object.hasOwn(directions,angle) || collected.current.has(angle)) {
          best=undefined;
          tell(angle==="multiple"?"Only one person should be visible.":collected.current.has(angle)?"Turn slightly for another angle.":"Move closer until both eyes are visible.");
          return;
        }
        if(!best || best.pose.direction!==angle) {
          best={frame,pose};
          tell(labels[angle]+" · Hold still");
          return;
        }
        const chosen = (best.pose.quality??0)>(pose.quality??0) ? best : {frame,pose};
        best=undefined;
        const {x,y,width,height} = chosen.pose;
        if(x==null || y==null || !width || !height) return;
        const url = URL.createObjectURL(chosen.frame);
        try {
          const photo = await cropFrame(url,{x,y,width,height});
          if(signal.aborted || document.hidden) return;
          collected.current.add(angle);
          add(photo);
          tell(labels[angle]+" captured. Review before saving.");
          if(collected.current.size>=4) enable(false);
        } finally { URL.revokeObjectURL(url); }
      } catch(e) {
        best=undefined;
        if(!signal.aborted) tell(e instanceof Error?e.message:"Camera analysis unavailable.");
      } finally {
        if(!signal.aborted) timer=window.setTimeout(check,500);
      }
    }
    void check();
    return ()=>{controller.abort();window.clearTimeout(timer);};
  },[auto,busy,add]);
  return <>
    <button className="ghost" type="button" disabled={busy} aria-pressed={auto}
      onClick={()=>{collected.current.clear();latest.current=undefined;enable(!auto);tell(auto?"":"Start live preview and turn slowly. Up to four views.");}}>
      {auto?"Stop auto capture":"Auto capture camera angles"}
    </button>
    <small role="status">{message}</small>
    <Preview stream={stream} onSample={sample} takePhoto={takePhoto}/>
  </>;
}
