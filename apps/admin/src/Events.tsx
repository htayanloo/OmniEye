import { roleLabel } from "./roleLabel.ts";
import { Adjustments } from "./Adjustments.tsx";
import { Shifts } from "./Shifts.tsx";
import { Reports } from "./Reports.tsx";
import { Icon } from "./Icon.tsx";
import { useEffect, useState } from "react";
import { request } from "./api.ts";

type EventRow = [
  id: number,
  time: string,
  personId: number,
  person: string,
  camera: string,
  role: string,
  zone: string,
  similarity: number,
];
const date = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Tehran",
  dateStyle: "short",
  timeStyle: "medium",
});

export function Events({ viewer = false }: { viewer?: boolean } = {}) {
  const [tab, toggle] = useState(0);
  return (
    <main className="events">
      <section>
        <div className="source-picker" role="group" aria-label="View attendance">
          {[
            "Recent events",
            "Attendance report",
            "Shift schedules",
            "Shift report",
            "Calendar and adjustments",
          ].map((label, i) =>
            viewer && (i === 2 || i === 4) ? null : (
              <button
                key={i}
                aria-pressed={tab === i}
                onClick={() => toggle(i)}
              >
                {label}
              </button>
            ),
          )}
        </div>
        {tab === 4 ? (
          <Adjustments />
        ) : tab === 0 ? (
          <Recent />
        ) : tab === 2 ? (
          <Shifts />
        ) : (
          <Reports key={tab} shifts={tab === 3} />
        )}
      </section>
    </main>
  );
}
function Recent() {
  const [rows, setRows] = useState<EventRow[]>([]);
  const [message, notify] = useState("Loading…");
  const [reload, refresh] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await request(
          "events",
          "GET",
          undefined,
          controller.signal,
        );
        const data = await response.json();
        if (!controller.signal.aborted) {
          setRows(data);
          notify(data.length ? "" : "No events yet.");
        }
      } catch {
        if (!controller.signal.aborted)
          notify(
            "Could not load events. Displayed information may be out of date.",
          );
      }
    }
    void load();
    return () => controller.abort();
  }, [reload]);
  return (
    <>
      <div className="row">
        <h2>
          <Icon name="events" />
          Last 100 original camera events
        </h2>
        <button onClick={() => refresh((n) => n + 1)}>
          <Icon name="refresh" />
          Refresh
        </button>
      </div>
      <p>
        Camera role determines the event type. The similarity score is
        not a probability.
      </p>
      <div role="status">{message}</div>
      {rows.length > 0 && (
        <table>
          <thead>
            <tr>
              {["Tehran time", "Person", "Camera", "Type", "Zone", "Similarity"].map(
                (title) => (
                  <th key={title}>{title}</th>
                ),
              )}
            </tr>
          </thead>
          <tbody>
            {rows.map(([id, time, pid, name, camera, role, zone, score]) => (
              <tr key={id}>
                <td>{date.format(new Date(time))}</td>
                <td>
                  {name} · #{pid}
                </td>
                <td>{camera}</td>
                <td>
                  <em data-role={role}>{roleLabel(role)}</em>
                </td>
                <td>{zone || "Full image"}</td>
                <td dir="ltr">{score.toFixed(3)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}
