import test from "node:test";
import assert from "node:assert/strict";
import { activity, equipment } from "../src/overview.ts";
import type { ReportEvent } from "../src/report.ts";
test("overview groups network roles separately from local webcams", () => {
  const rows = equipment(
    Array.from({ length: 100 }, (_, i) => ({
      name: "cam",
      kind: i % 4 === 3 ? "webcam" : "rtsp",
      enabled: i % 4 !== 1,
      role: ["ورود", "خروج", "حضور", "حضور"][i % 4],
      zones: [],
      stream: "",
      image: "",
    })),
  );
  assert.deepEqual(
    rows.map((x) => [x.count, x.enabled]),
    [
      [25, 25],
      [25, 0],
      [25, 25],
      [25, 25],
    ],
  );
});
test("overview uses Tehran hour, unique people and latest four events", () => {
  const event = (hour: string, id: number, role: string): ReportEvent => [
    0,
    "2026-01-02 " + hour + ":20:00",
    id,
    "name",
    null,
    "test",
    role,
    "",
    null,
  ];
  const data = activity([
    event("00", 1, "ورود"),
    event("10", 2, "حضور"),
    event("11", 2, "خروج"),
    event("11", 1, "خروج"),
    event("23", 1, "ورود"),
  ]);
  assert.equal(data.people, 2);
  assert.equal(data.total, 5);
  assert.deepEqual(
    data.byRole["ورود"].map((row) => row[2]),
    [1, 1],
  );
  assert.equal(data.recent.length, 4);
  assert.equal(data.recent[0][1], "2026-01-02 23:20:00");
  assert.deepEqual(data.hours[0], [1, 0, 0]);
  assert.deepEqual(data.hours[11], [0, 2, 0]);
  assert.deepEqual(data.hours[10], [0, 0, 1]);
  assert.equal(activity([]).total, 0);
});
