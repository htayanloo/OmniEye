import test from "node:test";
import assert from "node:assert/strict";
import { createDesk, deskPeople, deskStatus, deskTotals, type DeskRow } from "../src/deskModel.ts";

const area = { x: .12, y: .45, width: .3, height: .4 };
const desk = createDesk(area, " Desk 1 ", []);
const row: DeskRow = {
  camera: 4, name: "Office", revision: 1, desk, status: null, seen: null,
  since: null, occupied: 1800, empty: 900, elapsed: 3600,
};

test("desks have stable IDs and unique generated labels within one camera", () => {
  const other = createDesk(area, "", [desk]);
  assert.match(desk.id, /^[0-9a-f]{32}$/);
  assert.notEqual(desk.id, other.id);
  assert.equal(desk.name, "Desk 1");
  assert.equal(other.name, "Desk 2");
  assert.equal(createDesk(area, "", []).name, "Desk 1");
});

test("unknown time is excluded from occupancy, including completely offline desks", () => {
  assert.deepEqual(deskTotals(row), { unknown: 900, percent: 67 });
  assert.equal(deskTotals({ ...row, occupied: 0, empty: 0 }).percent, null);
  assert.equal(deskStatus(row), "Unknown");
  assert.equal(deskStatus({ ...row, status: false }), "Empty");
  assert.equal(deskStatus({ ...row, status: true }), "Occupied");
});

test("visits group by person and desk, excluding gaps and vacancies before arrival", () => {
  const who = { id: 8, name: "Sam" };
  const visit = { ...who, start: 10000, end: 20000 };
  const [first, other, second] = deskPeople([
    { ...row, visits: [visit, { ...who, id: 9, start: 30000, end: 37000 },
      { ...who, start: 60000, end: 80000 }],
      vacancies: [[0, 9000], [20000, 25000], [40000, 45000], [85000, 90000]] },
    { ...row, desk: { ...desk, id: "another" }, visits: [visit] },
  ]);
  assert.equal(first.present, 30000);
  assert.equal(first.away, 15000);
  assert.deepEqual(first.sessions.map(v => v.away), [10000, 5000]);
  assert.equal(other.id, 9);
  assert.equal(second.away, 0);
  assert.deepEqual(deskPeople([row]), []);
});
