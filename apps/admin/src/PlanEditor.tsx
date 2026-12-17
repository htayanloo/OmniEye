import {useEffect,useRef,useState} from "react";
import {request} from "./api.ts";
import {block,planes,indexOfPoint,stroke,template,tools,unsupported,type Layout,type Tile} from "./plans.ts";
import {initialView,position,projection,type CameraPin} from "./buildingModel.ts";
import {renderSite} from "./buildingScene.ts";
import "./planEditor.css";

type Draft={plan:Layout;map:number;building:number;floor:number};
export function PlanEditor({layout,start,pins,finish}:{
  layout:Layout;start:number;pins:CameraPin[];finish:(layout?:Layout,index?:number)=>void;
}) {
  const [draft,set]=useState<Draft>({plan:layout,map:start,building:0,floor:layout.maps[start].buildings[0].floors.findIndex(f=>!f.yard)});
  const past=useRef<Draft[]>([]),future=useRef<Draft[]>([]);
  const {plan,map,building,floor}=draft;
  const site=plan.maps[map],house=site.buildings[building],layer=house.floors[floor];
  const [tool,brush]=useState<Tile>("f");
  const [mode,choose]=useState<"Brush"|"Rectangle"|"Orbit">("Rectangle");
  const [all,overview]=useState(false);
  const [view,orbit]=useState(initialView);
  const [count,amount]=useState(1);
  const [saving,wait]=useState(false),[error,fail]=useState("");
  const canvas=useRef<HTMLCanvasElement>(null);
  const [size,resize]=useState({w:640,h:520});
  const [preview,paint]=useState<string>();
  const drag=useRef<{id:number;a:number;b:number;tiles:string;angle:boolean;view:typeof view;x:number;y:number}|undefined>(undefined);
  const next=useRef(Math.max(...layout.maps.flatMap(planes).map(f=>f.id))+1);
  const surfaces=planes(site).map(f=>f.id===layer.id && preview?{...f,tiles:preview}:f);
  const level=all?-1:layer.id;
  const {pick,project}=projection(size.w,size.h,level,view,surfaces);
  const blocked=unsupported(plan,pins);
  const floors=house.floors.filter(f=>!f.yard);
  const reset=()=>{overview(false);orbit(initialView);paint(undefined);drag.current=undefined;};
  function record(change:(d:Draft)=>void) {
    const d=structuredClone(draft);
    change(d);
    past.current.push(draft);
    if(past.current.length>80) past.current.shift();
    future.current=[];fail("");set(d);
  }
  function travel(back:boolean) {
    const a=back?past:future,b=back?future:past;
    const d=a.current.pop(); if(!d)return;
    b.current.push(draft);reset();fail("");set(d);
  }
  function changeFloor(tiles:string) {
    record(d=>{d.plan.maps[map].buildings[building].floors[floor].tiles=tiles;});
  }
  function add(kind:"map"|"building"|"floor"|"copy"|"yard") {
    reset();
    record(d=>{
      if(kind==="map") {
        d.map=d.plan.maps.length;d.building=0;d.floor=0;
        d.plan.maps.push({name:"Site "+(d.map+1),buildings:[block(next.current,0,count)]});
        next.current+=count;return;
      }
      const buildings=d.plan.maps[map].buildings;
      if(kind==="building") {
        d.building=buildings.length;d.floor=0;
        const b=block(next.current,d.building,count);
        while(buildings.some(other=>other.x===b.x && other.y===b.y)) b.x+=15;
        buildings.push(b);next.current+=count;overview(true);return;
      }
      const target=buildings[building].floors;
      const yard=kind==="yard";
      d.floor=target.length;
      target.push({id:next.current++,name:yard?"Courtyard":"Floor "+(floors.length+1),yard,
        tiles:kind==="copy"?layer.tiles:template(yard?"Garden":"Rectangle")});
    });
  }
  function shift(step:number) {
    const nextFloor=floors[floors.indexOf(layer)+step];
    if(!nextFloor)return;
    const target=house.floors.indexOf(nextFloor);
    record(d=>{
      const list=d.plan.maps[map].buildings[building].floors;
      [list[floor],list[target]]=[list[target],list[floor]];
      d.floor=target;
    });
    overview(true);
  }
  function remove(kind:"map"|"building"|"floor") {
    if(!confirm("Remove this "+kind+" and its contents from the draft?"))return;
    reset();
    record(d=>{
      if(kind==="map"){d.plan.maps.splice(map,1);d.map=d.building=d.floor=0;}
      if(kind==="building"){d.plan.maps[map].buildings.splice(building,1);d.building=d.floor=0;}
      if(kind==="floor"){d.plan.maps[map].buildings[building].floors.splice(floor,1);d.floor=0;}
    });
  }
  async function save(){
    if(blocked.length || saving)return;
    for(const m of plan.maps) for(const b of m.buildings) for(const f of b.floors) {
      if(!m.name.trim()||!b.name.trim()||!f.name.trim())return fail("Name every map, building and floor.");
      if(!/[^.]/.test(f.tiles))return fail("Add floor space to "+m.name+" / "+b.name+" / "+f.name);
    }
    wait(true);fail("");
    try{
      const version=await (await request("building/layout","PUT",plan)).json();
      finish({...plan,version},map);
    }catch(e){fail(e instanceof Error?e.message:"Could not save the plan.");}
    finally{wait(false);}
  }
  useEffect(()=>{
    const observer=new ResizeObserver(([e])=>resize({w:e.contentRect.width,h:e.contentRect.height}));
    observer.observe(canvas.current!);return ()=>observer.disconnect();
  },[]);
  useEffect(()=>{
    const el=canvas.current!,ratio=Math.min(2,window.devicePixelRatio||1);
    el.width=size.w*ratio;el.height=size.h*ratio;
    const ctx=el.getContext("2d");if(!ctx)return;
    ctx.setTransform(ratio,0,0,ratio,0,0);
    renderSite(ctx,size.w,size.h,level,view,false,surfaces,!all);
  },[draft,view,preview,size,level]);
  function cell(e:React.PointerEvent<HTMLCanvasElement>){
    const r=e.currentTarget.getBoundingClientRect();
    const pt=pick(e.clientX-r.left,e.clientY-r.top,true);
    return pt?indexOfPoint(pt.x,pt.y):-1;
  }
  function update(e:React.PointerEvent<HTMLCanvasElement>){
    const d=drag.current;
    if(!d || d.id!==e.pointerId)return;
    if(d.angle){
      const dx=e.clientX-d.x,dy=e.clientY-d.y;
      orbit(e.shiftKey?{...d.view,dx:d.view.dx+dx,dy:d.view.dy+dy}:
        {...d.view,yaw:d.view.yaw+dx*.008,pitch:Math.max(.15,Math.min(.9,d.view.pitch+dy*.005))});
      return;
    }
    const i=cell(e);if(i<0)return;
    d.tiles=mode==="Rectangle"?stroke(layer.tiles,d.a,i,tool,true):stroke(d.tiles,d.b,i,tool,false);
    d.b=i;paint(d.tiles);
  }
  return <main className="site-map planner">
    <div className="site-heading"><div><h2>3D plan editor</h2><small>{site.name} / {house.name} / {layer.name}</small></div>
      <div className="row">
        <button className="ghost" disabled={saving} onClick={()=>{if(layout===plan || confirm("Discard unsaved layout changes?"))finish();}}>Cancel</button>
        <button disabled={saving || !!blocked.length} onClick={save}>{saving?"Saving…":"Save maps"}</button>
      </div>
    </div>
    {error && <p role="alert">{error}</p>}
    {!!blocked.length && <p role="alert">Restore the floor under these cameras or move them in Building view before editing: {blocked.map(c=>c.name).join(", ")}</p>}
    <fieldset disabled={saving} className="site-grid">
      <div className="site-stage">
        <div className="site-levels">
          <button aria-pressed={all} onClick={()=>{overview(!all);orbit(initialView);}}>{all?"Edit floor":"Preview site"}</button>
          {(["Brush","Rectangle","Orbit"] as const).map(m=>
            <button key={m} aria-pressed={!all&&m===mode} onClick={()=>{overview(false);choose(m);}}>{m}</button>)}
          <button disabled={!past.current.length} onClick={()=>travel(true)}>Undo</button>
          <button disabled={!future.current.length} onClick={()=>travel(false)}>Redo</button>
        </div>
        <div className="site-space">
          <canvas ref={canvas} aria-label="3D floor editor" data-edit={!all&&mode!=="Orbit"}
            onPointerDown={e=>{
              if(!e.isPrimary || saving)return;
              const angle=all||mode==="Orbit"||e.shiftKey||e.altKey;
              const a=cell(e);if(!angle&&a<0)return;
              e.currentTarget.setPointerCapture(e.pointerId);
              drag.current={id:e.pointerId,a,b:a,angle,tiles:layer.tiles,view,x:e.clientX,y:e.clientY};update(e);
            }}
            onPointerMove={update}
            onPointerUp={e=>{
              const d=drag.current;if(!d||d.id!==e.pointerId)return;
              update(e);if(!d.angle && d.tiles!==layer.tiles)changeFloor(d.tiles);
              drag.current=undefined;paint(undefined);
            }}
            onLostPointerCapture={()=>{drag.current=undefined;paint(undefined);}}/>
          {pins.map(c=>{
            const p=c.point;
            if(!p||!surfaces.some(f=>f.id===p.level)||(!all&&p.level!==level))return null;
            const [left,top]=project(position(p,surfaces));
            return <span className="plan-camera" key={c.id} style={{left,top}}>● {c.name}</span>;
          })}
          <div className="site-tools">
            <button aria-label="Zoom in" onClick={()=>orbit({...view,zoom:Math.min(view.zoom*1.2,4)})}>+</button>
            <button aria-label="Zoom out" onClick={()=>orbit({...view,zoom:Math.max(view.zoom/1.2,.5)})}>−</button>
            <button aria-label="Reset view" onClick={()=>orbit(initialView)}>↺</button>
          </div>
        </div>
        <div className="site-levels">
          {(Object.keys(tools) as Tile[]).map(k=><button key={k} aria-pressed={!all&&mode!=="Orbit"&&tool===k}
            data-tool={k} onClick={()=>{brush(k);overview(false);if(mode==="Orbit")choose("Brush");}}>{tools[k]}</button>)}
        </div>
        <p>{all?"Drag to orbit the entire map.":"Drag to draw. Alt-drag rotates the plan. Shift-drag pans. Each item includes its floor."}</p>
      </div>
      <div className="site-side">
        <h3>Map</h3>
        <select aria-label="Map" value={map} onChange={e=>{reset();set({...draft,map:+e.target.value,building:0,floor:0});}}>
          {plan.maps.map((m,i)=><option key={i} value={i}>{m.name}</option>)}</select>
        <input aria-label="Map name" maxLength={60} value={site.name} onChange={e=>record(d=>{d.plan.maps[map].name=e.target.value;})}/>
        <label>Floors in new buildings <input type="number" min={1} max={100} value={count} onChange={e=>amount(Math.min(100,Math.max(1,Math.floor(+e.target.value))))}/></label>
        <div className="row"><button onClick={()=>add("map")}>+ Map</button>
          <button className="ghost" disabled={plan.maps.length===1} onClick={()=>remove("map")}>Remove map</button></div>
        <h3>Building</h3>
        <select aria-label="Building" value={building} onChange={e=>{reset();set({...draft,building:+e.target.value,floor:0});}}>
          {site.buildings.map((b,i)=><option key={i} value={i}>{b.name}</option>)}</select>
        <input aria-label="Building name" maxLength={60} value={house.name} onChange={e=>record(d=>{d.plan.maps[map].buildings[building].name=e.target.value;})}/>
        <div className="plan-pos">{(["x","y"] as const).map(k=><label key={k}>Position {k.toUpperCase()}
          <input type="number" min={-1000} max={1000} value={house[k]} onChange={e=>{
            overview(true);record(d=>{d.plan.maps[map].buildings[building][k]=Math.min(1000,Math.max(-1000,Math.trunc(+e.target.value)));});
          }}/></label>)}</div>
        <div className="row"><button onClick={()=>add("building")}>+ Building</button>
          <button className="ghost" disabled={site.buildings.length===1} onClick={()=>remove("building")}>Remove</button></div>
        <h3>Floors · {floors.length}</h3>
        <select aria-label="Floor" value={floor} onChange={e=>{reset();set({...draft,floor:+e.target.value});}}>
          {house.floors.map((f,i)=><option key={f.id} value={i}>{f.yard?"Outdoor":floors.indexOf(f)+1} · {f.name}</option>)}</select>
        <input aria-label="Floor name" maxLength={60} value={layer.name} onChange={e=>record(d=>{d.plan.maps[map].buildings[building].floors[floor].name=e.target.value;})}/>
        <div className="row">
          {!layer.yard && <>
            <button className="ghost" disabled={floors[0]===layer} onClick={()=>shift(-1)}>↓ Lower</button>
            <button className="ghost" disabled={floors.at(-1)===layer} onClick={()=>shift(1)}>↑ Raise</button>
          </>}
          <button onClick={()=>add("floor")}>+ Floor</button>
          <button className="ghost" onClick={()=>add("copy")}>Duplicate</button>
          <button className="ghost" disabled={house.floors.some(f=>f.yard)} onClick={()=>add("yard")}>+ Yard</button>
          <button className="ghost" disabled={!layer.yard&&floors.length===1} onClick={()=>remove("floor")}>Remove</button>
        </div>
        <h3>Replace floor shape</h3>
        <div className="row">{["Rectangle","L","U","Garden","Empty"].map(t=>
          <button className="ghost" key={t} onClick={()=>{reset();changeFloor(template(t));}}>{t}</button>)}</div>
      </div>
    </fieldset>
  </main>;
}
