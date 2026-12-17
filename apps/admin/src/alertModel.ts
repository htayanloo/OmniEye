export type Payload = {
  shifts: [string, number, string, string, number, number | null][];
  cameras: [number, string, number | null, number | null, boolean][];
};
export type Notice = {
  key: string;
  kind: "offline" | "unknown" | "absent" | "late";
  title: string;
  detail: string;
  time: number;
};
export function notices(data: Payload) {
  const items: Notice[] = [];
  const stale: string[] = [];
  for (const [id, name, offline, unknown, behind] of data.cameras) {
    if (behind) stale.push(name);
    if (offline !== null)
      items.push({
        key: "offline/" + id + "/" + offline,
        kind: "offline",
        title: behind ? "قطع تصویر در آخرین بررسی" : "قطع تصویر دوربین",
        detail: name,
        time: offline,
      });
    if (unknown !== null)
      items.push({
        key: "unknown/" + id + "/" + unknown,
        kind: "unknown",
        title: "چهرهٔ بدون تطبیق",
        detail: name,
        time: unknown,
      });
  }
  for (const [day, id, name, plan, time, delay] of data.shifts.slice(0, 500)) {
    items.push({
      key: day + "/" + id + "/" + time + "/" + delay,
      kind: delay === null ? "absent" : "late",
      title:
        delay === null
          ? "غیبت احتمالی"
          : "تأخیر پس از مهلت ورود · " +
            Math.ceil(delay / 60000).toLocaleString("fa-IR") +
            " دقیقه",
      detail: name + " · " + plan + " · " + day,
      time,
    });
  }
  return {
    items: items.sort((a, b) => b.time - a.time),
    stale,
    hasCameras: data.cameras.length > 0,
    limited: data.shifts.length > 500,
  };
}
