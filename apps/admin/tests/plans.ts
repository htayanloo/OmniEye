import test from "node:test";
import assert from "node:assert/strict";
import { block, planes, template, stroke, unsupported, indexOfPoint } from "../src/plans.ts";
import {projection,position,initialView} from "../src/buildingModel.ts";

test("camera placement follows a custom floor and cannot target erased cells",()=>{
  const house=block(12,1,7);
  house.floors[6].tiles=template("L");
  const map={name:"East",buildings:[block(1),house]};
  const site=planes(map);
  const plan={version:1,maps:[map]};
  const pin={level:18,x:.8,y:.2};
  const {project,pick}=projection(860,600,18,initialView,site);
  const pt=project(position(pin,site));
  assert.equal(pick(...pt),null);
  assert.ok(pick(...pt,true));
  const cameras=[{name:"A",point:pin}];
  assert.deepEqual(unsupported(plan,cameras),cameras);
  house.floors[6].tiles=template("Rectangle");
  house.floors.reverse();
  assert.equal(planes(map).find(f=>f.id===18)?.z,0);
  assert.deepEqual(unsupported(plan,cameras),[]);
  assert.equal(indexOfPoint(1,1),335);
});
test("rectangle and brush fill gaps during fast reversed drags",()=>{
  const empty=template("Empty");
  assert.equal(stroke(empty,50,0,"w",true).split("w").length-1,9);
  assert.equal(stroke(empty,23,0,"v",false).slice(0,24),"v".repeat(24));
});
