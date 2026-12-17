import { roleLabel } from "./roleLabel.ts";
import type { Camera } from "./model.ts";
export const defaults = {
  query: "",
  kind: "",
  role: "",
  status: "all",
  sort: "id",
  descending: false,
};
export function normalize(value: string) {
  return value
    .toLowerCase()
    .replace(/ك/g, "ک")
    .replace(/[يى]/g, "ی")
    .replace(/[۰-۹٠-٩]/g, (d) => String(d.charCodeAt(0) & 15))
    .replace(/[\s\u200c]+/g, " ")
    .trim();
}
const collator = new Intl.Collator("en", {
  numeric: true,
  sensitivity: "base",
});
export function inventory(list: Camera[], f: typeof defaults) {
  const terms = normalize(f.query).split(" ");
  const candidates = list
    .map((camera, i) => ({ camera, i, id: camera.id ?? i + 1 }))
    .filter(({ camera: c, id }) => {
      if ((f.kind && f.kind !== c.kind) || (f.role && f.role !== c.role))
        return false;
      const text = normalize(
        [
          c.name,
          c.stream,
          c.role,
          roleLabel(c.role),
          c.kind,
          c.kind === "webcam" ? "Webcam" : "Network",
          "#" + String(id).padStart(4, "0"),
          ...c.zones.map((z) => z.name),
        ].join(" "),
      );
      return terms.every((t) => text.includes(t));
    });
  const enabled = candidates.filter((r) => r.camera.enabled).length;
  const counts = [candidates.length, enabled, candidates.length - enabled];
  const rows = candidates.filter(
    (x) => f.status === "all" || x.camera.enabled === (f.status === "on"),
  );
  function value(row: (typeof rows)[number]) {
    const c = row.camera;
    switch (f.sort) {
      case "name":
        return normalize(c.name);
      case "zones":
        return c.zones.length;
      case "stream":
        return c.stream;
      case "role":
        return roleLabel(c.role);
      case "enabled":
        return Number(c.enabled);
      default:
        return row.id;
    }
  }
  rows.sort((a, b) => {
    const x = value(a),
      y = value(b);
    const cmp =
      typeof x === "number" && typeof y === "number"
        ? x - y
        : collator.compare(String(x), String(y));
    return (f.descending ? -cmp : cmp) || a.i - b.i;
  });
  return { rows, counts };
}
export function paginate<T>(rows: T[], page: number, size: number) {
  const total = Math.max(1, Math.ceil(rows.length / size)),
    current = Math.min(total, Math.max(1, page)),
    start = (current - 1) * size;
  return { total, current, start, items: rows.slice(start, start + size) };
}
