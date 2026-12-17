import test from "node:test";
import assert from "node:assert/strict";
import {
  summarize,
  duration,
  formatDate,
  type ReportEvent,
} from "../src/report.ts";
import { workbook } from "../src/workbook.ts";

function event(
  hour: number,
  role: string,
  id = 1,
  day = "2026-03-21",
): ReportEvent {
  const local = day + " " + String(hour).padStart(2, "0") + ":00:00";
  return [
    Date.parse(local.replace(" ", "T") + "+03:30"),
    local,
    id,
    "=نمونه & <عکس>",
    null,
    "دوربین",
    role,
    "",
    0.9,
  ];
}
test("multiple visits exclude breaks and presence-only events", () => {
  const r = summarize([
    event(8, "ورود"),
    event(9, "حضور"),
    event(10, "خروج"),
    event(12, "ورود"),
    event(16, "خروج"),
  ]);
  assert.equal(r.elapsed, 6 * 3600000);
  assert.equal(r.review, 0);
  assert.deepEqual(r.daily.rows[0].slice(4), [
    "08:00:00",
    "16:00:00",
    2,
    "06:00:00",
    360,
    "Complete",
  ]);
  assert.equal(r.details.rows.length, 5);
  assert.equal(formatDate("2026-03-21"), "21/03/2026");
  assert.equal(duration(27 * 3600000), "27:00:00");
});
test("duplicate entries keep the first start and unmatched exits add no time", () => {
  const r = summarize([
    event(1, "خروج"),
    event(8, "ورود"),
    event(9, "ورود"),
    event(10, "خروج"),
    event(11, "خروج"),
  ]);
  assert.equal(r.elapsed, 7200000);
  assert.equal(r.review, 1);
  assert.match(String(r.daily.rows[0][9]), /Duplicate entry/);
});
test("different people and Tehran days cannot complete each other's visits", () => {
  const r = summarize([
    event(8, "حضور", 3),
    event(20, "ورود"),
    event(22, "خروج", 2),
    event(1, "خروج", 1, "2026-03-22"),
  ]);
  assert.equal(r.elapsed, 0);
  assert.equal(r.people, 3);
  assert.equal(r.review, 3);
  assert.equal(r.daily.rows.length, 4);
  assert.equal(r.daily.rows[0][9], "Presence only");
});
test("xlsx includes both sheets and names as escaped text", async () => {
  const r = summarize([event(10, "ورود")]);
  const blob = workbook([r.daily, r.details]);
  const text = await blob.text();
  assert.ok(text.startsWith("PK"));
  assert.match(text, /rightToLeft="0"/);
  assert.match(text, /<t xml:space="preserve">Entry<\/t>/);
  assert.doesNotMatch(text, /ورود/);
  assert.match(text, /Daily summary/);
  assert.match(text, /Event details/);
  assert.match(text, /=نمونه &amp; &lt;عکس&gt;/);
  assert.doesNotMatch(text, /<f>/);
});
