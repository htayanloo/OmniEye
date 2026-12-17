import { defaults, keys, needsFaces, type Engines } from "./engines.ts";
export type ResourceCamera={
  id:number; name:string;stream:string;engines:Engines|null;enabled:boolean;desks:number;
  status:"Online"|"Offline"|"Unverified";checked:number|null;resolution:string|null;model:string|null;
};
export type Capacity={used:number;total:number};
export type Server={cpu:number|null;ram:Capacity|null;disk:Capacity|null;appRam:number|null;ips:string[];runtime:string[]};
export type Snapshot={server:Server|null;cameras:ResourceCamera[]};
export function endpoint(stream:string){
  try{
    const url=new URL(stream);
    return url.hostname+":"+(url.port || (url.protocol==="rtsps:"?"322":"554"));
  }catch{return "Address unavailable";}
}
export function cameraState(c:ResourceCamera,stale:boolean){
  return !c.enabled?"Inactive":stale?"Unverified":c.status;
}
export function configured(c:ResourceCamera){
  const options=c.engines??defaults;
  return keys.filter(k=>options[k]&&(!needsFaces(k)||options.faces));
}
export function bytes(value:number){
  const gib=value/1073741824;
  return gib>=1?gib.toFixed(1)+" GiB":Math.round(value/1048576)+" MiB";
}
export function usage(cap:Capacity|null|undefined){
  return cap?.total?Math.min(100,Math.max(0,cap.used/cap.total*100)):null;
}
