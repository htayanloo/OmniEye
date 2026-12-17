import { useEffect, useState } from "react";
import { request } from "./api.ts";
import { deskPeople, deskStatus, deskTotals, type DeskRow } from "./deskModel.ts";
import { duration, today } from "./report.ts";

const time = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Tehran", dateStyle: "short", timeStyle: "medium",
});
function minutes(value: string) {
  const [hours, mins] = value.split(":").map(Number);
  return hours * 60 + mins;
}

export function useDesks(day: string, start = 0, end = 1440, enabled = true, history = false) {
  const [rows, setRows] = useState<DeskRow[]>();
  const [error, fail] = useState(false);
  useEffect(() => {
    setRows(undefined);
    fail(false);
    if (!enabled || !day || !(start < end)) return;
    const controller = new AbortController();
    let timer: number;
    async function refresh() {
      try {
        const path = `desks?day=${day}&start=${start}&end=${end}&history=${history}`;
        const result = await (await request(path, "GET", undefined, controller.signal)).json();
        if (!controller.signal.aborted) {
          setRows(result);
          fail(false);
        }
      } catch {
        if (!controller.signal.aborted) {
          setRows(undefined);
          fail(true);
        }
      } finally {
        if (!controller.signal.aborted) timer = window.setTimeout(refresh, 5000);
      }
    }
    void refresh();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [day, start, end, enabled, history]);
  return { rows, error };
}

export function Desks({ manage }: { manage: () => void }) {
  const [day, setDay] = useState(today);
  const [from, setFrom] = useState("00:00");
  const [until, setUntil] = useState("");
  const [camera, select] = useState("");
  const start = minutes(from);
  const end = until ? minutes(until) : 1440;
  const { rows, error } = useDesks(day, start, end, true, true);
  const cameras = new Map(rows?.map(row => [String(row.camera), row.name]));
  const filtered = rows?.filter(row => !camera || String(row.camera) === camera) ?? [];
  const [person, pick] = useState("");
  const people = deskPeople(filtered);
  const names = new Map(people.map(item => [String(item.id), item.name]));
  const shown = people.filter(item => !person || String(item.id) === person);
  const count = (status: boolean | null) => filtered.filter(row => row.enabled !== false && row.status === status).length;
  return (
    <main className="events desks">
      <section>
        <div className="row">
          <h2>Desk occupancy</h2>
          <button onClick={manage}>Configure cameras</button>
        </div>
        <p>Live status updates every five seconds. Select a date and time to review desk use and recognized visitors.</p>
        <div className="row desk-filters">
          <label>Camera
            <select value={camera} onChange={e => select(e.target.value)}>
              <option value="">All cameras</option>
              {Array.from(cameras, ([id, name]) => <option key={id} value={id}>{name}</option>)}
            </select>
          </label>
          <label>Report date
            <input type="date" value={day} max={today()} onChange={e => setDay(e.target.value)} />
          </label>
          <label>From
            <input type="time" value={from} onChange={e => setFrom(e.target.value)} />
          </label>
          <label>Until (blank for end of day)
            <input type="time" value={until} onChange={e => setUntil(e.target.value)} />
          </label>
          <button className="ghost" onClick={() => {
            setDay(today()); setFrom("00:00"); setUntil(""); select(""); pick("");
          }}>Today</button>
        </div>
        {!day || !(start < end) ? <p role="alert">Select a date and a valid time range within one day.</p>
          : error ? <p role="alert">Desk data unavailable. Retrying…</p>
          : !rows ? <p>Loading desks…</p>
          : !rows.length ? <p>Open Cameras, edit a network camera, select Desk areas and draw a rectangle around each seat.</p>
          : <>
            <div className="row desk-summary">
              <strong>Live now</strong>
              <span data-state="Occupied">{count(true)} occupied</span>
              <span data-state="Empty">{count(false)} empty</span>
              <span>{count(null)} unknown</span>
              {filtered.some(row => row.enabled === false) &&
                <span>{filtered.filter(row => row.enabled === false).length} disabled</span>}
            </div>
            <div className="desk-scroll">
              <table>
                <thead><tr>
                  <th>Desk / Camera</th><th>Live now</th><th>Occupied</th><th>Empty</th>
                  <th>Unobserved</th><th>Occupancy</th><th>Last seen</th>
                </tr></thead>
                <tbody>
                  {filtered.map(row => {
                    const { unknown, percent } = deskTotals(row);
                    return <tr key={row.camera + "/" + row.desk.id}>
                      <td><strong>{row.desk.name}</strong><small>{row.name}</small></td>
                      <td><strong data-state={deskStatus(row)}>{deskStatus(row)}</strong>
                        {row.person && <small>{row.person}</small>}
                        {row.status !== null && row.since && <small>Since {time.format(row.since)}</small>}
                      </td>
                      <td>{duration(row.occupied * 1000)}</td>
                      <td>{duration(row.empty * 1000)}</td>
                      <td>{duration(unknown * 1000)}</td>
                      <td>{percent === null ? "—" : <>{percent}% <progress value={percent} max={100} /></>}</td>
                      <td>{row.seen ? time.format(row.seen) : "Never"}</td>
                    </tr>;
                  })}
                </tbody>
              </table>
            </div>
            <div className="row desk-filters">
              <h3>People by desk</h3>
              <label>Person
                <select value={person} onChange={e => pick(e.target.value)}>
                  <option value="">All recognized people</option>
                  {person && !names.has(person) && <option value={person}>No visits in range</option>}
                  {Array.from(names, ([id, name]) =>
                    <option key={id} value={id}>{name} · #{id}</option>)}
                </select>
              </label>
            </div>
            <p>At desk is the time between repeated face matches. Away counts only confirmed empty periods after a visit within this range. Missing video and unidentified occupants are excluded.</p>
            {!shown.length ? <p>No confirmed visits in this range. Enable face recognition and People &amp; objects, or run the background monitor.</p> :
              <div className="desk-scroll">
                <table>
                  <thead><tr>
                    <th>Person</th><th>Desk / Camera</th><th>First seen</th><th>Last seen</th>
                    <th>At desk</th><th>Away (empty)</th><th>Timeline</th>
                  </tr></thead>
                  <tbody>{shown.map(({ id, name, row, sessions, present, away }) =>
                    <tr key={row.camera + "/" + row.desk.id + "/" + id}>
                      <td><strong>{name}</strong><small>#{id}</small></td>
                      <td>{row.desk.name}<small>{row.name}</small></td>
                      <td>{time.format(sessions[0].start)}</td>
                      <td>{time.format(sessions[sessions.length - 1].end)}</td>
                      <td>{duration(present)}</td><td>{duration(away)}</td>
                      <td><details>
                        <summary>{sessions.length} {sessions.length === 1 ? "interval" : "intervals"}</summary>
                        {sessions.map(v => <div key={v.start}>
                          <strong>Seen · {duration(v.end - v.start)}</strong>
                          <small>{time.format(v.start)} – {time.format(v.end)}</small>
                          {v.gaps.map(([a,b]) => <small key={a}>
                            Empty · {duration(b-a)} · {time.format(a)} – {time.format(b)}
                          </small>)}
                        </div>)}
                      </details></td>
                    </tr>)}</tbody>
                </table>
              </div>}
            <p>Times use Tehran local time. Occupancy is the percentage of observed time. Gaps over 30 seconds are excluded. History is kept for 30 days.</p>
          </>}
      </section>
    </main>
  );
}
