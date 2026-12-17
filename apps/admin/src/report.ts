import { roleLabel } from "./roleLabel.ts";
export type ReportEvent = [
  ms: number,
  local: string,
  id: number,
  name: string,
  group: string | null,
  camera: string,
  role: string,
  zone: string,
  score: number | null,
];
export type Cell = string | number;
export type Sheet = { title: string; headers: string[]; rows: Cell[][] };
const calendar = new Intl.DateTimeFormat("en-GB", {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  timeZone: "UTC",
});
const dates = new Map<string, string>();
export function formatDate(iso: string) {
  if (!iso) return "";
  if (!dates.has(iso))
    dates.set(iso, calendar.format(new Date(iso + "T12:00:00Z")));
  return dates.get(iso)!;
}
export function today() {
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Tehran",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}
export function duration(ms: number) {
  const s = Math.floor(ms / 1000);
  return [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60]
    .map((n) => String(n).padStart(2, "0"))
    .join(":");
}
type Day = {
  date: string;
  id: number;
  name: string;
  group: string;
  first: string;
  last: string;
  start: number | null;
  elapsed: number;
  pairs: number;
  issues: Set<string>;
};

// Only manual events have a null recognition score.
export function eventSource(camera: string, score: number | null) {
  if (score === null) {
    if (camera === "ثبت دستی") return "Manual entry";
    if (camera === "اصلاح دستی") return "Manual correction";
  }
  return camera;
}

export function summarize(events: ReportEvent[]) {
  const days = new Map<string, Day>();
  const people = new Set<number>();
  const details: Sheet = {
    title: "Event details",
    headers: [
      "Date",
      "Tehran time",
      "ID",
      "Person",
      "Group",
      "Camera",
      "Type",
      "Zone",
      "Similarity",
    ],
    rows: [],
  };
  const daily: Sheet = {
    title: "Daily summary",
    headers: [
      "Date",
      "ID",
      "Person",
      "Group",
      "First entry",
      "Last exit",
      "Complete pairs",
      "Time present",
      "Minutes present",
      "Status",
    ],
    rows: [],
  };
  // Events are ordered by the server, including a stable tie break for equal timestamps.
  for (const [
    ms,
    local,
    id,
    name,
    group,
    camera,
    role,
    zone,
    score,
  ] of events) {
    const [iso, time] = local.split(" ");
    const key = iso + "/" + id;
    const date = formatDate(iso);
    people.add(id);
    details.rows.push([
      date,
      time,
      id,
      name,
      group ?? "No group",
      eventSource(camera, score),
      roleLabel(role),
      zone || "Full image",
      score === null ? "—" : Number(score.toFixed(3)),
    ]);
    let day = days.get(key);
    if (!day) {
      day = {
        date,
        id,
        name,
        group: group ?? "No group",
        first: "",
        last: "",
        start: null,
        elapsed: 0,
        pairs: 0,
        issues: new Set(),
      };
      days.set(key, day);
    }
    if (role === "ورود") {
      day.first ||= time;
      if (day.start !== null) day.issues.add("Duplicate entry");
      else day.start = ms;
    } else if (role === "خروج") {
      day.last = time;
      if (day.start === null) day.issues.add("Exit without entry");
      else {
        day.elapsed += ms - day.start;
        day.pairs++;
        day.start = null;
      }
    }
  }
  let elapsed = 0,
    review = 0;
  for (const d of days.values()) {
    if (d.start !== null) d.issues.add("Entry without exit");
    if (d.issues.size) review++;
    elapsed += d.elapsed;
    const status = d.issues.size
      ? "Needs review · " + Array.from(d.issues).join(", ")
      : d.pairs
        ? "Complete"
        : "Presence only";
    daily.rows.push([
      d.date,
      d.id,
      d.name,
      d.group,
      d.first || "—",
      d.last || "—",
      d.pairs,
      d.pairs ? duration(d.elapsed) : "—",
      d.pairs ? Number((d.elapsed / 60000).toFixed(2)) : "—",
      status,
    ]);
  }
  return { daily, details, elapsed, review, people: people.size };
}
