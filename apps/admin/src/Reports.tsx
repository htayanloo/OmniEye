import { shiftReport } from "./shifts.ts";
import { useEffect, useState } from "react";
import { ApiError, request } from "./api.ts";
import { duration, formatDate, summarize, today } from "./report.ts";
import { workbook } from "./workbook.ts";

type Directory = {
  groups: [number, number, string][];
  people: [number, number, string, number | null, number][];
};
const numberLabel = (n: number) => n.toLocaleString("en-US");
const pageSize = 50;

export function Reports({ shifts = false }: { shifts?: boolean }) {
  const [directory, setDirectory] = useState<Directory>({
    groups: [],
    people: [],
  });
  const [start, setStart] = useState(today);
  const [end, setEnd] = useState(today);
  const [person, setPerson] = useState("");
  const [group, setGroup] = useState("");
  const [report, setReport] = useState<
    ReturnType<typeof summarize> | ReturnType<typeof shiftReport>
  >();
  const [busy, setBusy] = useState(false);
  const [error, warn] = useState("");
  const [page, go] = useState(0);
  const [details, toggle] = useState(false);

  useEffect(() => {
    const ctrl = new AbortController();
    request("directory", "GET", undefined, ctrl.signal)
      .then((r) => r.json())
      .then(setDirectory)
      .catch(() => {
        if (!ctrl.signal.aborted) warn("Could not load people.");
      });
    return () => ctrl.abort();
  }, []);
  async function load() {
    setReport(undefined);
    warn("");
    if (!start || !end || end < start) return warn("Check the date range.");
    setBusy(true);
    try {
      const response = await request(
        shifts ? "shift-report" : "reports",
        "POST",
        {
          start,
          end,
          person: Number(person) || null,
          group: Number(group) || null,
        },
      );
      const rows = await response.json();
      setReport(shifts ? shiftReport(rows) : summarize(rows));
      go(0);
    } catch (e) {
      warn(
        e instanceof ApiError && e.status === 413
          ? "More than 20,000 rows found. Shorten the date range or select a person or group."
          : "Could not load report. Check dates and server connection.",
      );
    } finally {
      setBusy(false);
    }
  }
  function download() {
    if (!report) return;
    const link = document.createElement("a");
    link.href = URL.createObjectURL(workbook([report.daily, report.details]));
    link.download = `OmniEye-${shifts ? "shifts" : "events"}-${start}-${end}.xlsx`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  }
  const sheet = details ? report?.details : report?.daily;
  const pages = Math.ceil((sheet?.rows.length ?? 0) / pageSize);
  return (
    <>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void load();
        }}
        onChange={() => {
          setReport(undefined);
          warn("");
        }}
      >
        <fieldset disabled={busy} className="report-filters">
          <label>
            Start date
            <input
              type="date"
              dir="ltr"
              required
              value={start}
              onChange={(e) => setStart(e.target.value)}
            />
            <bdi>{formatDate(start)}</bdi>
          </label>
          <label>
            End date
            <input
              type="date"
              dir="ltr"
              required
              value={end}
              onChange={(e) => setEnd(e.target.value)}
            />
            <bdi>{formatDate(end)}</bdi>
          </label>
          <label>
            Group
            <select
              value={group}
              onChange={(e) => {
                setGroup(e.target.value);
                setPerson("");
              }}
            >
              <option value="">All groups</option>
              {directory.groups.map(([id, , name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Person
            <select value={person} onChange={(e) => setPerson(e.target.value)}>
              <option value="">All people</option>
              {directory.people
                .filter((p) => !group || p[3] === Number(group))
                .map(([id, , name]) => (
                  <option key={id} value={id}>
                    {name} · #{id}
                  </option>
                ))}
            </select>
          </label>
          <button>{busy ? "Loading…" : "Show report"}</button>
        </fieldset>
      </form>
      {shifts ? (
        <p>
          Reports use the shift start date in Tehran time. Events up to two hours before and after each shift
          are included. For nearby shifts, the midpoint separates the two periods. Late time starts after
          the grace period. Overtime includes recorded presence outside scheduled hours.
          Incomplete intervals are excluded from totals. Check possible absences against camera
          records. Shifts marked as leave, business trips and holidays
          are excluded from work and absence totals.
        </p>
      ) : (
        <p>
          Both dates are included in Tehran time. The person’s current group is used. Only
          complete entry and exit pairs on the same day count toward time worked.
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      {report &&
        sheet &&
        (sheet.rows.length === 0 ? (
          <div role="status">No results for these filters.</div>
        ) : (
          <>
            <div className="report-totals">
              <div>
                People<strong>{numberLabel(report.people)}</strong>
              </div>
              <div>
                {shifts ? "Scheduled shifts" : "Events"}
                <strong>{numberLabel(report.details.rows.length)}</strong>
              </div>
              <div>
                Total person-hours
                <strong dir="ltr">{duration(report.elapsed)}</strong>
              </div>
              <div>
                {shifts ? "Shifts to review" : "Days to review"}
                <strong>{numberLabel(report.review)}</strong>
              </div>
              {"absent" in report && (
                <>
                  <div>
                    Possible absence<strong>{numberLabel(report.absent)}</strong>
                  </div>
                  <div>
                    Leave<strong>{numberLabel(report.exceptions.leave)}</strong>
                  </div>
                  <div>
                    Business trip<strong>{numberLabel(report.exceptions.mission)}</strong>
                  </div>
                  <div>
                    Public holiday<strong>{numberLabel(report.exceptions.holiday)}</strong>
                  </div>
                  <div>
                    Late arrival<strong dir="ltr">{duration(report.late)}</strong>
                  </div>
                  <div>
                    Early departure<strong dir="ltr">{duration(report.early)}</strong>
                  </div>
                  <div>
                    Overtime
                    <strong dir="ltr">{duration(report.extra)}</strong>
                  </div>
                </>
              )}
            </div>
            <div className="row report-actions">
              {[report.daily, report.details].map((s, i) => (
                <button
                  key={i}
                  className={s === sheet ? "active" : "ghost"}
                  onClick={() => {
                    toggle(!!i);
                    go(0);
                  }}
                >
                  {s.title}
                </button>
              ))}
              <button onClick={download}>Download Excel</button>
            </div>
            <div className="report-scroll">
              <table>
                <thead>
                  <tr>
                    {sheet.headers.map((h) => (
                      <th key={h}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {sheet.rows
                    .slice(page * pageSize, (page + 1) * pageSize)
                    .map((row, i) => (
                      <tr key={i}>
                        {row.map((v, j) => (
                          <td key={j}>
                            <bdi>{v}</bdi>
                          </td>
                        ))}
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
            {pages > 1 && (
              <div className="row">
                <button
                  disabled={!page}
                  className="ghost"
                  onClick={() => go(page - 1)}
                >
                  Previous
                </button>
                Page {numberLabel(page + 1)} of {numberLabel(pages)}
                <button
                  disabled={page + 1 === pages}
                  className="ghost"
                  onClick={() => go(page + 1)}
                >
                  Next
                </button>
              </div>
            )}
          </>
        ))}
    </>
  );
}
