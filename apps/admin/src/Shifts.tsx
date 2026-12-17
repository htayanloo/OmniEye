import { useEffect, useState } from "react";
import { ApiError, request } from "./api.ts";
import { today, persianDate } from "./report.ts";
import { clock, minutes, weekdays } from "./shifts.ts";

type Plan = [
  id: number,
  revision: number,
  name: string,
  start: string,
  end: string,
  days: number[],
  from: number,
  to: number,
  grace: number,
  members: number[],
];
type Directory = {
  groups: [number, number, string][];
  people: [number, number, string, number | null, number][];
};
const blank = () => ({
  name: "",
  start: today(),
  end: today(),
  weekdays: [6, 0, 1, 2, 3, 4],
  from: "08:00",
  to: "16:00",
  grace: 0,
  members: [] as number[],
});
const toggle = (ids: number[], id: number) =>
  ids.includes(id) ? ids.filter((i) => i !== id) : [...ids, id];

export function Shifts() {
  const [plans, setPlans] = useState<Plan[]>([]);
  const [data, setData] = useState<Directory>({ people: [], groups: [] });
  const [edit, select] = useState<Plan>();
  const [draft, set] = useState(blank);
  const [group, filter] = useState("");
  const [busy, wait] = useState(true);
  const [message, notify] = useState("");
  const people = data.people.filter((p) => !group || p[3] === Number(group));
  async function refresh() {
    const [directory, all] = await Promise.all(
      ["directory", "shifts"].map(async (path) => (await request(path)).json()),
    );
    setPlans(all);
    setData(directory);
  }
  useEffect(() => {
    refresh()
      .catch(() => notify("فهرست شیفت‌ها دریافت نشد."))
      .finally(() => wait(false));
  }, []);
  function open(plan?: Plan) {
    select(plan);
    filter("");
    notify("");
    set(
      plan
        ? {
            name: plan[2],
            start: plan[3],
            end: plan[4],
            weekdays: plan[5],
            from: clock(plan[6]),
            to: clock(plan[7]),
            grace: plan[8],
            members: plan[9],
          }
        : blank(),
    );
  }
  async function save(remove = false) {
    const start_min = minutes(draft.from),
      end_min = minutes(draft.to);
    if (
      !remove &&
      (!draft.name.trim() ||
        draft.end < draft.start ||
        !draft.members.length ||
        !draft.weekdays.length ||
        start_min === end_min ||
        draft.grace >= (end_min - start_min + 1440) % 1440)
    )
      return notify(
        "نام، تاریخ، ساعات، مهلت ورود، روزها و اعضای شیفت را بررسی کنید.",
      );
    if (
      edit &&
      !confirm(
        remove
          ? "برنامه و گزارش شیفت آن حذف شود؟ رویدادهای اصلی باقی می‌مانند."
          : "ویرایش، گزارش این برنامه را برای روزهای گذشته هم تغییر می‌دهد. ذخیره شود؟",
      )
    )
      return;
    wait(true);
    notify("");
    try {
      await request(
        edit ? `shifts/${edit[0]}/${edit[1]}` : "shifts",
        remove ? "DELETE" : edit ? "PUT" : "POST",
        remove
          ? undefined
          : {
              name: draft.name.trim(),
              start: draft.start,
              end: draft.end,
              weekdays: draft.weekdays,
              start_min,
              end_min,
              grace: draft.grace,
              members: draft.members,
            },
      );
      open();
      await refresh();
      notify(remove ? "شیفت حذف شد." : "برنامه ذخیره شد.");
    } catch (e) {
      notify(
        e instanceof ApiError && e.status === 400
          ? "تاریخ، روزهای کاری و ساعات انتخابی هم‌خوانی ندارند."
          : e instanceof ApiError && e.status === 413
            ? "بازه را به حداکثر ۳۶۶ روز کاهش دهید یا تعداد اعضا را کمتر کنید."
            : e instanceof Error
              ? e.message
              : "خطا در ذخیره",
      );
    } finally {
      wait(false);
    }
  }
  return (
    <fieldset disabled={busy} className="shifts">
      <div className="row">
        <h2>{edit ? "ویرایش شیفت" : "شیفت جدید"}</h2>
        <button className="ghost" onClick={() => open()}>
          برنامه جدید
        </button>
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <div className="shift-fields">
          <label>
            نام شیفت
            <input
              required
              maxLength={80}
              value={draft.name}
              onChange={(e) => set({ ...draft, name: e.target.value })}
            />
          </label>
          <label>
            از تاریخ
            <input
              type="date"
              required
              value={draft.start}
              onChange={(e) => set({ ...draft, start: e.target.value })}
            />
            <bdi>{persianDate(draft.start)}</bdi>
          </label>
          <label>
            تا تاریخ
            <input
              type="date"
              required
              value={draft.end}
              onChange={(e) => set({ ...draft, end: e.target.value })}
            />
            <bdi>{persianDate(draft.end)}</bdi>
          </label>
          <label>
            شروع
            <input
              type="time"
              required
              value={draft.from}
              onChange={(e) => set({ ...draft, from: e.target.value })}
            />
          </label>
          <label>
            پایان {draft.to < draft.from ? "روز بعد" : ""}
            <input
              type="time"
              required
              value={draft.to}
              onChange={(e) => set({ ...draft, to: e.target.value })}
            />
          </label>
          <label>
            مهلت ورود به دقیقه
            <input
              type="number"
              min={0}
              required
              value={draft.grace}
              onChange={(e) => set({ ...draft, grace: Number(e.target.value) })}
            />
          </label>
        </div>
        <h3>روزهای شروع شیفت</h3>
        <div className="row">
          {[6, 0, 1, 2, 3, 4, 5].map((d) => (
            <button
              type="button"
              className={draft.weekdays.includes(d) ? "active" : "ghost"}
              aria-pressed={draft.weekdays.includes(d)}
              key={d}
              onClick={() =>
                set({ ...draft, weekdays: toggle(draft.weekdays, d) })
              }
            >
              {weekdays[d]}
            </button>
          ))}
        </div>
        <h3>اعضا · {draft.members.length.toLocaleString("fa-IR")} نفر</h3>
        <div className="row">
          <select
            aria-label="فیلتر اعضا براساس گروه"
            value={group}
            onChange={(e) => filter(e.target.value)}
          >
            <option value="">همه گروه‌ها</option>
            {data.groups.map((g) => (
              <option key={g[0]} value={g[0]}>
                {g[2]}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="ghost"
            onClick={() =>
              set({
                ...draft,
                members: [
                  ...new Set([...draft.members, ...people.map((p) => p[0])]),
                ],
              })
            }
          >
            انتخاب فهرست فعلی
          </button>
          <button
            type="button"
            className="ghost"
            onClick={() => set({ ...draft, members: [] })}
          >
            پاک کردن همه انتخاب‌ها
          </button>
        </div>
        <div className="shift-people">
          {people.map((p) => (
            <label key={p[0]}>
              <input
                type="checkbox"
                checked={draft.members.includes(p[0])}
                onChange={() =>
                  set({ ...draft, members: toggle(draft.members, p[0]) })
                }
              />
              {p[2]} · #{p[0]}
            </label>
          ))}
        </div>
        <p>
          هر نفر در یک روز فقط یک شیفت شروع می‌کند. تغییر گروه افراد، اعضای
          ذخیره‌شده را تغییر نمی‌دهد.
        </p>
        <footer>
          <button>ذخیره شیفت</button>
          {edit && (
            <button type="button" className="ghost" onClick={() => save(true)}>
              حذف شیفت
            </button>
          )}
          <span role="alert">{message}</span>
        </footer>
      </form>
      <h3>برنامه‌های ثبت‌شده</h3>
      {plans.map((p) => (
        <div key={p[0]} className="row plan">
          <strong>{p[2]}</strong>
          <bdi>{persianDate(p[3])}</bdi> تا <bdi>{persianDate(p[4])}</bdi>
          <span>
            {clock(p[6])} تا {clock(p[7])}
            {p[7] < p[6] ? " روز بعد" : ""}
          </span>
          <span>{p[9].length} نفر</span>
          <button className="ghost" onClick={() => open(p)}>
            ویرایش
          </button>
        </div>
      ))}
    </fieldset>
  );
}
