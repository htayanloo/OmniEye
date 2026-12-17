import { useEffect, useState } from "react";
import { ApiError, request } from "./api.ts";
import { persianDate, today } from "./report.ts";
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
  persianDate(time.slice(0, 10)) + " " + time.slice(11);
function explanation(e: unknown) {
  if (e instanceof ApiError && e.status === 413)
    return "تعداد ردیف‌ها بیشتر از ۲۰۰۰ است. بازه یا فهرست افراد را محدود کنید.";
  if (e instanceof ApiError && e.status === 400)
    return "اطلاعات و بازه حداکثر ۳۶۶ روزه را بررسی کنید.";
  return e instanceof Error ? e.message : "درخواست انجام نشد.";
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
        if (!ctrl.signal.aborted) notify("فهرست افراد بارگذاری نشد.");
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
            "این تغییر لغو شود؟ گزارش‌ها دوباره با اطلاعات قبلی محاسبه می‌شوند.",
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
            `${kinds[kind]} از ${persianDate(start)} تا ${persianDate(until)} ثبت شود؟`,
          )
        )
          return;
        wait(true);
        await request("adjustments", "POST", body);
        describe("");
        pick("");
        clock("");
      }
      notify(id ? "تغییر لغو شد." : "تغییر ثبت شد.");
      refresh((v) => v + 1);
    } catch (e) {
      notify(explanation(e));
    } finally {
      wait(false);
    }
  }
  return (
    <fieldset className="adjustments" disabled={busy}>
      <h2>تقویم و اصلاح تردد</h2>
      <form
        onChange={() => notify("")}
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <div className="shift-fields">
          <label>
            نوع تغییر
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
            {calendar ? "از تاریخ" : "تاریخ رویداد"}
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
            <bdi>{persianDate(start)}</bdi>
          </label>
          {calendar && (
            <label>
              تا تاریخ
              <input
                type="date"
                required
                min={start}
                value={end}
                onChange={(e) => to(e.target.value)}
              />
              <bdi>{persianDate(end)}</bdi>
            </label>
          )}
          {kind !== "holiday" && (
            <label>
              فرد
              <select
                required
                value={person}
                onChange={(e) => select(e.target.value)}
              >
                <option value="">انتخاب فرد</option>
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
              رویداد اصلی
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
                <option value="">انتخاب رویداد</option>
                {history?.originals.map(([id, at, type, camera, used]) => (
                  <option disabled={used} key={id} value={id}>
                    {at} · {type} · {camera} · #{id}
                    {used ? " (اصلاح‌شده)" : ""}
                  </option>
                ))}
              </select>
              {person &&
                history &&
                !history.originals.length &&
                "در این روز رویداد دوربین وجود ندارد."}
            </label>
          )}
          {needsTime(kind) && (
            <>
              <label>
                ساعت تهران
                <input
                  type="time"
                  step="1"
                  required
                  value={time}
                  onChange={(e) => clock(e.target.value)}
                />
              </label>
              <label>
                نوع تردد
                <select value={role} onChange={(e) => setRole(e.target.value)}>
                  {["ورود", "خروج", "حضور"].map((r) => (
                    <option key={r}>{r}</option>
                  ))}
                </select>
              </label>
            </>
          )}
          <label>
            {kind === "holiday" ? "عنوان تعطیلی" : "دلیل ثبت"}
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
            ? "تغییر برای کل روز شروع شیفت اعمال می‌شود. تعطیلی برای همه است و مرخصی یا مأموریت فرد اولویت دارد."
            : "رویداد اصلی دوربین حفظ می‌شود. برای تغییر مجدد، ابتدا اصلاح قبلی را لغو کنید."}
        </p>
        <div className="row">
          <button>ثبت تغییر</button>
          <span role="status">{message}</span>
        </div>
      </form>
      <div className="row">
        <h3>سوابق تاریخ و فرد انتخابی</h3>
        <button className="ghost" onClick={() => refresh((v) => v + 1)}>
          تازه‌سازی
        </button>
      </div>
      <p>
        با انتخاب نکردن فرد، سوابق همه نمایش داده می‌شود. لغو هر ردیف فقط همان
        روز را تغییر می‌دهد.
      </p>
      {error && <p role="alert">{error}</p>}
      {history &&
        (!history.changes.length ? (
          <p>تغییری ثبت نشده است.</p>
        ) : (
          <div className="report-scroll">
            <table>
              <thead>
                <tr>
                  {[
                    "تاریخ",
                    "فرد",
                    "نوع",
                    "رویداد اصلی",
                    "تردد دستی",
                    "دلیل",
                    "زمان ثبت",
                    "وضعیت",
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
                        <td>{persianDate(date)}</td>
                        <td>{pid ? name + " · #" + pid : "همه"}</td>
                        <td>{kinds[type]}</td>
                        <td>
                          {old
                            ? old[1] + " · " + old[2] + " · " + old[3]
                            : original
                              ? "#" + original
                              : "—"}
                        </td>
                        <td>{r ? r + " · " + t : "—"}</td>
                        <td>{note}</td>
                        <td>
                          <bdi>{stamp(created)}</bdi>
                        </td>
                        <td>
                          {revoked ? (
                            "لغو شده · " + stamp(revoked)
                          ) : (
                            <button
                              className="ghost"
                              onClick={() => submit(id)}
                            >
                              لغو تغییر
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
