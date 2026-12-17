import {useEffect,useState} from "react";
import {Icon} from "./Icon.tsx";
import {request} from "./api.ts";
import {engineNames,keys} from "./engines.ts";
import {cameraState,configured,endpoint,usage,bytes,type Snapshot,type ResourceCamera,type Capacity} from "./resourceModel.ts";
import "./resources.css";

const short={faces:"Face",people:"People",objects:"Objects",desks:"Desks",attendance:"Attendance",archive:"Archive"};
const states=["Online","Offline","Unverified","Inactive"];
const clock=new Intl.DateTimeFormat("en-GB",{timeZone:"Asia/Tehran",timeStyle:"medium"});
function Metric({name,trend,caption}:{name:string;trend:(number|null)[];caption:string}){
  const latest=trend.at(-1);
  const color=latest!=null && latest>90?"#ff8e83":"#5fddc5";
  const points=trend.map((v,i)=>v==null?"":(i && trend[i-1]!=null?"L":"M")+(i*4)+","+(40-v*.36)).join(" ");
  return <div className="resource-metric">
    <small>{name}</small>
    <div><strong>{latest==null?"—":latest.toFixed(1)+"%"}</strong>
      <svg viewBox="0 0 116 44" aria-label={name+" trend"}>
        <path d="M0 4H116 M0 22H116 M0 40H116" stroke="#283d50" fill="none"/>
        <path d={points} fill="none" stroke={color} strokeWidth="2"/>
        {latest!=null && <circle cx={(trend.length-1)*4} cy={40-latest*.36} r="2.6" fill={color}/>}
      </svg>
    </div>
    <progress max={100} value={latest??0} style={{accentColor:color}} aria-label={name}/>
    <small>{caption}</small>
  </div>;
}
const capacity=(c:Capacity|null|undefined)=>c?bytes(c.used)+" / "+bytes(c.total):"Unavailable";
function CameraNode({camera,stale,selected,click}:{camera:ResourceCamera;stale:boolean;selected:boolean;click:()=>void}){
  const state=cameraState(camera,stale),engines=configured(camera);
  return <button className="net-node" data-health={state} aria-pressed={selected} onClick={click}>
    <span><Icon name="camera"/><strong>{camera.name}</strong><em>{state}</em></span>
    <small>{endpoint(camera.stream)} · {camera.enabled?"Active":"Inactive"}{camera.resolution && " · "+camera.resolution}</small>
    {camera.model && <small>{camera.model}</small>}
    <span className="net-tags">{engines.map(k=><b key={k} title={engineNames[k]}>
      {short[k]}{k==="desks"?" "+camera.desks:""}</b>)}{!engines.length && <small>No engines</small>}</span>
  </button>;
}

