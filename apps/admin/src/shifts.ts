import { kinds } from "./adjustmentModel.ts";
import { duration, formatDate, type Sheet } from "./report.ts";
export type ShiftRow = [
  day: string,
  id: number,
  name: string,
  group: string | null,
  plan: string,
  start: number,
  end: number,
  grace: number,
  cutoff: number,
  now: number,
  at: number | null,
  role: string | null,
  exception?: "leave" | "mission" | "holiday" | null,
];
export const weekdays = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];
export const clock = (minutes: number) =>
  String(Math.floor(minutes / 60)).padStart(2, "0") +
  ":" +
  String(minutes % 60).padStart(2, "0");
export function minutes(time: string) {
  const [h, m] = time.split(":").map(Number);
  return 60 * h + m;
}
const fmt = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Tehran",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});
const stamp = (ms: number) => fmt.format(new Date(ms));
export function shiftReport(rows: ShiftRow[]) {
  const daily: Sheet = {
    title: "Shift attendance",
    headers: [
      "Start date",
      "ID",
      "Person",
      "Group",
      "Shift",
      "Start",
      "End",
      "First entry",
      "Last exit",
      "Time present",
      "Late arrival",
      "Early departure",
      "Overtime",
      "Status",
    ],
    rows: [],
  };
  const details: Sheet = {
    title: "Times in minutes",
    headers: [
      "Start date",
      "ID",
      "Person",
      "Shift",
      "Presence",
      "Late arrival",
      "Early departure",
      "Overtime",
      "Status",
    ],
    rows: [],
  };
  const groups = new Map<string, ShiftRow[]>();
  const ids = new Set<number>();
  for (const row of rows) {
    const key = row[0] + "/" + row[1];
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(row);
    ids.add(row[1]);
  }
  const exceptions = { leave: 0, mission: 0, holiday: 0 };
  let elapsed = 0,
    review = 0,
    absent = 0,
    late = 0,
    early = 0,
    extra = 0;
  for (const events of groups.values()) {
    const [day, id, name, group, plan, start, end, grace, cutoff, now] =
      events[0];
    let first: number | null = null,
      last: number | null = null,
      open: number | null = null;
    let worked = 0,
      outside = 0,
      broken = false;
    for (const event of events) {
      const at = event[10],
        role = event[11];
      if (at === null) continue;
      if (role === "ورود") {
        first ??= at;
        if (open !== null) broken = true;
        else open = at;
      } else if (role === "خروج") {
        last = at;
        if (open === null) {
          broken = true;
          continue;
        }
        worked += at - open;
        outside +=
          at - open - Math.max(0, Math.min(end, at) - Math.max(start, open));
        open = null;
      }
    }
    let status: string;
    let values: number[] = [];
    const exception = events[0][12];
    if (exception) {
      exceptions[exception]++;
      status = kinds[exception];
      if (events[0][10] !== null) {
        status += " · Needs review (events recorded)";
        review++;
      }
    } else if (now < cutoff) {
      status =
        now < start
          ? "Not started"
          : now < end
            ? "In progress"
            : "Awaiting completion";
    } else if (events[0][10] === null) {
      status = "Possible absence";
      absent++;
    } else if (
      broken ||
      open !== null ||
      first === null ||
      last === null ||
      worked <= outside
    ) {
      status = "Needs review";
      review++;
    } else {
      status = "Complete";
      const delay = Math.max(0, first - start - grace * 60000);
      const departure = Math.max(0, end - last);
      elapsed += worked;
      late += delay;
      early += departure;
      extra += outside;
      values = [worked, delay, departure, outside];
    }
    const date = formatDate(day);
    const empty = ["—", "—", "—", "—"];
    daily.rows.push([
      date,
      id,
      name,
      group ?? "No group",
      plan,
      stamp(start),
      stamp(end) + (stamp(end) <= stamp(start) ? " Next day" : ""),
      first === null ? "—" : stamp(first),
      last === null ? "—" : stamp(last),
      ...(values.length ? values.map(duration) : empty),
      status,
    ]);
    details.rows.push([
      date,
      id,
      name,
      plan,
      ...(values.length
        ? values.map((ms) => Number((ms / 60000).toFixed(2)))
        : empty),
      status,
    ]);
  }
  return {
    daily,
    details,
    people: ids.size,
    elapsed,
    review,
    absent,
    exceptions,
    late,
    early,
    extra,
  };
}
