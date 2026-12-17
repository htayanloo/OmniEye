import test from "node:test";
import assert from "node:assert/strict";
import { changePayload } from "../src/adjustmentModel.ts";
import { summarize } from "../src/report.ts";
import { shiftReport, type ShiftRow } from "../src/shifts.ts";

test("calendar dates ignore stale event fields and holidays apply to everyone", () => {
  const payload = changePayload(
    "holiday",
    "2026-03-21",
    "2026-03-25",
    "7",
    "99",
    "12:00",
    "ورود",
    " نوروز ",
  );
  assert.deepEqual(payload, {
    kind: "holiday",
    start: "2026-03-21",
    end: "2026-03-25",
    person: null,
    event: null,
    seconds: null,
    role: null,
    reason: "نوروز",
  });
  assert.throws(() =>
    changePayload("leave", "2026-03-21", "2026-03-20", "1", "", "", "", "x"),
  );
  assert.throws(() =>
    changePayload("mission", "2026-03-21", "2026-03-21", "", "", "", "", "x"),
  );
});
test("manual corrections require a reason and reference an original only when needed", () => {
  const payload = changePayload(
    "replace",
    "2026-03-21",
    "",
    "4",
    "9",
    "09:03:05",
    "ورود",
    "اصلاح ساعت",
  );
  assert.equal(payload.event, 9);
  assert.equal(payload.seconds, 32585);
  assert.equal(payload.end, payload.start);
  assert.throws(() =>
    changePayload("exclude", "2026-03-21", "", "4", "", "", "", "x"),
  );
  assert.throws(() =>
    changePayload("add", "2026-03-21", "", "4", "", "01:00", "خروج", "  "),
  );
  assert.equal(
    changePayload("add", "2026-03-21", "", "4", "7", "00:00", "خروج", "x")
      .event,
    null,
  );
});
test("exceptions replace absence and flag conflicting activity once per shift", () => {
  function row(
    id: number,
    kind: ShiftRow[12],
    at: number | null,
    role: string | null,
  ): ShiftRow {
    return [
      "2026-03-21",
      id,
      "نمونه",
      null,
      "روز",
      100,
      200,
      0,
      300,
      400,
      at,
      role,
      kind,
    ];
  }
  const result = shiftReport([
    row(1, "leave", null, null),
    row(2, "mission", null, null),
    row(3, "holiday", 110, "ورود"),
    row(3, "holiday", 190, "خروج"),
    row(4, null, null, null),
  ]);
  assert.equal(result.absent, 1);
  assert.equal(result.review, 1);
  assert.equal(result.elapsed, 0);
  assert.deepEqual(result.exceptions, { leave: 1, mission: 1, holiday: 1 });
  assert.match(String(result.daily.rows[2].at(-1)), /Needs review/);
  assert.equal(result.details.rows[0].at(-1), "Leave");
});
test("manual events have no fabricated recognition score", () => {
  const result = summarize([
    [0, "2026-03-21 08:00:00", 1, "نمونه", null, "ثبت دستی", "ورود", "—", null],
    [
      3600000,
      "2026-03-21 09:00:00",
      1,
      "نمونه",
      null,
      "اصلاح دستی",
      "خروج",
      "—",
      null,
    ],
  ]);
  assert.equal(result.elapsed, 3600000);
  assert.equal(result.details.rows[0].at(-1), "—");
  assert.deepEqual(result.details.rows.map(row => row.slice(5, 7)), [
    ["Manual entry", "Entry"],
    ["Manual correction", "Exit"],
  ]);
});
