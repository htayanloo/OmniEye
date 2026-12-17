import test from "node:test";
import assert from "node:assert/strict";
import { shiftReport, clock, minutes, type ShiftRow } from "../src/shifts.ts";
const minute = 60000;
const start = Date.parse("2026-03-21T22:00:00+03:30");
const end = start + 480 * minute;
function observation(
  offset: number | null,
  role: string | null,
  id = 1,
  now = end + 180 * minute,
): ShiftRow {
  return [
    "2026-03-21",
    id,
    "نمونه",
    null,
    "شب",
    start,
    end,
    10,
    end + 120 * minute,
    now,
    offset === null ? null : start + offset * minute,
    role,
  ];
}
test("overnight work subtracts breaks and entrance grace", () => {
  const r = shiftReport([
    observation(25, "ورود"),
    observation(120, "خروج"),
    observation(180, "ورود"),
    observation(450, "خروج"),
  ]);
  assert.equal(r.late, 15 * minute);
  assert.equal(r.early, 30 * minute);
  assert.equal(r.elapsed, 365 * minute);
  assert.equal(r.extra, 0);
  assert.equal(r.daily.rows[0][6], "06:00:00 Next day");
  assert.deepEqual(r.details.rows[0].slice(4), [365, 15, 30, 0, "Complete"]);
});
test("overtime counts paired presence outside shift, excluding gaps", () => {
  const r = shiftReport([
    observation(-30, "ورود"),
    observation(-10, "خروج"),
    observation(0, "ورود"),
    observation(500, "خروج"),
  ]);
  assert.equal(r.extra, 40 * minute);
  assert.equal(r.elapsed, 520 * minute);
  assert.equal(r.late + r.early, 0);
});
test("no absence before cutoff or for incomplete observations", () => {
  const r = shiftReport([
    observation(null, null),
    observation(null, null, 2, start - 1),
    observation(null, null, 3, end - 1),
    observation(null, null, 4, end + 1),
    observation(0, "ورود", 5),
    observation(5, "حضور", 6),
  ]);
  assert.equal(r.absent, 1);
  assert.equal(r.review, 2);
  assert.equal(r.elapsed, 0);
  assert.deepEqual(
    r.daily.rows.map((row) => row.at(-1)),
    [
      "Possible absence",
      "Not started",
      "In progress",
      "Awaiting completion",
      "Needs review",
      "Needs review",
    ],
  );
});
test("ambiguous, duplicate or entirely outside pairs do not inflate totals", () => {
  const r = shiftReport([
    observation(0, "ورود"),
    observation(10, "ورود"),
    observation(500, "خروج"),
    observation(-60, "ورود", 2),
    observation(-10, "خروج", 2),
  ]);
  assert.equal(r.review, 2);
  assert.equal(r.elapsed + r.late + r.early + r.extra, 0);
  assert.equal(clock(minutes("00:05")), "00:05");
});
