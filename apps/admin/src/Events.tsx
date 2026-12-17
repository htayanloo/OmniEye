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
const date = new Intl.DateTimeFormat("fa-IR", {
  timeZone: "Asia/Tehran",
  dateStyle: "short",
  timeStyle: "medium",
});

export function Events({ viewer = false }: { viewer?: boolean } = {}) {
  const [tab, toggle] = useState(0);
  return (
    <main className="events">
      <section>
        <div className="source-picker" role="group" aria-label="نمایش تردد">
          {[
            "رویدادهای اخیر",
            "گزارش تردد",
            "برنامه شیفت‌ها",
            "گزارش شیفت",
            "تقویم و اصلاحات",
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
  const [message, notify] = useState("در حال دریافت…");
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
          notify(data.length ? "" : "هنوز رویدادی ثبت نشده است.");
        }
      } catch {
        if (!controller.signal.aborted)
          notify(
            "دریافت رویدادها انجام نشد. اطلاعات نمایش‌داده‌شده ممکن است قدیمی باشد.",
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
          ۱۰۰ رویداد اصلی دوربین
        </h2>
        <button onClick={() => refresh((n) => n + 1)}>
          <Icon name="refresh" />
          تازه‌سازی
        </button>
      </div>
      <p>
        نقش دوربین نوع رویداد را تعیین می‌کند. امتیاز شباهت احتمال صحت شناسایی
        نیست.
      </p>
      <div role="status">{message}</div>
      {rows.length > 0 && (
        <table>
          <thead>
            <tr>
              {["زمان تهران", "فرد", "دوربین", "نوع", "زون", "شباهت"].map(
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
                  <em data-role={role}>{role}</em>
                </td>
                <td>{zone || "کل تصویر"}</td>
                <td dir="ltr">{score.toFixed(3)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}
