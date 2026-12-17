import { useEffect, useRef, useState } from "react";
import { request } from "./api.ts";
import { notices } from "./alertModel.ts";
const date = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Tehran",
  dateStyle: "short",
  timeStyle: "medium",
});
export function Alerts({ user }: { user: number }) {
  const storage = "omnieye.read." + user;
  const dialog = useRef<HTMLDialogElement>(null);
  const [data, setData] = useState<ReturnType<typeof notices>>();
  const previous = useRef<Set<string> | null>(null);
  const [toast, announce] = useState("");
  useEffect(() => {
    if (!data) return;
    const prior = previous.current;
    previous.current = new Set(data.items.map((x) => x.key));
    const added = prior ? data.items.filter((x) => !prior.has(x.key)) : [];
    if (!added.length || dialog.current?.open) return;
    announce(
      added.length === 1
        ? added[0].title
        : added.length.toLocaleString("en-US") + " new alerts",
    );
    const timer = window.setTimeout(() => announce(""), 8000);
    return () => {
      clearTimeout(timer);
      announce("");
    };
  }, [data]);
  const [error, fail] = useState(false);
  const [refresh, reload] = useState(0);
  const [seen, mark] = useState<Set<string>>(() => {
    try {
      return new Set(JSON.parse(localStorage.getItem(storage) ?? "[]"));
    } catch {
      return new Set();
    }
  });
  const [filter, pick] = useState("all");
  const [warning, warn] = useState(false);
  useEffect(() => {
    const ctrl = new AbortController();
    let timer: number;
    async function poll() {
      try {
        const result = notices(
          await (await request("alerts", "GET", undefined, ctrl.signal)).json(),
        );
        if (!ctrl.signal.aborted) {
          setData(result);
          fail(false);
        }
      } catch {
        if (!ctrl.signal.aborted) fail(true);
      } finally {
        if (!ctrl.signal.aborted) timer = window.setTimeout(poll, 30000);
      }
    }
    void poll();
    return () => {
      ctrl.abort();
      clearTimeout(timer);
    };
  }, [refresh]);
  const items = data?.items ?? [];
  const unread = items.filter((x) => !seen.has(x.key)).length;
  const visible = items.filter(
    (x) =>
      filter === "all" ||
      (filter === "unread" ? !seen.has(x.key) : x.kind === filter),
  );
  function read(keys: string[]) {
    const next = new Set(
      items
        .filter((x) => seen.has(x.key) || keys.includes(x.key))
        .map((x) => x.key),
    );
    mark(next);
    try {
      localStorage.setItem(storage, JSON.stringify([...next]));
    } catch {
      warn(true);
    }
  }
  return (
    <>
      <button
        className="ghost bell"
        aria-label={"Alerts, " + unread + " unread"}
        title="Alerts"
        onClick={() => {
          dialog.current?.showModal();
          reload((n) => n + 1);
        }}
      >
        <svg
          className="icon"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          aria-hidden="true"
        >
          <path d="M5 10a7 7 0 0 1 14 0v4l2 4H3l2-4zM10 21h4" />
        </svg>

        <span aria-live="polite">
          {unread > 0 && (
            <b className="alert-count">{unread.toLocaleString("en-US")}</b>
          )}
          {(error || !!data?.stale.length) && " ⚠"}
        </span>
      </button>
      {toast && (
        <button
          className="alert-toast"
          aria-live="polite"
          onClick={() => {
            announce("");
            dialog.current?.showModal();
          }}
        >
          {toast} · View
        </button>
      )}
      <dialog className="alert-panel" ref={dialog} aria-label="Alert center">
        <div className="row">
          <h2>Alert center</h2>
          <button onClick={() => dialog.current?.close()}>Close</button>
        </div>
        <p>Shifts for today and the past two days · Updates every 30 seconds</p>
        {error && (
          <p role="alert">
            Could not load alerts. Information may be out of date.
          </p>
        )}
        {warning && <p>Read status resets when you close the page.</p>}
        {!!data?.stale.length && (
          <p role="status">
            For {data.stale.join(", ")} no recent monitoring results are available. Check{" "}
            <bdi>./omni monitor</bdi> and the connection.
          </p>
        )}
        {data?.hasCameras && (
          <p>Scene alerts show the last 200 changes in 24 hours. Positions are measured
            from the left and top of the image.</p>
        )}
        {data?.limited && <p>Only the last 500 shift alerts are shown.</p>}
        <div className="row">
          <select
            aria-label="Filter alerts"
            value={filter}
            onChange={(e) => pick(e.target.value)}
          >
            <option value="all">All</option>
            <option value="unread">Unread</option>
            <option value="late">Late arrival</option>
            <option value="absent">Possible absence</option>
            {data?.hasCameras && (
              <>
                <option value="person">People detected</option>
                <option value="object">Object changes</option>
                <option value="offline">Feed offline</option>
                <option value="unknown">Unmatched</option>
              </>
            )}
          </select>
          <button
            disabled={!visible.some((x) => !seen.has(x.key))}
            onClick={() => read(visible.map((x) => x.key))}
          >
            Mark as read ({visible.length.toLocaleString("en-US")})
          </button>
        </div>
        {!data && !error && <p>Checking…</p>}
        {data && !visible.length && <p>No alerts here.</p>}
        {visible.map((x) => (
          <article key={x.key} data-kind={x.kind} data-read={seen.has(x.key)}>
            <div>
              <strong>{x.title}</strong>
              <div>{x.detail}</div>
              <time>{date.format(x.time)}</time>
            </div>
            {!seen.has(x.key) && (
              <button onClick={() => read([x.key])}>Mark as read</button>
            )}
          </article>
        ))}
      </dialog>
    </>
  );
}
