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
const calendar = new Intl.DateTimeFormat("fa-IR-u-ca-persian-nu-latn", {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  timeZone: "UTC",
});
const dates = new Map<string, string>();
export function persianDate(iso: string) {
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

export function summarize(events: ReportEvent[]) {
  const days = new Map<string, Day>();
  const people = new Set<number>();
  const details: Sheet = {
    title: "ریز رویدادها",
    headers: [
      "تاریخ شمسی",
      "ساعت تهران",
      "شناسه",
      "فرد",
      "گروه",
      "دوربین",
      "نوع",
      "زون",
      "شباهت",
    ],
    rows: [],
  };
  const daily: Sheet = {
    title: "خلاصه روزانه",
    headers: [
      "تاریخ شمسی",
      "شناسه",
      "فرد",
      "گروه",
      "اولین ورود",
      "آخرین خروج",
      "تردد کامل",
      "مدت حضور",
      "دقیقه حضور",
      "وضعیت",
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
    const date = persianDate(iso);
    people.add(id);
    details.rows.push([
      date,
      time,
      id,
      name,
      group ?? "بدون گروه",
      camera,
      role,
      zone || "کل تصویر",
      score === null ? "—" : Number(score.toFixed(3)),
    ]);
    let day = days.get(key);
    if (!day) {
      day = {
        date,
        id,
        name,
        group: group ?? "بدون گروه",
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
      if (day.start !== null) day.issues.add("ورود تکراری");
      else day.start = ms;
    } else if (role === "خروج") {
      day.last = time;
      if (day.start === null) day.issues.add("خروج بدون ورود");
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
    if (d.start !== null) d.issues.add("ورود بدون خروج");
    if (d.issues.size) review++;
    elapsed += d.elapsed;
    const status = d.issues.size
      ? "نیاز به بررسی · " + Array.from(d.issues).join("، ")
      : d.pairs
        ? "کامل"
        : "فقط حضور";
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
