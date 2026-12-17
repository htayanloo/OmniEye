import { EngineManager } from "./Engines.tsx";
import { roleLabel } from "./roleLabel.ts";
import { streamPaths } from "./discovery.ts";
import { DiscoverRange } from "./Discovery.tsx";
import { useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "./Icon.tsx";
import type { Camera } from "./model.ts";
import { defaults, inventory, paginate } from "./inventory.ts";
const numberLabel = (n: number) => n.toLocaleString("en-US");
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
        <div className="status-tabs" role="group" aria-label="Camera status">
          {["all", "on", "off"].map((status, i) => (
            <button
              key={status}
              aria-pressed={filters.status === status}
              onClick={() => update({ status })}
            >
              {["All", "Active", "Inactive"][i]} <b>{numberLabel(counts[i])}</b>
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
        {remote && <EngineManager list={list} busy={busy} reload={reload} />}
        <button className="add-camera" disabled={busy} onClick={() => edit(-1)}>
          <Icon name="plus" />
          Add camera
        </button>
      </div>
      <div className="inventory-tools">
        <label className="inventory-search">
          <Icon name="search" />
          <input
            ref={search}
            type="search"
            aria-label="Search cameras"
            placeholder="Search by name, ID, IP, address or zone…"
            value={filters.query}
            onChange={(e) => update({ query: e.target.value })}
          />
          <kbd>/</kbd>
        </label>
        <select
          aria-label="Connection type"
          value={filters.kind}
          onChange={(e) => update({ kind: e.target.value })}
        >
          <option value="">All connection types</option>
          <option value="rtsp">Network</option>
          <option value="webcam">Webcam</option>
        </select>
        <select
          aria-label="Camera role"
          value={filters.role}
          onChange={(e) => update({ role: e.target.value })}
        >
          <option value="">All roles</option>
          {["ورود", "خروج", "حضور"].map((r) => (
            <option key={r} value={r}>{roleLabel(r)}</option>
          ))}
        </select>
        {filtered && (
          <button
            className="tool"
            title="Clear filters"
            aria-label="Clear filters"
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
              aria-label="Refresh"
              title="Refresh"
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
            {compact ? "Compact" : "Comfortable"}
          </button>
          {(["list", "grid"] as const).map((icon, i) => (
            <button
              className="tool"
              key={icon}
              title={i ? "Grid" : "List"}
              aria-label={i ? "Grid" : "List"}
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
                ? "No matching cameras"
                : "No cameras yet"}
            </strong>
            {filtered && (
              <button className="ghost" onClick={() => update(defaults)}>
                Show all
              </button>
            )}
          </div>
        ) : (
          <table aria-label="Camera list">
            <thead>
              <tr>
                {heading("name", "Camera name")}
                {heading("id", "ID")}
                {heading("stream", "Camera address")}
                <th>Connection</th>
                {heading("role", "Role")}
                {heading("zones", "Zone")}
                {heading("enabled", "Status")}
                <th>Actions</th>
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
                      {c.kind === "rtsp" ? "Network" : "Webcam"}
                    </td>
                    <td>
                      <em data-role={c.role}>{roleLabel(c.role)}</em>
                    </td>
                    <td
                      className="cam-zones"
                      title={c.zones.map((z) => z.name).join(", ")}
                    >
                      {numberLabel(c.zones.length)}
                      <span> Zone</span>
                    </td>
                    <td>
                      <button
                        className="cam-state"
                        role="switch"
                        aria-label={"Enabled " + c.name}
                        aria-checked={c.enabled}
                        disabled={busy}
                        onClick={() => toggle(i)}
                      >
                        <i />
                        {c.enabled ? "Active" : "Inactive"}
                      </button>
                    </td>
                    <td>
                      <div className="cam-actions">
                        <button
                          title="Live view"
                          aria-label={"Live view " + c.name}
                          className="tool"
                          disabled={busy || !canPlay}
                          onClick={() => edit(i, true)}
                        >
                          <Icon name="play" />
                        </button>
                        <button
                          className="tool"
                          title="Edit"
                          aria-label={"Edit " + c.name}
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
                  {numberLabel(n)}
                </button>
              </span>
            ))}
        </div>
        <span>
          {rows.length
            ? numberLabel(start + 1) + " to " + numberLabel(start + items.length) + " of "
            : ""}
          {numberLabel(rows.length)} Camera
        </span>
        <label>
          per page
          <select
            value={size}
            onChange={(e) => {
              limit(+e.target.value);
              go(1);
            }}
          >
            {[10, 25, 50, 100].map((n) => (
              <option key={n} value={n}>
                {numberLabel(n)}
              </option>
            ))}
          </select>
        </label>
      </div>
    </main>
  );
}
