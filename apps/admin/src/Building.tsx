import { PlanEditor } from "./PlanEditor.tsx";
import { planes, type Layout } from "./plans.ts";
import { useEffect, useMemo, useRef, useState } from "react";
import { initialView, position, projection, who, sightingRows,
  type CameraPin, type Pin } from "./buildingModel.ts";
import { renderSite } from "./buildingScene.ts";
import { request } from "./api.ts";
import { defaults } from "./engines.ts";
import { follow } from "./feed.ts";
import { Icon } from "./Icon.tsx";
import "./building.css";

const clock = new Intl.DateTimeFormat("en-GB",{timeZone:"Asia/Tehran",timeStyle:"medium"});
const clamp = (v:number, min:number, max:number) => Math.min(max,Math.max(min,v));
// One request per visible enrollment photo, shared across cameras and map notices.
function usePortraits(cameras: CameraPin[]) {
  const ids = [...new Set(cameras.flatMap(c=>c.photoIds ?? []))].filter(id=>id!==null).sort().join(",");
  const active = useRef(new Map<number, AbortController>());
  const [images,setImages] = useState<Record<number,string>>({});
  useEffect(()=>{
    const wanted = new Set(ids ? ids.split(",").map(Number) : []);
    for(const [id,controller] of active.current) {
      if(wanted.has(id)) continue;
      controller.abort();
      active.current.delete(id);
      setImages(prev=>{const next={...prev}; delete next[id]; return next;});
    }
    for(const id of wanted) {
      if(active.current.has(id)) continue;
      const controller = new AbortController();
      active.current.set(id,controller);
      const {signal} = controller;
      void request("building/photo/"+id,"GET",undefined,signal).then(r=>r.blob()).then(blob=>{
        if(signal.aborted) return;
        const url = URL.createObjectURL(blob);
        signal.addEventListener("abort",()=>URL.revokeObjectURL(url),{once:true});
        setImages(prev=>({...prev,[id]:url}));
      }).catch(()=>{/* Keep the identity visible if the photo was removed. */});
    }
  },[ids]);
  useEffect(()=>()=>{for(const controller of active.current.values()) controller.abort(); active.current.clear();},[]);
  return images;
}

function CameraView({ camera, connected }: {camera: CameraPin; connected: (id?: number) => void}) {
  const [url,set] = useState("");
  const [message,tell] = useState("Connecting…");
  const { id, revision, stream, engines } = camera;
  const { faces, people } = engines ?? defaults;
  useEffect(() => {
    const controller = new AbortController();
    const {signal} = controller;
    let last = -Infinity, pending = false;
    void follow(stream, signal, blob => {
      connected(id);
      set(URL.createObjectURL(blob));
      if ((!faces && !people) || pending || performance.now()-last < 2000) return;
      pending = true;
      last = performance.now();
      void request(`dashboard/${id}/${revision}/recognize?faces=${faces}&objects=${people}`,
        "POST", undefined, signal).then(() => tell("")).catch(() => {
          if (!signal.aborted) tell("Analysis unavailable");
        }).finally(() => { pending=false; });
    }, error => { connected(undefined); set(""); tell(error); });
    return () => { controller.abort(); connected(undefined); };
  }, [stream, id, revision, faces, people, connected]);
  useEffect(() => () => { if(url) URL.revokeObjectURL(url); }, [url]);
  return <div className="site-feed">
    {url && <img src={url} alt={camera.name+" live video"} />}
    {(!url || message==="Analysis unavailable") && <small>{message}</small>}
  </div>;
}