export function Resources({manage}:{manage:()=>void}){
  const [history,save]=useState<Snapshot[]>([]);
  const [last,stamp]=useState(0);
  const [failed,fail]=useState(false);
  const [query,search]=useState("");
  const [status,filter]=useState("");
  const [engine,restrict]=useState("");
  const [chosen,select]=useState<number>();
  const [page,go]=useState(0);
  const [size,limit]=useState(8);
  useEffect(()=>{
    const controller=new AbortController();
    let timer:number,pending=false;
    async function poll(){
      if(document.hidden||pending||controller.signal.aborted)return;
      pending=true;
      try{
        const data:Snapshot=await (await request("resources","GET",undefined,controller.signal)).json();
        if(!controller.signal.aborted){
          save(prev=>[...prev.slice(-29).map(p=>({...p,cameras:[]})),data]);
          stamp(Date.now());fail(false);
        }
      }catch{if(!controller.signal.aborted)fail(true);}
      finally{
        pending=false;
        if(!controller.signal.aborted&&!document.hidden)timer=window.setTimeout(poll,5000);
      }
    }
    function resume(){clearTimeout(timer);void poll();}
    resume();document.addEventListener("visibilitychange",resume);
    return ()=>{controller.abort();clearTimeout(timer);document.removeEventListener("visibilitychange",resume);};
  },[]);
  const latest=history.at(-1),server=latest?.server,rows=latest?.cameras??[];
  const results=rows.filter(c=>(!status||cameraState(c,failed)===status) &&
    (!engine||configured(c).some(k=>k===engine)) &&
    (c.name+" "+endpoint(c.stream)+" "+(c.model??"")).toLowerCase().includes(query.trim().toLowerCase()));
  const count=size||Math.max(1,results.length);
  const pages=Math.max(1,Math.ceil(results.length/count));
  const index=Math.min(page,pages-1),visible=results.slice(index*count,(index+1)*count);
  const selected=visible.find(c=>c.id===chosen);
  const bands=Math.max(1,Math.ceil(visible.length/2));
  const ips=server?.ips??[];
  const address=ips[0]??location.hostname;
  return <main className="resources">
    <header>
      <div><h2>Server resources</h2><small>{failed?"Updates interrupted":last?"Updated "+clock.format(last)+" Tehran · Every 5 seconds":"Collecting metrics…"}</small></div>
      <button className="ghost" onClick={manage}>Manage cameras</button>
    </header>
    {failed && <p role="alert">Server unavailable. Values are from the last successful check. Retrying…</p>}
    <div className="resource-metrics">
      <Metric name="Host CPU" trend={history.map(h=>h.server?.cpu??null)} caption="Across all logical cores"/>
      <Metric name="Host RAM" trend={history.map(h=>usage(h.server?.ram))} caption={capacity(server?.ram)}/>
      <Metric name="Disk · app filesystem" trend={history.map(h=>usage(h.server?.disk))} caption={capacity(server?.disk)}/>
      <div className="resource-metric resource-address">
        <small>{ips.length?"Server IP":"Panel host"}</small><strong>{address}</strong>
        {ips.slice(1).map(ip=><small key={ip}>{ip}</small>)}
        {!!server?.runtime.length && <small>Runtime IP · {server.runtime.join(", ")}</small>}
        {server?.appRam!=null && <small>App container RAM · {bytes(server.appRam)}</small>}
      </div>
    </div>
    <div className="net-panel">
      <header><h2>Camera network</h2>
        <div className="net-counts">{states.map(s=><button key={s} data-health={s} aria-pressed={status===s}
          onClick={()=>{filter(status===s?"":s);go(0);}}>{rows.filter(c=>cameraState(c,failed)===s).length} {s}</button>)}</div>
      </header>
      <div className="net-filter">
        <input type="search" aria-label="Find camera" placeholder="Search name or IP" value={query} onChange={e=>{search(e.target.value);go(0);}}/>
        <select aria-label="Filter by configured engine" value={engine} onChange={e=>{restrict(e.target.value);go(0);}}>
          <option value="">All engines</option>{keys.map(k=><option key={k} value={k}>{engineNames[k]}</option>)}
        </select>
        <select aria-label="Nodes per page" value={size} onChange={e=>{limit(+e.target.value);go(0);}}>
          <option value={8}>8 nodes</option><option value={16}>16 nodes</option><option value={0}>All nodes</option>
        </select>
        <small>{results.length} / {rows.length} cameras</small>
      </div>
      {selected && <div className="net-detail">
        <strong>{selected.name} · #{selected.id}</strong> {selected.model} · {endpoint(selected.stream)}
        <small>Last check · {selected.checked?clock.format(selected.checked)+" Tehran":"No data"} · Frame · {selected.resolution??"Unknown"}</small>
        <small>Configured · {configured(selected).map(k=>engineNames[k]).join(", ")||"None"}
          {!selected.enabled?" · Paused while inactive":""}</small>
      </div>}
      {!visible.length?<p>{!latest?"Waiting for camera data…":"No matching network cameras."}</p>:
      <div className="net-scroll"><div className="net-graph" style={{height:bands*146+40}}>
        <svg viewBox="0 0 1000 1000" preserveAspectRatio="none" aria-hidden="true">
          {visible.map((c,i)=>{
            const x=i%2?705:295,y=(20+146*(Math.floor(i/2)+.5))*1000/(bands*146+40);
            return <path key={c.id} data-health={cameraState(c,failed)} data-focus={c.id===selected?.id}
              d={`M500 500 C${i%2?645:355} 500 ${i%2?570:430} ${y} ${x} ${y}`}/>;
          })}
        </svg>
        <div className="net-hub"><Icon name="monitor"/><strong>OmniEye</strong><small>{address}</small></div>
        {visible.map((c,i)=><div className="net-slot" style={{top:20+146*Math.floor(i/2),[i%2?"right":"left"]:"1.5%"}} key={c.id}>
          <CameraNode camera={c} stale={failed} selected={selected?.id===c.id} click={()=>select(chosen===c.id?undefined:c.id)}/>
        </div>)}
      </div></div>}
      <footer>
        <small>Logical connections · Tags show configured engines. Desk numbers count areas. Without a recent monitor check, status is unverified.</small>
        {pages>1 && <div className="net-filter">
          <button className="ghost" disabled={!index} onClick={()=>go(index-1)}>Previous</button>
          {index+1} / {pages}
          <button className="ghost" disabled={index>=pages-1} onClick={()=>go(index+1)}>Next</button>
        </div>}
      </footer>
    </div>
  </main>;
}
