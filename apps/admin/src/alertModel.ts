type Point = [number, number];
type Change = ["person" | "moved" | "removed" | "added", string, Point | null, Point | null];

function location([x, y]: Point) {
  const horizontal = x < 1 / 3 ? "left" : x > 2 / 3 ? "right" : "center";
  const vertical = y < 1 / 3 ? "top" : y > 2 / 3 ? "bottom" : "middle";
  return vertical + " " + horizontal + " (" + Math.round(100*x) + "%, " + Math.round(100*y) + "%)";
}

export type Payload = {
  scenes?: [number, string, number, Change][];
  shifts: [string, number, string, string, number, number | null][];
  cameras: [number, string, number | null, number | null, boolean][];
};
export type Notice = {
  key: string;
  kind: "person" | "object" | "offline" | "unknown" | "absent" | "late";
  title: string;
  detail: string;
  time: number;
};
export function notices(data: Payload) {
  const items: Notice[] = [];
  const stale: string[] = [];
  for (const [id, camera, time, [action, label, from, to]] of data.scenes ?? []) {
    const name = label.charAt(0).toUpperCase() + label.slice(1);
    const positions = [from, to].flatMap(point => point ? [location(point)] : []);
    items.push({
      key: "scene/" + id,
      kind: action === "person" ? "person" : "object",
      title: action === "person" ? "Person detected" : name + " " + action,
      time,
      detail: camera + " · " + positions.join(" → "),
    });
  }
  for (const [id, name, offline, unknown, behind] of data.cameras) {
    if (behind) stale.push(name);
    if (offline !== null)
      items.push({
        key: "offline/" + id + "/" + offline,
        kind: "offline",
        title: behind ? "Feed unavailable at last check" : "Camera feed offline",
        detail: name,
        time: offline,
      });
    if (unknown !== null)
      items.push({
        key: "unknown/" + id + "/" + unknown,
        kind: "unknown",
        title: "Unmatched face",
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
          ? "Possible absence"
          : "Late beyond grace period · " +
            Math.ceil(delay / 60000).toLocaleString("en-US") +
            " minutes",
      detail: name + " · " + plan + " · " + day,
      time,
    });
  }
  return {
    items: items.sort((a, b) => b.time - a.time),
    stale,
    hasCameras: data.cameras.length > 0 || !!data.scenes?.length,
    limited: data.shifts.length > 500,
  };
}
