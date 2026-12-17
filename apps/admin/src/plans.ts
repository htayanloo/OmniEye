export type Floor = {id:number; name:string; tiles:string; yard:boolean};
export type Block = {name:string; x:number; y:number; floors:Floor[]};
export type Site = {name:string; buildings:Block[]};
export type Layout = {version:number; maps:Site[]};
export type Plane = Floor & {x:number;y:number;z:number;building:string};
export const cols=24, rows=14;
export const tools = {
  f:"Floor", w:"Wall", v:"Glass", p:"Path", s:"Stairs", d:"Desk", g:"Grass", t:"Tree", ".":"Erase",
};
export type Tile = keyof typeof tools;
export function template(shape:string) {
  return Array.from({length:cols*rows},(_,i)=>{
    const x=i%cols,y=Math.floor(i/cols);
    if(shape==="Empty") return ".";
    if(shape==="Garden") return x%6===2 && y%9===2?"t":x===11||y===7?"p":"g";
    if(shape==="L" && x>=10 && y<8) return ".";
    if(shape==="U" && x>=7 && x<17 && y<9) return ".";
    return "f";
  }).join("");
}
export function block(id:number,index=0,count=1): Block {
  return {name:"Building "+(index+1),x:index%3*15,y:Math.floor(index/3)*17,
    floors:Array.from({length:count},(_,i)=>({id:id+i,name:"Floor "+(i+1),tiles:template("Rectangle"),yard:false}))};
}
export function planes(site:Site): Plane[] {
  return site.buildings.flatMap(b=>{
    let n=0;
    return b.floors.map(f=>({...f,x:b.x-6,y:b.y+(f.yard?3.4:-4),z:f.yard?0:n++*4.8,building:b.name}));
  });
}
export function indexOfPoint(x:number,y:number) {
  return Math.min(rows-1,Math.floor(y*rows))*cols+Math.min(cols-1,Math.floor(x*cols));
}
export function stroke(tiles:string, a:number, b:number, tool:Tile, rectangle:boolean) {
  const result=tiles.split("");
  const x=a%cols,y=Math.floor(a/cols), dx=b%cols-x,dy=Math.floor(b/cols)-y;
  if(rectangle) {
    for(let i=0;i<=Math.abs(dx);i++) for(let j=0;j<=Math.abs(dy);j++)
      result[(y+j*Math.sign(dy))*cols+x+i*Math.sign(dx)]=tool;
  } else {
    const steps=Math.max(1,Math.abs(dx),Math.abs(dy));
    for(let i=0;i<=steps;i++) result[Math.round(y+dy*i/steps)*cols+Math.round(x+dx*i/steps)]=tool;
  }
  return result.join("");
}
export function unsupported(plan:Layout, pins:{name:string;point:{level:number;x:number;y:number}|null}[]) {
  const all=new Map(plan.maps.flatMap(planes).map(f=>[f.id,f.tiles]));
  return pins.filter(({point:p})=>p && (all.get(p.level)?.[indexOfPoint(p.x,p.y)]??".")===".");
}
