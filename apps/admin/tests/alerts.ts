import test from "node:test";
import assert from "node:assert/strict";
import { notices } from "../src/alertModel.ts";
test("alerts separate stale monitoring from failure and sort by newest", () => {
  const { items, stale } = notices({
    cameras: [
      [1, "front", 100, 500, false],
      [2, "side", null, null, true],
    ],
    shifts: [
      ["2026-01-01", 2, "A", "Day", 200, 61000],
      ["2026-01-01", 3, "B", "Night", 300, null],
    ],
  });
  assert.deepEqual(
    items.map((x) => x.kind),
    ["unknown", "absent", "late", "offline"],
  );
  assert.deepEqual(stale, ["side"]);
  assert.equal(new Set(items.map((x) => x.key)).size, 4);
});
test("limited shift list and no camera access", () => {
  const result = notices({
    cameras: [],
    shifts: Array(501).fill(["2026-01-01", 2, "A", "Day", 200, null]),
  });
  assert.equal(result.items.length, 500);
  assert.ok(result.limited);
  assert.ok(!result.hasCameras);
});

test("scene alerts name the object, camera and both locations", () => {
  const result = notices({ shifts: [], cameras: [], scenes: [
    [10, "Lobby", 200, ["moved", "chair", [.1,.4], [.8,.5]]],
    [11, "Door", 100, ["person", "person", null, [.4,.3]]],
    [12, "Lobby", 400, ["removed", "laptop", [.55,.5], null]],
    [13, "Office", 300, ["added", "backpack", null, [.4,.7]]],
  ]});
  assert.deepEqual(result.items.map(x => x.title), [
    "Laptop removed", "Backpack added", "Chair moved", "Person detected",
  ]);
  assert.equal(result.items[2].detail, "Lobby · middle left (10%, 40%) → middle right (80%, 50%)");
  assert.equal(result.items[3].kind, "person");
  assert.ok(result.hasCameras);
});
