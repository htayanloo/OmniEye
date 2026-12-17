import type { Camera } from "./model.ts";
import type { ReportEvent } from "./report.ts";
export const groups = [
  { label: "Entry cameras", kind: "rtsp", role: "ورود" },
  { label: "Exit cameras", kind: "rtsp", role: "خروج" },
  { label: "Presence monitoring", kind: "rtsp", role: "حضور" },
  { label: "Local webcams", kind: "webcam", role: "" },
];
export function equipment(cameras: Camera[]) {
  return groups.map((g) => {
    const rows = cameras.filter(
      (c) => c.kind === g.kind && (!g.role || c.role === g.role),
    );
    return {
      ...g,
      count: rows.length,
      enabled: rows.filter((c) => c.enabled).length,
    };
  });
}
export function activity(rows: ReportEvent[]) {
  const hours = Array.from({ length: 24 }, () => [0, 0, 0]);
  const people = new Set<number>();
  for (const row of rows) {
    const hour = Number(row[1].slice(11, 13));
    const role = ["ورود", "خروج", "حضور"].indexOf(row[6]);
    if (hours[hour] && role >= 0) hours[hour][role]++;
    people.add(row[2]);
  }
  return {
    hours,
    people: people.size,
    total: rows.length,
    byRole: Object.fromEntries(
      ["ورود", "خروج", "حضور"].map((role) => [
        role,
        rows
          .filter((row) => row[6] === role)
          .slice(-4)
          .reverse(),
      ]),
    ),
    recent: rows.slice(-4).reverse(),
  };
}
