import { useEffect, useRef, useState } from "react";
import { request } from "./api.ts";
import { notices } from "./alertModel.ts";
const date = new Intl.DateTimeFormat("fa-IR", {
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
        : added.length.toLocaleString("fa-IR") + " هشدار جدید",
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
        aria-label={"هشدارها، " + unread + " خوانده‌نشده"}
        title="هشدارها"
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
            <b className="alert-count">{unread.toLocaleString("fa-IR")}</b>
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
          {toast} · مشاهده
        </button>
      )}
      <dialog className="alert-panel" ref={dialog} aria-label="مرکز هشدارها">
        <div className="row">
          <h2>مرکز هشدارها</h2>
          <button onClick={() => dialog.current?.close()}>بستن</button>
        </div>
        <p>شیفت‌های امروز و دو روز قبل · به‌روزرسانی هر ۳۰ ثانیه</p>
        {error && (
          <p role="alert">
            دریافت هشدارها ناموفق بود. اطلاعات ممکن است قدیمی باشد.
          </p>
        )}
        {warning && <p>وضعیت خواندن فقط تا بسته شدن صفحه حفظ می‌شود.</p>}
        {!!data?.stale.length && (
          <p role="status">
            برای {data.stale.join("، ")} نتیجهٔ پایش تازه نداریم. اجرای{" "}
            <bdi>./omni monitor</bdi> و اتصال را بررسی کنید.
          </p>
        )}
        {data?.limited && <p>فقط ۵۰۰ هشدار اخیر شیفت نمایش داده می‌شود.</p>}
        <div className="row">
          <select
            aria-label="فیلتر هشدارها"
            value={filter}
            onChange={(e) => pick(e.target.value)}
          >
            <option value="all">همه</option>
            <option value="unread">خوانده‌نشده</option>
            <option value="late">تأخیر</option>
            <option value="absent">غیبت احتمالی</option>
            {data?.hasCameras && (
              <>
                <option value="offline">قطع تصویر</option>
                <option value="unknown">بدون تطبیق</option>
              </>
            )}
          </select>
          <button
            disabled={!visible.some((x) => !seen.has(x.key))}
            onClick={() => read(visible.map((x) => x.key))}
          >
            خواندم ({visible.length.toLocaleString("fa-IR")})
          </button>
        </div>
        {!data && !error && <p>در حال بررسی…</p>}
        {data && !visible.length && <p>هشداری در این فهرست نیست.</p>}
        {visible.map((x) => (
          <article key={x.key} data-kind={x.kind} data-read={seen.has(x.key)}>
            <div>
              <strong>{x.title}</strong>
              <div>{x.detail}</div>
              <time>{date.format(x.time)}</time>
            </div>
            {!seen.has(x.key) && (
              <button onClick={() => read([x.key])}>خواندم</button>
            )}
          </article>
        ))}
      </dialog>
    </>
  );
}
