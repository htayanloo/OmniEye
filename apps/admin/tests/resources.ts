import test from "node:test";
import assert from "node:assert/strict";
import {configured,cameraState,endpoint,usage,type ResourceCamera} from "../src/resourceModel.ts";
import {defaults} from "../src/engines.ts";
test("separate configuration, connection freshness and inactive cameras",()=>{
  const c={enabled:true,status:"Online",engines:{...defaults,faces:false}} as ResourceCamera;
  assert.equal(cameraState(c,false),"Online");
  assert.equal(cameraState(c,true),"Unverified");
  assert.equal(cameraState({...c,enabled:false},false),"Inactive");
  assert.deepEqual(configured(c),["people","objects","desks"]);
  assert.equal(endpoint("rtsp://user:secret@10.0.0.5/live"),"10.0.0.5:554");
  assert.equal(usage({total:100,used:25}),25);
  assert.equal(usage(null),null);
});
