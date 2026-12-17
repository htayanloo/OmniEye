import { streamPaths } from "./discovery.ts";
import { DiscoverRange } from "./Discovery.tsx";
import { useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "./Icon.tsx";
import type { Camera } from "./model.ts";
import { defaults, inventory, paginate } from "./inventory.ts";
const fa = (n: number) => n.toLocaleString("fa-IR");
type Props = {
  scope: { kind: string; role: string };
  list: Camera[];
  edit: (index: number, play?: boolean, address?: string) => void;
  imported: (camera: Camera) => void;
  toggle: (i: number) => void;
  busy: boolean;
  remote: boolean;
  message: string;
  reload: () => void;
};
export function CameraInventory({
  scope,
  list,
  edit,
  imported,
  toggle,
  busy,
  remote,
  message,
  reload,
}: Props) {
  const [filters, set] = useState({ ...defaults, ...scope });
  const [grid, tiles] = useState(false);
  const [compact, density] = useState(true);
  const [page, go] = useState(1);
  const [size, limit] = useState(25);
  const search = useRef<HTMLInputElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      if (
        e.key === "/" &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        !document.querySelector("dialog[open]") &&
        !(e.target as HTMLElement)?.closest?.(
          "input,textarea,select,[contenteditable]",
        )
      ) {
        e.preventDefault();
        search.current?.focus();
      }
    }
    document.addEventListener("keydown", shortcut);
    return () => document.removeEventListener("keydown", shortcut);
  }, []);
  const { rows, counts } = useMemo(
    () => inventory(list, filters),
    [filters, list],
  );
  const { total, current, start, items } = paginate(rows, page, size);
  useEffect(() => {
    if (scroller.current) scroller.current.scrollTop = 0;
  }, [current, filters, size, grid]);
  function update(change: Partial<typeof filters>) {
    set({ ...filters, ...change });
    go(1);
  }
  const filtered =
    filters.kind || filters.role || filters.query || filters.status !== "all";
  function heading(key: string, label: string) {
    const active = filters.sort === key;
    return (
      <th
        aria-sort={
          active ? (filters.descending ? "descending" : "ascending") : "none"
        }
      >
        <button
          onClick={() =>
            update({ sort: key, descending: active && !filters.descending })
          }
        >
          {label} <span>{active ? (filters.descending ? "↓" : "↑") : "↕"}</span>
        </button>
      </th>
    );
  }
  return (
    <main className="inventory" data-compact={compact}>
      <div className="inventory-head">
        <div className="status-tabs" role="group" aria-label="وضعیت دوربین">
          {["all", "on", "off"].map((status, i) => (
            <button
              key={status}
              aria-pressed={filters.status === status}
              onClick={() => update({ status })}
            >
              {["همه", "فعال", "غیرفعال"][i]} <b>{fa(counts[i])}</b>
            </button>
          ))}
        </div>
        {remote && (
          <DiscoverRange
            disabled={busy}
            list={list}
            imported={imported}
            choose={(d) =>
              edit(
                -1,
                false,
                d.profile && !d.profile.auth
                  ? streamPaths(d.ip, d.profile)[0]
                  : d.ip + ":" + d.port,
              )
            }
          />
        )}
        <button className="add-camera" disabled={busy} onClick={() => edit(-1)}>
          <Icon name="plus" />
          افزودن دوربین
        </button>
      </div>
      <div className="inventory-tools">
        <label className="inventory-search">
          <Icon name="search" />
          <input
            ref={search}
            type="search"
            aria-label="جست‌وجوی دوربین"
            placeholder="جست‌وجوی نام، شناسه، IP، نشانی یا محدوده…"
            value={filters.query}
            onChange={(e) => update({ query: e.target.value })}
          />
          <kbd>/</kbd>
        </label>
        <select
          aria-label="نوع اتصال"
          value={filters.kind}
          onChange={(e) => update({ kind: e.target.value })}
        >
          <option value="">همه انواع اتصال</option>
          <option value="rtsp">تحت شبکه</option>
          <option value="webcam">وب‌کم</option>
        </select>
        <select
          aria-label="نقش دوربین"
          value={filters.role}
          onChange={(e) => update({ role: e.target.value })}
        >
          <option value="">همه نقش‌ها</option>
          {["ورود", "خروج", "حضور"].map((r) => (
            <option key={r}>{r}</option>
          ))}
        </select>
        {filtered && (
          <button
            className="tool"
            title="پاک کردن فیلترها"
            aria-label="پاک کردن فیلترها"
            onClick={() => update(defaults)}
          >
            <Icon name="close" />
          </button>
        )}
        <div className="view-tools">
          {remote && (
            <button
              className="tool"
              disabled={busy}
              aria-label="تازه‌سازی"
              title="تازه‌سازی"
              onClick={reload}
            >
              <Icon name="refresh" />
            </button>
          )}
          <button
            className="tool density"
            onClick={() => density(!compact)}
            aria-pressed={compact}
          >
            {compact ? "فشرده" : "راحت"}
          </button>
          {(["list", "grid"] as const).map((icon, i) => (
            <button
              className="tool"
              key={icon}
              title={i ? "شبکه‌ای" : "لیستی"}
              aria-label={i ? "شبکه‌ای" : "لیستی"}
              aria-pressed={grid === !!i}
              onClick={() => tiles(!!i)}
            >
              <Icon name={icon} />
            </button>
          ))}
        </div>
      </div>
      {message && <div role="status">{message}</div>}
      <div className="inventory-body" ref={scroller} data-grid={grid}>
        {items.length === 0 ? (
          <div className="empty-list">
            <Icon name="camera" />
            <strong>
              {list.length
                ? "دوربینی با این مشخصات پیدا نشد"
                : "هنوز دوربینی ثبت نشده است"}
            </strong>
            {filtered && (
              <button className="ghost" onClick={() => update(defaults)}>
                نمایش همه
              </button>
            )}
          </div>
        ) : (
          <table aria-label="فهرست دوربین‌ها">
            <thead>
              <tr>
                {heading("name", "نام دوربین")}
                {heading("id", "شناسه")}
                {heading("stream", "نشانی دوربین")}
                <th>اتصال</th>
                {heading("role", "نقش")}
                {heading("zones", "محدوده")}
                {heading("enabled", "وضعیت")}
                <th>عملیات</th>
              </tr>
            </thead>
            <tbody>
              {items.map(({ camera: c, i, id }) => {
                const canPlay = c.enabled && (remote || c.kind === "webcam");
                return (
                  <tr key={id}>
                    <td>
                      <button
                        className="cam-name"
                        disabled={busy}
                        onClick={() => edit(i)}
                        title={c.name}
                      >
                        <Icon name={c.kind === "rtsp" ? "camera" : "monitor"} />
                        <span>{c.name}</span>
                      </button>
                    </td>
                    <td className="cam-id">
                      <bdi dir="ltr">#{String(id).padStart(4, "0")}</bdi>
                    </td>
                    <td className="cam-uri">
                      <bdi dir="ltr" title={c.stream}>
                        {c.stream || "—"}
                      </bdi>
                    </td>
                    <td className="cam-kind">
                      {c.kind === "rtsp" ? "تحت شبکه" : "وب‌کم"}
                    </td>
                    <td>
                      <em data-role={c.role}>{c.role}</em>
                    </td>
                    <td
                      className="cam-zones"
                      title={c.zones.map((z) => z.name).join("، ")}
                    >
                      {fa(c.zones.length)}
                      <span> محدوده</span>
                    </td>
                    <td>
                      <button
                        className="cam-state"
                        role="switch"
                        aria-label={"فعال بودن " + c.name}
                        aria-checked={c.enabled}
                        disabled={busy}
                        onClick={() => toggle(i)}
                      >
                        <i />
                        {c.enabled ? "فعال" : "غیرفعال"}
                      </button>
                    </td>
                    <td>
                      <div className="cam-actions">
                        <button
                          title="نمایش زنده"
                          aria-label={"نمایش زنده " + c.name}
                          className="tool"
                          disabled={busy || !canPlay}
                          onClick={() => edit(i, true)}
                        >
                          <Icon name="play" />
                        </button>
                        <button
                          className="tool"
                          title="ویرایش"
                          aria-label={"ویرایش " + c.name}
                          disabled={busy}
                          onClick={() => edit(i)}
                        >
                          <Icon name="edit" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
      <div className="inventory-pages">
        <div>
          {[...new Set([1, current - 1, current, current + 1, total])]
            .filter((n) => n > 0 && n <= total)
            .sort((a, b) => a - b)
            .map((n, i, arr) => (
              <span key={n}>
                {n - arr[i - 1] > 1 ? " … " : ""}
                <button
                  className="tool"
                  aria-current={current === n ? "page" : undefined}
                  onClick={() => go(n)}
                >
                  {fa(n)}
                </button>
              </span>
            ))}
        </div>
        <span>
          {rows.length
            ? fa(start + 1) + " تا " + fa(start + items.length) + " از "
            : ""}
          {fa(rows.length)} دوربین
        </span>
        <label>
          در صفحه
          <select
            value={size}
            onChange={(e) => {
              limit(+e.target.value);
              go(1);
            }}
          >
            {[10, 25, 50, 100].map((n) => (
              <option key={n} value={n}>
                {fa(n)}
              </option>
            ))}
          </select>
        </label>
      </div>
    </main>
  );
}
