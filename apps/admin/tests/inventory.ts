import test from "node:test";
import assert from "node:assert/strict";
import { inventory, defaults, paginate } from "../src/inventory.ts";
import type { Camera } from "../src/model.ts";
const cameras: Camera[] = Array.from({ length: 100 }, (_, i) => ({
  id: 300 - i,
  revision: 1,
  kind: i % 2 ? "rtsp" : "webcam",
  name: "پارکینگ " + (i + 1),
  stream: i % 2 ? "rtsp://192.168.10." + (i + 1) + "/live" : "",
  enabled: i % 4 !== 0,
  role: i % 2 ? "ورود" : "خروج",
  image: "",
  zones: [
    { x: 0, y: 0, width: 1, height: 1, name: i === 99 ? "سالن غربی" : "راهرو" },
  ],
}));
test("100 cameras: filtered counts, Persian normalization and original indices", () => {
  const all = inventory(cameras, defaults);
  assert.deepEqual(all.counts, [100, 75, 25]);
  assert.equal(all.rows[0].i, 99);
  for (const query of ["پاركينگ ۱۰۰", "سالن غربی", "192.168.10.۱۰۰", "#۰۲۰۱"]) {
    const { rows } = inventory(cameras, {
      ...defaults,
      query,
      role: "ورود",
      kind: "rtsp",
    });
    assert.deepEqual(
      rows.map((x) => x.i),
      [99],
    );
  }
  const disabled = inventory(cameras, {
    ...defaults,
    status: "off",
    kind: "webcam",
  });
  assert.deepEqual(disabled.counts, [50, 25, 25]);
  assert.equal(disabled.rows.length, 25);
});
test("stable sorting, page sizes, clamping after deletion and empty search", () => {
  const { rows } = inventory(cameras, {
    ...defaults,
    sort: "name",
    descending: true,
  });
  assert.equal(rows[0].i, 99);
  assert.equal(rows.at(-1)?.i, 0);
  for (const n of [10, 25, 50, 100]) {
    const total = 100 / n;
    const last = paginate(rows, 100, n);
    assert.equal(last.current, total);
    assert.equal(last.items.length, n);
    assert.equal(last.items.at(-1)?.i, 0);
  }
  assert.equal(paginate(rows.slice(0, 75), 4, 25).current, 3);
  assert.deepEqual(paginate([], 1, 25).items, []);
});
