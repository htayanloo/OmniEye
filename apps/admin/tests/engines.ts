import test from "node:test";
import assert from "node:assert/strict";
import { defaults, changeEngine, liveEngines } from "../src/engines.ts";

test("turning off face matching keeps desks anonymous and disables face outputs", () => {
  const anonymous = changeEngine(defaults, "faces", false);
  assert.equal(anonymous.attendance || anonymous.archive || anonymous.faces, false);
  assert.equal(liveEngines(anonymous, true).desks, true);
  assert.equal(liveEngines(anonymous, true).archive, false);
  assert.equal(defaults.faces, true);
  const rec = changeEngine(anonymous, "attendance", true);
  assert.equal(rec.faces && rec.attendance, true);
  assert.equal(rec.archive, false);
});

test("desk-only cameras require configured areas and respect the view switch", () => {
  const settings = { ...defaults, people: false, objects: false };
  assert.equal(liveEngines(settings, false).analyzeScene, false);
  assert.equal(liveEngines(settings, true).analyzeScene, true);
  assert.equal(liveEngines(settings, true, true, false).analyzeScene, false);
  assert.equal(liveEngines(settings, true, false).archive, false);
  assert.equal(liveEngines().people, true);
});