export function Building({ manage }: { manage: () => void }) {
  const [layout,setLayout]=useState<Layout>();
  const [index,switchMap]=useState(0);
  const [editing,edit]=useState<CameraPin[]>();
  const [error,fail]=useState(false);
  const [retry,refresh]=useState(0);
  useEffect(()=>{
    const controller=new AbortController();
    request("building/layout","GET",undefined,controller.signal).then(r=>r.json()).then(data=>{
      if(!controller.signal.aborted){setLayout(data);fail(false);}
    }).catch(()=>{if(!controller.signal.aborted)fail(true);});
    return ()=>controller.abort();
  },[retry]);
  if(error)return <main className="site-map">Layout unavailable. <button onClick={()=>{fail(false);refresh(v=>v+1);}}>Retry</button></main>;
  if(!layout)return <main className="site-map">Loading maps…</main>;
  const active=Math.min(index,layout.maps.length-1);
  if(editing)return <PlanEditor layout={layout} start={active} pins={editing} finish={(updated,i)=>{
    edit(undefined);
    if(updated){setLayout(updated);switchMap(i??0);}else refresh(v=>v+1);
  }}/>;
  return <MapView key={layout.version} layout={layout} index={active} switchMap={switchMap}
    manage={manage} design={edit} reloadLayout={()=>refresh(v=>v+1)}/>;
}

