import { useEffect, useState } from "react";
import { request } from "./api.ts";
export const roles = {
  viewer: "مشاهده‌گر",
  attendance: "مسئول تردد",
  admin: "مدیر",
};
type Role = keyof typeof roles;
export type Identity = { id: number; name: string; role: Role };
type User = [number, string, Role, boolean, number];
type Log = [number, string, number, string, string, string, number | null];
const options = Object.entries(roles).map(([key, title]) => (
  <option key={key} value={key}>
    {title}
  </option>
));
const sections: Record<string, string> = {
  users: "کاربر",
  groups: "گروه",
  people: "فرد",
  cameras: "دوربین",
  archive: "آرشیو چهره‌ها",
  adjustments: "اصلاحات",
  shifts: "شیفت",
  session: "ورود",
};
const verbs: Record<string, string> = {
  POST: "ثبت",
  PUT: "ویرایش",
  PATCH: "تغییر وضعیت",
  DELETE: "حذف یا لغو",
  GET: "مشاهده",
};
export function Accounts({ current }: { current: number }) {
  const [users, setUsers] = useState<User[]>([]);
  const [logs, setLogs] = useState<Log[]>([]);
  const [busy, setBusy] = useState(false);
  const [secret, show] = useState("");
  const [message, tell] = useState("");
  async function run(path?: string, body?: object) {
    setBusy(true);
    tell("");
    try {
      if (path) {
        const response = await request(
          path,
          path === "users" ? "POST" : "PUT",
          body,
        );
        show((await response.json()) ?? "");
        tell("تغییرات ذخیره شد.");
      }
      const [list, history] = await Promise.all(
        ["users", "activity"].map(async (p) => (await request(p)).json()),
      );
      setUsers(list);
      setLogs(history);
    } catch (e) {
      tell(e instanceof Error ? e.message : "خطای ارتباط");
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    void run();
  }, []);
  return (
    <main className="events accounts">
      <section>
        <div className="row">
          <h2>مدیریت کاربران</h2>
          <button disabled={busy} onClick={() => void run()}>
            تازه‌سازی
          </button>
        </div>
        <p>
          مشاهده‌گر به رویدادها و گزارش‌ها دسترسی دارد. مسئول تردد می‌تواند
          شیفت‌ها و تقویم را هم مدیریت و تردد را اصلاح کند. مدیر به همهٔ بخش‌ها
          دسترسی دارد.
        </p>
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault();
            const form = e.currentTarget;
            const data = new FormData(form);
            void run("users", {
              name: String(data.get("name")).trim(),
              role: data.get("role"),
            });
            form.reset();
          }}
        >
          <label>
            نام کاربر
            <input required name="name" maxLength={60} pattern=".*\S.*" />
          </label>
          <label>
            سطح دسترسی<select name="role">{options}</select>
          </label>
          <button disabled={busy || !!secret}>ایجاد کاربر</button>
        </form>
        <div role="status">{message}</div>
        {secret && (
          <div className="personal-key">
            کلید فقط همین بار نمایش داده می‌شود. آن را برای کاربر کپی کنید.
            <input
              aria-label="کلید جدید"
              dir="ltr"
              readOnly
              value={secret}
              onFocus={(e) => e.target.select()}
            />
            <button onClick={() => show("")}>کلید را برداشتم</button>
          </div>
        )}
        <table>
          <thead>
            <tr>
              <th>شناسه</th>
              <th>نام</th>
              <th>نقش</th>
              <th>وضعیت</th>
              <th>مدیریت</th>
            </tr>
          </thead>
          <tbody>
            {users.map(([id, name, role, enabled, rev]) => {
              const update = (next: Role, active: boolean, rotate = false) => {
                if (
                  confirm(
                    "تغییر حساب «" +
                      name +
                      "» نشست‌های قبلی را باطل می‌کند." +
                      (rotate ? " کلید قبلی نیز باطل می‌شود." : "") +
                      " ادامه می‌دهید؟",
                  )
                )
                  void run("users/" + id + "/" + rev, {
                    role: next,
                    enabled: active,
                    rotate,
                  });
              };
              const disabled = busy || !!secret || current === id;
              return (
                <tr key={id}>
                  <td>{id}</td>
                  <td>{name}</td>
                  <td>
                    <select
                      disabled={disabled}
                      aria-label={"نقش " + name}
                      value={role}
                      onChange={(e) => update(e.target.value as Role, enabled)}
                    >
                      {options}
                    </select>
                  </td>
                  <td>{enabled ? "فعال" : "غیرفعال"}</td>
                  <td>
                    {id === current ? (
                      "حساب شما"
                    ) : (
                      <>
                        <button
                          disabled={disabled}
                          onClick={() => update(role, !enabled)}
                        >
                          {enabled ? "غیرفعال‌سازی" : "فعال‌سازی"}
                        </button>{" "}
                        <button
                          disabled={disabled}
                          onClick={() => update(role, enabled, true)}
                        >
                          کلید جدید
                        </button>
                      </>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {!busy && !users.length && <p>هنوز حسابی در فهرست نیست.</p>}
        <h2>۱۰۰ فعالیت اخیر</h2>
        <table>
          <thead>
            <tr>
              <th>زمان تهران</th>
              <th>کاربر</th>
              <th>فعالیت</th>
              <th>مسیر</th>
              <th>نتیجه</th>
            </tr>
          </thead>
          <tbody>
            {logs.map(([id, time, actor, name, method, path, status]) => (
              <tr key={id}>
                <td dir="ltr">{time}</td>
                <td>
                  {name} ({actor})
                </td>
                <td>
                  {verbs[method]} {sections[path.split("/")[2]] ?? ""}
                </td>
                <td dir="ltr">{path}</td>
                <td>
                  {status === null
                    ? "نامشخص"
                    : status < 300
                      ? "موفق"
                      : "خطا " + status}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </main>
  );
}
