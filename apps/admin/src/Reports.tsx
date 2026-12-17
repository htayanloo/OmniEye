import { shiftReport } from "./shifts.ts";
import { useEffect, useState } from "react";
import { ApiError, request } from "./api.ts";
import { duration, persianDate, summarize, today } from "./report.ts";
import { workbook } from "./workbook.ts";

type Directory = {
  groups: [number, number, string][];
  people: [number, number, string, number | null, number][];
};
const fa = (n: number) => n.toLocaleString("fa-IR");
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
        if (!ctrl.signal.aborted) warn("فهرست افراد دریافت نشد.");
      });
    return () => ctrl.abort();
  }, []);
  async function load() {
    setReport(undefined);
    warn("");
    if (!start || !end || end < start) return warn("بازه تاریخ را بررسی کنید.");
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
          ? "بیش از ۲۰ هزار ردیف پیدا شد. بازه را کوتاه‌تر یا فرد و گروه را مشخص کنید."
          : "گزارش دریافت نشد. تاریخ‌ها و ارتباط سرور را بررسی کنید.",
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
            از تاریخ
            <input
              type="date"
              dir="ltr"
              required
              value={start}
              onChange={(e) => setStart(e.target.value)}
            />
            <bdi>{persianDate(start)}</bdi>
          </label>
          <label>
            تا تاریخ
            <input
              type="date"
              dir="ltr"
              required
              value={end}
              onChange={(e) => setEnd(e.target.value)}
            />
            <bdi>{persianDate(end)}</bdi>
          </label>
          <label>
            گروه
            <select
              value={group}
              onChange={(e) => {
                setGroup(e.target.value);
                setPerson("");
              }}
            >
              <option value="">همه گروه‌ها</option>
              {directory.groups.map(([id, , name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <label>
            فرد
            <select value={person} onChange={(e) => setPerson(e.target.value)}>
              <option value="">همه افراد</option>
              {directory.people
                .filter((p) => !group || p[3] === Number(group))
                .map(([id, , name]) => (
                  <option key={id} value={id}>
                    {name} · #{id}
                  </option>
                ))}
            </select>
          </label>
          <button>{busy ? "در حال دریافت…" : "نمایش گزارش"}</button>
        </fieldset>
      </form>
      {shifts ? (
        <p>
          تاریخ شروع شیفت به وقت تهران ملاک است. تا دو ساعت پیش و پس از شیفت
          بررسی می‌شود. در فاصله کوتاه، مرز دو شیفت وسط فاصله است. تأخیر پس از
          مهلت ورود و اضافه‌کاری از حضور ثبت‌شده بیرون ساعت شیفت محاسبه می‌شود.
          زمان‌های ناقص در جمع نیستند. غیبت احتمالی را با سوابق دوربین بررسی
          کنید. شیفت‌های مرخصی، مأموریت و تعطیل در جمع کارکرد و غیبت وارد
          نمی‌شوند.
        </p>
      ) : (
        <p>
          بازه شامل هر دو روز به وقت تهران است. گروه فعلی فرد ملاک است. فقط
          فاصله بین ورود و خروج کامل در همان روز به مدت حضور اضافه می‌شود.
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      {report &&
        sheet &&
        (sheet.rows.length === 0 ? (
          <div role="status">موردی برای این فیلترها پیدا نشد.</div>
        ) : (
          <>
            <div className="report-totals">
              <div>
                افراد<strong>{fa(report.people)}</strong>
              </div>
              <div>
                {shifts ? "شیفت‌های افراد" : "رویدادها"}
                <strong>{fa(report.details.rows.length)}</strong>
              </div>
              <div>
                مجموع نفرساعت
                <strong dir="ltr">{duration(report.elapsed)}</strong>
              </div>
              <div>
                {shifts ? "شیفت‌های نیازمند بررسی" : "روزهای نیازمند بررسی"}
                <strong>{fa(report.review)}</strong>
              </div>
              {"absent" in report && (
                <>
                  <div>
                    غیبت احتمالی<strong>{fa(report.absent)}</strong>
                  </div>
                  <div>
                    مرخصی<strong>{fa(report.exceptions.leave)}</strong>
                  </div>
                  <div>
                    مأموریت<strong>{fa(report.exceptions.mission)}</strong>
                  </div>
                  <div>
                    تعطیل رسمی<strong>{fa(report.exceptions.holiday)}</strong>
                  </div>
                  <div>
                    تأخیر<strong dir="ltr">{duration(report.late)}</strong>
                  </div>
                  <div>
                    تعجیل<strong dir="ltr">{duration(report.early)}</strong>
                  </div>
                  <div>
                    اضافه‌کاری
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
              <button onClick={download}>دریافت Excel</button>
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
                  قبلی
                </button>
                صفحه {fa(page + 1)} از {fa(pages)}
                <button
                  disabled={page + 1 === pages}
                  className="ghost"
                  onClick={() => go(page + 1)}
                >
                  بعدی
                </button>
              </div>
            )}
          </>
        ))}
    </>
  );
}
