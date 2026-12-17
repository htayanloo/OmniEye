import { roleLabel } from "./roleLabel.ts";
import { useEffect, useState } from "react";
import { ApiError, request } from "./api.ts";
import { formatDate, today } from "./report.ts";
import {
  calendarKind,
  needsOriginal,
  needsTime,
  changePayload,
  kinds,
  type Kind,
} from "./adjustmentModel.ts";

type History = {
  changes: [
    number,
    string,
    Kind,
    number | null,
    string | null,
    number | null,
    string | null,
    string | null,
    string,
    string,
    string | null,
  ][];
  originals: [number, string, string, string, boolean][];
};
const stamp = (time: string) =>
  formatDate(time.slice(0, 10)) + " " + time.slice(11);
function explanation(e: unknown) {
  if (e instanceof ApiError && e.status === 413)
    return "More than 2,000 rows. Narrow the date range or select fewer people.";
  if (e instanceof ApiError && e.status === 400)
    return "Check the details and use a range of up to 366 days.";
  return e instanceof Error ? e.message : "Request failed.";
}

export function Adjustments() {
  const [people, setPeople] = useState<[number, number, string][]>([]);
  const [kind, choose] = useState<Kind>("leave");
  const [start, from] = useState(today),
    [end, to] = useState(today);
  const [person, select] = useState(""),
    [event, pick] = useState("");
  const [time, clock] = useState(""),
    [role, setRole] = useState("ورود");
  const [reason, describe] = useState("");
  const [history, show] = useState<History>();
  const [message, notify] = useState(""),
    [error, warn] = useState("");
  const [busy, wait] = useState(false),
    [reload, refresh] = useState(0);
  const calendar = calendarKind(kind);
  const until = calendar ? end : start;
  const who = kind === "holiday" ? "" : person;

  useEffect(() => {
    const ctrl = new AbortController();
    request("directory", "GET", undefined, ctrl.signal)
      .then((r) => r.json())
      .then((data) => setPeople(data.people))
      .catch(() => {
        if (!ctrl.signal.aborted) notify("Could not load people.");
      });
    return () => ctrl.abort();
  }, [reload]);

  useEffect(() => {
    show(undefined);
    pick("");
    warn("");
    if (!start || !until || start > until) return;
    const ctrl = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const data = await (
          await request(
            "adjustments/history",
            "POST",
            { start, end: until, person: Number(who) || null },
            ctrl.signal,
          )
        ).json();
        if (!ctrl.signal.aborted) show(data);
      } catch (e) {
        if (!ctrl.signal.aborted) warn(explanation(e));
      }
    }, 180);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [start, until, who, reload, kind]);

  async function submit(id?: number) {
    try {
      if (id) {
        if (
          !confirm(
            "Cancel this change? Reports will be recalculated using the previous data.",
          )
        )
          return;
        wait(true);
        await request("adjustments/" + id, "DELETE");
      } else {
        const body = changePayload(
          kind,
          start,
          end,
          person,
          event,
          time,
          role,
          reason,
        );
        if (
          (kind === "holiday" || kind === "exclude" || start !== until) &&
          !confirm(
            `${kinds[kind]} from ${formatDate(start)} to ${formatDate(until)} — save this change?`,
          )
        )
          return;
        wait(true);
        await request("adjustments", "POST", body);
        describe("");
        pick("");
        clock("");
      }
      notify(id ? "Change canceled." : "Change saved.");
      refresh((v) => v + 1);
    } catch (e) {
      notify(explanation(e));
    } finally {
      wait(false);
    }
  }
  return (
    <fieldset className="adjustments" disabled={busy}>
      <h2>Calendar and adjustments</h2>
      <form
        onChange={() => notify("")}
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <div className="shift-fields">
          <label>
            Change type
            <select
              value={kind}
              onChange={(e) => {
                choose(e.target.value as Kind);
                pick("");
                clock("");
                describe("");
              }}
            >
              {Object.entries(kinds).map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <label>
            {calendar ? "Start date" : "Event date"}
            <input
              type="date"
              required
              value={start}
              onChange={(e) => {
                const date = e.target.value;
                if (start === end || date > end) to(date);
                from(date);
              }}
            />
            <bdi>{formatDate(start)}</bdi>
          </label>
          {calendar && (
            <label>
              End date
              <input
                type="date"
                required
                min={start}
                value={end}
                onChange={(e) => to(e.target.value)}
              />
              <bdi>{formatDate(end)}</bdi>
            </label>
          )}
          {kind !== "holiday" && (
            <label>
              Person
              <select
                required
                value={person}
                onChange={(e) => select(e.target.value)}
              >
                <option value="">Select person</option>
                {people.map(([id, , name]) => (
                  <option key={id} value={id}>
                    {name} · #{id}
                  </option>
                ))}
              </select>
            </label>
          )}
          {needsOriginal(kind) && (
            <label>
              Original event
              <select
                required
                value={event}
                onChange={(e) => {
                  pick(e.target.value);
                  const row = history?.originals.find(
                    (o) => o[0] === Number(e.target.value),
                  );
                  if (row) {
                    clock(row[1]);
                    setRole(row[2]);
                  }
                }}
              >
                <option value="">Select event</option>
                {history?.originals.map(([id, at, type, camera, used]) => (
                  <option disabled={used} key={id} value={id}>
                    {at} · {roleLabel(type)} · {camera} · #{id}
                    {used ? " (Corrected)" : ""}
                  </option>
                ))}
              </select>
              {person &&
                history &&
                !history.originals.length &&
                "No camera events on this date."}
            </label>
          )}
          {needsTime(kind) && (
            <>
              <label>
                Tehran time
                <input
                  type="time"
                  step="1"
                  required
                  value={time}
                  onChange={(e) => clock(e.target.value)}
                />
              </label>
              <label>
                Event type
                <select value={role} onChange={(e) => setRole(e.target.value)}>
                  {["ورود", "خروج", "حضور"].map((r) => (
                    <option key={r} value={r}>{roleLabel(r)}</option>
                  ))}
                </select>
              </label>
            </>
          )}
          <label>
            {kind === "holiday" ? "Holiday name" : "Reason for change"}
            <input
              required
              maxLength={100}
              value={reason}
              onChange={(e) => describe(e.target.value)}
            />
          </label>
        </div>
        <p>
          {calendar
            ? "The change applies to the entire shift start date. Holidays apply to everyone. Individual leave and business trips take precedence."
            : "The original camera event is preserved. Cancel the previous correction before making another change."}
        </p>
        <div className="row">
          <button>Save change</button>
          <span role="status">{message}</span>
        </div>
      </form>
      <div className="row">
        <h3>History for the selected date and person</h3>
        <button className="ghost" onClick={() => refresh((v) => v + 1)}>
          Refresh
        </button>
      </div>
      <p>
        Leave the person field empty to see everyone. Canceling a row affects only
        that day.
      </p>
      {error && <p role="alert">{error}</p>}
      {history &&
        (!history.changes.length ? (
          <p>No changes recorded.</p>
        ) : (
          <div className="report-scroll">
            <table>
              <thead>
                <tr>
                  {[
                    "Date",
                    "Person",
                    "Type",
                    "Original event",
                    "Manual event",
                    "Reason",
                    "Created at",
                    "Status",
                  ].map((h) => (
                    <th key={h}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {history.changes.map(
                  ([
                    id,
                    date,
                    type,
                    pid,
                    name,
                    original,
                    r,
                    t,
                    note,
                    created,
                    revoked,
                  ]) => {
                    const old = history.originals.find(
                      (row) => row[0] === original,
                    );
                    return (
                      <tr key={id}>
                        <td>{formatDate(date)}</td>
                        <td>{pid ? name + " · #" + pid : "All"}</td>
                        <td>{kinds[type]}</td>
                        <td>
                          {old
                            ? old[1] + " · " + roleLabel(old[2]) + " · " + old[3]
                            : original
                              ? "#" + original
                              : "—"}
                        </td>
                        <td>{r ? roleLabel(r) + " · " + t : "—"}</td>
                        <td>{note}</td>
                        <td>
                          <bdi>{stamp(created)}</bdi>
                        </td>
                        <td>
                          {revoked ? (
                            "Canceled · " + stamp(revoked)
                          ) : (
                            <button
                              className="ghost"
                              onClick={() => submit(id)}
                            >
                              Cancel change
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  },
                )}
              </tbody>
            </table>
          </div>
        ))}
    </fieldset>
  );
}
