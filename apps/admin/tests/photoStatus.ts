import test from "node:test";
import assert from "node:assert/strict";
import { describePhoto, photoSummary } from "../src/photoStatus.ts";

test("status stays with its original photo after deleting or replacing another", () => {
  const saved = ["a", "b", "c"];
  const states = ["no_face", "ready", "multiple_faces"];
  assert.equal(describePhoto("b", saved, states).state, "ready");
  assert.equal(describePhoto("d", saved, states).state, "unsaved");
  const text = photoSummary(["b", "d"], saved, states);
  assert.match(text, /1 photo/);
  assert.match(text, /Save person/);
  assert.doesNotMatch(text, /rejected/);
});
test("distinguish pending, rejected and ready photos", () => {
  const urls = ["a", "b", "c"];
  assert.equal(describePhoto("a", urls, []).state, "pending");
  assert.equal(describePhoto("a", urls, ["no_face"]).label, "No face");
  assert.equal(describePhoto("a", urls, ["multiple_faces"]).label, "Multiple faces");
  const text = photoSummary(urls, urls, ["pending", "ready", "invalid_size"]);
  assert.match(text, /checked/);
  assert.match(text, /replace/);
  assert.match(text, /ready/);
  assert.doesNotMatch(text, /Save person/);
});
