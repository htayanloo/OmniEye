import { planes as flatten, type Plane, block, indexOfPoint } from "./plans.ts";
import type { Engines } from "./engines.ts";

export type Pin = { level: number; x: number; y: number };
export type CameraPin = {
  layoutVersion:number; id: number; name: string; stream: string; enabled: boolean; revision: number;
  engines: Engines | null; version: number; point: Pin | null;
  health: "Online" | "Inactive" | "Offline" | "Unverified";
  expires?: number; seen: number | null; names: string[]; tracked?: boolean[]; photoIds?: (number | null)[]; total: number;
};
export const levels = [4, 3, 2, 1, 0];
export const levelName = (n: number) => n === 0 ? "Courtyard" : n === -1 ? "All levels" : "Floor " + n;
export const initialView = { yaw: .49, pitch: .42, zoom: 1, dx: 0, dy: 0 };
export type View = typeof initialView;
export type XYZ = [number, number, number];
export type XY = [number, number];

const legacyBlock=block(1,0,4);
legacyBlock.floors.push({id:0,name:"Courtyard",yard:true,tiles:"g".repeat(336)});
export const legacy=flatten({name:"Main site",buildings:[legacyBlock]});

export function position({ level, x, y }: Pin, site=legacy): XYZ {
  const plane=site.find(f=>f.id===level) ?? site[0];
  return [12*x+plane.x,7*y+plane.y,plane.z];
}

export function projection(width: number, height: number, level: number, view: View, site:Plane[]=legacy) {
  const c = Math.cos(view.yaw), s = Math.sin(view.yaw);
  const tilt = level < 0 ? view.pitch : Math.min(1.48, view.pitch + .54);
  const t = Math.sin(tilt), v = Math.cos(tilt);
  const planes = level < 0 ? site.map(f=>f.id) : [level];
  function raw([x, y, z]: XYZ): XY {
    return [x * c - y * s, (x * s + y * c) * t - z * v];
  }
  const corners = planes.flatMap(l => [0,1].flatMap(x => [0,1].flatMap(y => {
    const [a,b,z] = position({level:l, x,y},site);
    return [raw([a,b,z-.35]), raw([a,b,z+1.35])];
  })));
  const xs = corners.map(p => p[0]), ys = corners.map(p => p[1]);
  const left = Math.min(...xs), right = Math.max(...xs);
  const top = Math.min(...ys), bottom = Math.max(...ys);
  const scale = view.zoom * Math.max(.01, Math.min((width-78)/(right-left), (height-64)/(bottom-top)));
  const ox = width/2 - (left+right)*scale/2 + view.dx;
  const oy = height/2 - (top+bottom)*scale/2 + view.dy;
  function project(p: XYZ): XY {
    const [x,y] = raw(p);
    return [ox+x*scale, oy+y*scale];
  }
  function pick(px: number, py: number, allowEmpty=false): Pin | null {
    if (level < 0) return null;
    const [left,base,z] = position({level,x:0,y:0},site);
    const a = (px-ox)/scale, b = ((py-oy)/scale + z*v)/t;
    const x = (a*c + b*s - left)/12, y = (-a*s+b*c-base)/7;
    if (x < -1e-8 || y < -1e-8 || x > 1+1e-8 || y > 1+1e-8) return null;
    if (!allowEmpty && site.find(f=>f.id===level)?.tiles[indexOfPoint(Math.max(0,x),Math.max(0,y))]===".") return null;
    return {level, x:Math.max(0,Math.min(1,x)), y:Math.max(0,Math.min(1,y))};
  }
  return {project, pick, c, s, scale};
}

export function who(row: CameraPin) {
  return sightingRows(row).map(person=>person.name).join(" · ");
}

export function sightingRows(camera: CameraPin) {
  const people = camera.names.map((name,i)=>({name:camera.tracked?.[i] ? name+" · Tracked" : name, photo:camera.photoIds?.[i] ?? null}));
  const extra = camera.total - people.length;
  if (extra > 0) people.push({name:extra===1?"Unidentified person":extra+" unidentified people",photo:null});
  return people;
}
