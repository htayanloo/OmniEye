import test from "node:test";
import assert from "node:assert/strict";
import { initialView, projection, position, levels, who, sightingRows, type CameraPin } from "../src/buildingModel.ts";

test("each floor and courtyard round-trip through orbit, zoom and pan", () => {
  for (const level of levels) for (const yaw of [-3, -.3, 0, .49, 1.57, 2.4]) {
    const {project,pick} = projection(680,510,level,{...initialView,yaw,zoom:1.75,dx:50,dy:-40});
    for (const [x,y] of [[0,0],[.12,.73],[.6,.01],[1,1]]) {
      const result = pick(...project(position({level,x,y})));
      assert.ok(result && result.level === level);
      assert.ok(Math.abs(result.x-x)<1e-8 && Math.abs(result.y-y)<1e-8);
    }
    assert.equal(pick(...project(position({level,x:-.1,y:.3}))),null);
  }
  assert.equal(projection(640,480,-1,initialView).pick(320,240),null);
});

test("overview fits the complete site on narrow screens", () => {
  for (const [w,h] of [[310,410],[700,660],[1280,790]]) {
    const {project} = projection(w,h,-1,initialView);
    for(const level of levels) for(const x of [0,1]) for(const y of [0,1]) {
      const [a,b]=project(position({level,x,y}));
      assert.ok(a>=0 && a<=w && b>=29 && b<=h);
    }
  }
});

test("a person without an identity stays unidentified", () => {
  assert.equal(who({names:["Sam"],tracked:[true],total:1} as CameraPin),"Sam · Tracked");
  assert.equal(who({names:[],total:1} as CameraPin),"Unidentified person");
  assert.equal(who({names:["Sam"],total:2} as CameraPin),"Sam · Unidentified person");
});

test("same names, missing photos and unidentified visitors keep their own rows", () => {
  const camera = {names:["Sam","Lee","Sam"],photoIds:[8,null,21],total:4} as CameraPin;
  assert.deepEqual(sightingRows(camera),[
    {name:"Sam",photo:8},{name:"Lee",photo:null},{name:"Sam",photo:21},
    {name:"Unidentified person",photo:null}
  ]);
});
