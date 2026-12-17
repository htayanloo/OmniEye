import test from "node:test";
import assert from "node:assert/strict";
import { describePhoto, photoSummary } from "../src/photoStatus.ts";

test("status stays with its original photo after deleting or replacing another", () => {
  const saved = ["a", "b", "c"];
  const states = ["no_face", "ready", "multiple_faces"];
  assert.equal(describePhoto("b", saved, states).state, "ready");
  assert.equal(describePhoto("d", saved, states).state, "unsaved");
  const text = photoSummary(["b", "d"], saved, states);
  assert.match(text, /۱ عکس/);
  assert.match(text, /ذخیره فرد/);
  assert.doesNotMatch(text, /ردشده/);
});
test("distinguish pending, rejected and ready photos", () => {
  const urls = ["a", "b", "c"];
  assert.equal(describePhoto("a", urls, []).state, "pending");
  assert.equal(describePhoto("a", urls, ["no_face"]).label, "بدون چهره");
  assert.equal(describePhoto("a", urls, ["multiple_faces"]).label, "چند چهره");
  const text = photoSummary(urls, urls, ["pending", "ready", "invalid_size"]);
  assert.match(text, /بررسی/);
  assert.match(text, /جایگزین/);
  assert.match(text, /آماده/);
  assert.doesNotMatch(text, /ذخیره فرد/);
});