function MapView({manage,layout,index,switchMap,design,reloadLayout}:{
  manage:()=>void;layout:Layout;index:number;switchMap:(i:number)=>void;
  design:(pins:CameraPin[])=>void;reloadLayout:()=>void;
}) {
  const site=layout.maps[index];
  const surfaces=useMemo(()=>planes(site),[site]);
  const all=useMemo(()=>layout.maps.flatMap((m,i)=>planes(m).map(f=>({...f,map:i}))),[layout]);
  const levels=surfaces.map(f=>f.id);
  function levelName(l:number) {
    const f=all.find(f=>f.id===l);
    if(!f)return l<0?"All levels":"Unknown floor";
    return (f.map!==index?layout.maps[f.map].name+" / ":"")+
      (site.buildings.length>1 || f.map!==index ? f.building+" · ":"")+f.name;
  }
  const [rows,load] = useState<CameraPin[]>();
  const [level,focus] = useState(-1);
  const [view,orbit] = useState(initialView);
  const [size,resize] = useState({width:700,height:680});
  const [selected,select] = useState<number>();
  const [edit,prepare] = useState<CameraPin>();
  const [draft,place] = useState<Pin | null>(null);
  const [saving,wait] = useState(false);
  const [reload,refresh] = useState(0);
  const [failed,fail] = useState(false);
  const [message,tell] = useState("");
  const [query,search] = useState("");
  const [watch,preview] = useState(false);
  const [online,connected] = useState<number>();
  const canvas = useRef<HTMLCanvasElement>(null);
  const drag = useRef<{x:number;y:number;pan:boolean;view:typeof view;id:number} | null>(null);
  const camera = rows?.find(c=>c.id===selected);
  const mapped = rows?.filter(c=>c.point && levels.includes(c.point.level)) ?? [];
  const sightings = failed ? [] : mapped.filter(c=>c.seen && c.total).sort((a,b)=>b.seen!-a.seen!);
  const portraits = usePortraits(sightings);
  function avatar(id?:number|null) {
    return id && portraits[id] ? <img className="site-avatar" alt="" src={portraits[id]} title="Enrollment photo"/> : <Icon name="people"/>;
  }
  const recent = sightings.flatMap(c=>sightingRows(c).map((person,i)=>({c,...person,key:c.id+"-"+i})));
  const {project,pick} = projection(size.width,size.height,level,view,surfaces);

  useEffect(() => {
    const controller = new AbortController();
    let timer:number;
    async function poll() {
      if (document.hidden || controller.signal.aborted) return;
      try {
        const sent = performance.now();
        const data: (CameraPin & {ttl:number})[] =
          await (await request("building","GET",undefined,controller.signal)).json();
        if (!controller.signal.aborted) {
          if(data[0] && data[0].layoutVersion!==layout.version) reloadLayout();
          load(data.map(c=>({...c, expires:sent+c.ttl})));
          fail(false);
        }
      } catch {
        if (!controller.signal.aborted) fail(true);
      } finally {
        if (!controller.signal.aborted && !document.hidden) timer=window.setTimeout(poll,2500);
      }
    }
    void poll();
    const visibility = () => {
      clearTimeout(timer);
      preview(false);
      if(document.hidden) load(current=>current?.map(c=>({...c,seen:null,names:[],total:0})));
      refresh(v=>v+1);
    };
    document.addEventListener("visibilitychange",visibility);
    return () => {
      clearTimeout(timer); controller.abort();
      document.removeEventListener("visibilitychange",visibility);
    };
  },[reload]);

  useEffect(() => {
    const deadlines = rows?.flatMap(c=>c.seen && c.expires ? [c.expires] : []);
    if (!deadlines?.length) return;
    const timer = window.setTimeout(()=>{
      const now = performance.now();
      load(current=>current?.map(c=>c.expires && c.expires<=now
        ? {...c, seen:null, total:0, names:[]} : c));
    }, Math.max(0, Math.min(...deadlines)-performance.now())+1);
    return ()=>clearTimeout(timer);
  },[rows]);

  useEffect(() => {
    const el = canvas.current!;
    const observer = new ResizeObserver(([entry])=>{
      const {width,height} = entry.contentRect;
      if(width && height) resize({width,height});
    });
    observer.observe(el);
    return ()=>observer.disconnect();
  },[]);
  useEffect(() => {
    const el = canvas.current!;
    const ratio = Math.min(2,window.devicePixelRatio || 1);
    el.width=size.width*ratio; el.height=size.height*ratio;
    const ctx = el.getContext("2d");
    if(ctx) {
      ctx.setTransform(ratio,0,0,ratio,0,0);
      renderSite(ctx,size.width,size.height,level,view,!!edit,surfaces);
    }
  },[size,level,view,edit,surfaces]);

  function changeLevel(l:number) {
    focus(l); orbit(initialView); tell("");
    if(edit) place(null);
  }
  function choose(c:CameraPin) {
    if(edit) return;
    select(c.id); preview(false); tell("");
    if(c.point) {
      const owner=all.find(f=>f.id===c.point!.level);
      if(owner && owner.map!==index) {switchMap(owner.map);changeLevel(c.point.level);}
      else if(level!==-1) changeLevel(c.point.level);
    }
    if(!c.point) begin(c);
  }
  function begin(c:CameraPin) {
    select(c.id); prepare(c); preview(false);
    const here=c.point && levels.includes(c.point.level)?c.point:null;
    changeLevel(here?.level ?? (level<0?surfaces.find(f=>!f.yard)!.id:level));
    place(here);
  }
  function cancel() {
    prepare(undefined); place(null); tell("");
  }
  async function save(point:Pin|null) {
    if(!edit || saving) return;
    wait(true);
    try {
      const {id,revision,version} = edit;
      await request("building","PUT",{id,revision,version,point,layout_version:layout.version});
      load(current=>current?.map(c=>c.id===id?{...c,point,version:version+1,total:0,seen:null,names:[]}:c));
      cancel(); refresh(v=>v+1);
      tell(point?"Camera position saved.":"Camera removed from map.");
    } catch (e) { tell(e instanceof Error?e.message:"Could not save position."); }
    finally { wait(false); }
  }
  function drop(x:number,y:number) {
    const r=canvas.current!.getBoundingClientRect();
    const next=pick(x-r.left,y-r.top);
    if(next) { place(next); tell(""); }
    else tell("Choose a point on the floor, outside empty space.");
  }
  const visible = rows?.filter(c=>(c.name+" "+c.stream).toLowerCase().includes(query.trim().toLowerCase())) ?? [];
  const health = (c:CameraPin)=> online===c.id && c.enabled ? "Online" :
    failed && c.enabled ? "Unverified" : c.health;
  return <main className="site-map">
    <div className="site-heading">
      <div><h2>Building view</h2><small>{site.buildings.length} buildings · {surfaces.filter(f=>!f.yard).length} floors · {mapped.length} cameras here</small></div>
      <select aria-label="Current map" value={index} disabled={saving} onChange={e=>{
        const i=+e.target.value;
        switchMap(i);preview(false);if(!edit)select(undefined);
        changeLevel(edit?planes(layout.maps[i]).find(f=>!f.yard)!.id:-1);
      }}>{layout.maps.map((m,i)=><option key={i} value={i}>{m.name}</option>)}</select>
      <button disabled={!!edit || !rows || failed} onClick={()=>design(rows??[])}>Edit maps</button>
      <button className="ghost" onClick={manage} disabled={!!edit}>Manage cameras</button>
    </div>
    <div className="site-grid">
      <div className="site-stage">
        <div className="site-levels">
          {[-1,...levels].map(l=><button key={l} disabled={saving || (!!edit && l<0)}
            aria-pressed={level===l} onClick={()=>changeLevel(l)}>{levelName(l)}</button>)}
        </div>
        <div className="site-space">
          <canvas ref={canvas} aria-label="Rotatable 3D building and courtyard" data-edit={!!edit}
            onPointerDown={e=>{
              if (!e.isPrimary || saving) return;
              e.currentTarget.setPointerCapture(e.pointerId);
              drag.current={id:e.pointerId,x:e.clientX,y:e.clientY,view,pan:e.shiftKey || e.button===1};
            }}
            onPointerMove={e=>{
              const d=drag.current;
              if(!d || d.id!==e.pointerId) return;
              const x=e.clientX-d.x, y=e.clientY-d.y;
              if(edit && !d.pan) { drop(e.clientX,e.clientY); return; }
              orbit(d.pan?{...d.view,dx:d.view.dx+x,dy:d.view.dy+y}:
                {...d.view,yaw:d.view.yaw+x*.008,pitch:clamp(d.view.pitch+y*.005,.16,.9)});
            }}
            onPointerUp={e=>{
              if(drag.current?.id!==e.pointerId) return;
              if(edit && !drag.current.pan) drop(e.clientX,e.clientY);
              drag.current=null;
            }}
            onLostPointerCapture={()=>{drag.current=null;}}
          />
          {mapped.map(c=>{
            if(edit?.id===c.id || !c.point || (level!==-1 && c.point.level!==level)) return null;
            const [left,top]=project(position(c.point,surfaces));
            const recent=!failed && !!c.seen;
            return <button key={c.id} className="site-pin" data-health={health(c)} data-seen={recent}
              aria-pressed={selected===c.id} disabled={!!edit} style={{left,top}}
              title={c.name+" · "+levelName(c.point.level)+" · "+health(c)}
              onClick={()=>choose(c)}>
              <Icon name="camera"/><span>{c.name}{recent && <b>{who(c)}</b>}</span>
            </button>;
          })}
          {edit && draft && <div className="site-pin site-draft"
            style={{left:project(position(draft,surfaces))[0],top:project(position(draft,surfaces))[1]}}>
            <Icon name="camera"/><span>{edit.name}</span>
          </div>}
          <div className="site-tools">
            <button aria-label="Zoom in" onClick={()=>orbit({...view,zoom:Math.min(3,view.zoom*1.2)})}>+</button>
            <button aria-label="Zoom out" onClick={()=>orbit({...view,zoom:Math.max(.58,view.zoom/1.2)})}>−</button>
            <button aria-label="Rotate" onClick={()=>orbit({...view,yaw:view.yaw+Math.PI/6})}>↻</button>
            <button aria-label="Reset view" onClick={()=>orbit(initialView)}><Icon name="expand"/></button>
          </div>
          {sightings.length>0 && !edit && <div className="site-notice" role="status">
            {recent.slice(0,3).map(({c,name,photo,key})=><button key={key} onClick={()=>{choose(c);changeLevel(c.point!.level);}}>
              {avatar(photo)}<span><b dir="auto">{name}</b><small>{levelName(c.point!.level)} · {c.name} · {clock.format(c.seen!)}</small></span>
            </button>)}
          </div>}
        </div>
        <div className="site-legend">
          {["Online","Inactive","Offline","Unverified"].map(h=><span key={h} data-health={h}><i/>{h}</span>)}
          <small>{edit?"Click or drag to place · Shift-drag to pan":"Drag to orbit · Shift-drag to pan"}</small>
        </div>
      </div>
      <div className="site-side">
        {!camera && !edit && !!rows?.length && <p>Select an unplaced camera to position it. Select a marker to see live video or move it.</p>}
        {failed && <p role="alert">Map updates unavailable. Retrying…</p>}
        {message && <p role="status">{message}</p>}
        {edit ? <div className="site-card">
          <h3>Place {edit.name}</h3>
          <p>Choose a level above and click the camera location on the highlighted surface.</p>
          <strong>{levelName(level)}</strong>
          <div className="row">
            <button disabled={!draft || saving} onClick={()=>save(draft)}>Save position</button>
            <button className="ghost" disabled={saving} onClick={cancel}>Cancel</button>
          </div>
          {edit.point && <button className="ghost" disabled={saving} onClick={()=>save(null)}>Remove from map</button>}
        </div> : camera && <div className="site-card">
          <h3>{camera.name}</h3>
          <small>{camera.point?levelName(camera.point.level):"Unplaced"} · {camera.enabled?"Active · "+health(camera):"Inactive"}</small>
          {camera.engines && !camera.engines.people && !camera.engines.faces &&
            <p>Enable People detection or Face recognition for sightings.</p>}
          {!failed && camera.seen && <div className="site-identities">
            {sightingRows(camera).map(({name,photo},i)=><div key={i}>{avatar(photo)}<b dir="auto">{name}</b></div>)}
            <small>Seen at {clock.format(camera.seen)} Tehran</small>
          </div>}
          {watch && camera.enabled && <CameraView key={camera.id+":"+camera.revision} camera={camera} connected={connected}/>}
          <div className="row">
            <button onClick={()=>begin(camera)}>{camera.point?"Move":"Place"}</button>
            {camera.enabled && <button className="ghost" onClick={()=>preview(!watch)}>{watch?"Close video":"Live video"}</button>}
          </div>
        </div>}
        {sightings.length>0 && <div className="site-activity">
          <h3>Recently seen · {recent.length}</h3>
          {recent.map(({c,name,photo,key})=><button key={key} disabled={!!edit} onClick={()=>{choose(c);changeLevel(c.point!.level);}}>
            {avatar(photo)}
            <span><b dir="auto">{name}</b><small>{c.name} · {levelName(c.point!.level)}</small></span>
            <time>{clock.format(c.seen!)}</time>
          </button>)}
        </div>}
        <h3>Cameras</h3>
        <input type="search" aria-label="Find a camera" placeholder="Search name or address" value={query} onChange={e=>search(e.target.value)}/>
        <div className="site-list">
          {visible.map(c=><button key={c.id} data-health={health(c)} aria-pressed={selected===c.id}
            disabled={!!edit} onClick={()=>choose(c)}>
            <i/><span>{c.name}<small>{c.point?levelName(c.point.level):"Unplaced"} · #{c.id}</small></span>
            <small>{health(c)}</small>
          </button>)}
          {!rows && !failed && <p>Loading cameras…</p>}
          {rows && !visible.length && <p>{rows.length?"No matching cameras.":"Add a network camera to start placing cameras."}</p>}
        </div>
        <small>Run the background monitor for building-wide updates. Sightings show the last 15 seconds in Tehran time. Unverified means no recent connection check.</small>
      </div>
    </div>
  </main>;
}
