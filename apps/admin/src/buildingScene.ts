import { cols, rows, type Plane } from "./plans.ts";
import { legacy, projection, type View, type XYZ } from "./buildingModel.ts";

export function renderSite(ctx: CanvasRenderingContext2D, width: number, height: number,
                           level: number, view: View, editing: boolean, site:Plane[]=legacy, design=false) {
  const { project, s, c, scale } = projection(width, height, level, view,site);
  ctx.clearRect(0,0,width,height);
  ctx.lineJoin = "round";
  function path(points: XYZ[], fill: string, stroke = "", weight = 1) {
    ctx.beginPath();
    points.forEach((p,i) => {
      const [x,y] = project(p);
      if (i) ctx.lineTo(x,y); else ctx.moveTo(x,y);
    });
    if (fill) { ctx.closePath(); ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.lineWidth = weight; ctx.strokeStyle = stroke; ctx.stroke(); }
  }
  function rect(x:number,y:number,z:number,w:number,d:number,fill:string,stroke="") {
    path([[x,y,z],[x+w,y,z],[x+w,y+d,z],[x,y+d,z]],fill,stroke);
  }
  function box(x:number,y:number,z:number,w:number,d:number,h:number,
               top:string, side:string, end:string, edge="") {
    const a = x+(s>0?w:0), b = y+(c>0?d:0);
    path([[x,b,z],[x+w,b,z],[x+w,b,z+h],[x,b,z+h]],side,edge);
    path([[a,y,z],[a,y+d,z],[a,y+d,z+h],[a,y,z+h]],end,edge);
    rect(x,y,z+h,w,d,top,edge);
  }
  const center=site.find(f=>f.id===level)??site[0];
  const base=level<0?0:center.z;
  const cx=Math.round(center.x+6),cy=Math.round(center.y+4);
  for(let i=-35; i<=35; i++) {
    const color=i%5===0?"#28435b75":"#27435842";
    path([[i+cx,cy-36,base-.5],[i+cx,cy+36,base-.5]],"",color);
    path([[cx-36,i+cy,base-.5],[cx+36,i+cy,base-.5]],"",color);
  }
  const visible=site.filter(f=>level<0 || f.id===level);
  const depth=(f:Plane)=>f.x*s+f.y*c+f.z;
  visible.sort((a,b)=>a.building===b.building && a.yard!==b.yard ? (a.yard?-1:1) : depth(a)-depth(b));
  const order=Array.from({length:cols*rows},(_,i)=>i);
  order.sort((a,b)=>(a%cols-b%cols)*s+(Math.floor(a/cols)-Math.floor(b/cols))*c);
  for(const f of visible) {
    const {z,tiles}=f;
    if(design) rect(f.x,f.y,z-.01,12,7,"#15293b","#55bca9");
    for(const i of order) {
      const col=i%cols,row=Math.floor(i/cols),x=f.x+col/2,y=f.y+row/2;
      const tile=tiles[i];
      if(tile===".") {
        if(design) rect(x,y,z,.5,.5,"","#54739070");
        continue;
      }
      const green=tile==="g"||tile==="t";
      const top=green?"#377a62":tile==="p"?"#7995a6":"#405f79";
      const edge=editing?"#84efde77":design?"#a8c8d468":"#8caecd36";
      const a=x+(s>0?.5:0),b=y+(c>0?.5:0);
      if((s>0?col===cols-1:col===0)||tiles[i+(s>0?1:-1)]===".")
        path([[a,y,z],[a,y+.5,z],[a,y+.5,z-.32],[a,y,z-.32]],green?"#163931":"#152a43","#739bae66");
      if((c>0?row===rows-1:row===0)||tiles[i+(c>0?cols:-cols)]===".")
        path([[x,b,z],[x+.5,b,z],[x+.5,b,z-.32],[x,b,z-.32]],green?"#285747":"#294664","#739bae66");
      rect(x,y,z,.5,.5,top,edge);
      if(tile==="w" || tile==="v") {
        const glass=tile==="v";
        const along=(col>0 && tiles[i-1]===tile)||(col<cols-1 && tiles[i+1]===tile);
        const across=(row>0 && tiles[i-cols]===tile)||(row<rows-1 && tiles[i+cols]===tile);
        const h=design?.64:1;
        box(x+(along?.0:.17),y+(across?.0:.17),z,along?.5:.16,across?.5:.16,h,
          glass?"#96e7f2":"#bdd4dd",glass?"#61bfde58":"#7598ae",glass?"#87d8f341":"#506d85","#bce9f285");
      } else if(tile==="t") {
        box(x+.21,y+.21,z,.08,.08,.47,"#806f57","#695740","#514431");
        for(let n=0;n<3;n++) {
          const r=.42-n*.08;
          const ring:XYZ[]=Array.from({length:8},(_,k)=>[x+.25+r*Math.cos(k*Math.PI/4),y+.25+r*Math.sin(k*Math.PI/4),z+.34+n*.27]);
          path(ring,"#479967");
          for(let k=0;k<8;k++) if(Math.sin(k*Math.PI/4+.4+view.yaw)>0)
            path([ring[k],ring[(k+1)%8],[x+.25,y+.25,z+.97+n*.26]],k%2?"#61bb84":"#35926f");
        }
      } else if(tile==="s") {
        for(let j=0;j<5;j++) box(x+.1*j,y,z,.1,.5,.12*(j+1),"#dfedf1","#7497af","#506e82","#b4cde090");
      } else if(tile==="d") {
        box(x+.07,y+.1,z,.36,.25,.23,"#ca9052","#8b6241","#734b2a");
        box(x+.012,y+.05,z+.23,.476,.34,.06,"#f0c283","#c79759","#a27242");
      }
    }
    if(level<0) {
      const [tx,ty]=project([f.x+(c>0?0:12),f.y+(s>0?7:0),z]);
      ctx.font="600 11px system-ui"; ctx.textAlign="left";
      ctx.fillStyle="#d4e8f4";
      ctx.fillText((f.z===0 && !f.yard?f.building+" · ":"")+f.name,Math.max(5,tx-24),ty-8);
    }
  }
  return scale;
}
