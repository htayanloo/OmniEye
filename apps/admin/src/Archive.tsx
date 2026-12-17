import { useEffect, useRef, useState } from "react";
import { request, type FaceTest } from "./api.ts";
import { today } from "./report.ts";
type Face = FaceTest["faces"][number] & { portrait: string };
type Frame = [number, string, string, Face[]];
const initial = () => ({
  start: today(),
  end: today(),
  camera: "",
  person: "",
  status: "all",
});
export function Archive({ enroll }: { enroll: (photo: string) => void }) {
  const [filters, set] = useState(initial);
  const [active, apply] = useState(initial);
  const [rows, show] = useState<Frame[]>([]);
  const [days, edit] = useState(7);
  const [saved, policy] = useState<number>();
  const [busy, wait] = useState(true);
  const [msg, tell] = useState("");
  const [full, view] = useState<{ src: string; row: Frame; face: Face }>();
  const dialog = useRef<HTMLDialogElement>(null);
  async function run(fn: () => Promise<void>) {
    wait(true);
    tell("");
    try {
      await fn();
    } catch (e) {
      tell(e instanceof Error ? e.message : "خطا در دریافت آرشیو");
    } finally {
      wait(false);
    }
  }
  async function load(more = false) {
    const query = more ? active : filters;
    const list: Frame[] = await (
      await request("archive", "POST", {
        ...query,
        before: more ? rows.at(-1)?.[0] : null,
      })
    ).json();
    apply(query);
    show(more ? [...rows, ...list] : list);
    setMore(list.length === 25);
  }
  const [hasMore, setMore] = useState(false);
  useEffect(() => {
    void run(async () => {
      const n = await (await request("archive/policy")).json();
      edit(n);
      policy(n);
      await load();
    });
  }, []);
  return (
    <main className="events archive">
      <section>
        <div className="row">
          <h2>جست‌وجوی تصاویر</h2>
          <form
            className="row"
            onSubmit={(e) => {
              e.preventDefault();
              if (
                saved &&
                days < saved &&
                !confirm(
                  "تصاویر قدیمی‌تر از " +
                    days +
                    " روز برای همیشه حذف می‌شوند. ادامه می‌دهید؟",
                )
              )
                return;
              void run(async () => {
                await request("archive/policy", "PUT", days);
                policy(days);
                show([]);
                await load();
                tell("مدت نگهداری ذخیره شد.");
              });
            }}
          >
            <label>
              نگهداری (روز)
              <input
                type="number"
                min={1}
                max={365}
                value={days || ""}
                required
                onChange={(e) => edit(+e.target.value)}
              />
            </label>
            <button disabled={busy || !saved || saved === days}>ذخیره</button>
          </form>
        </div>
        <form
          className="row archive-search"
          onSubmit={(e) => {
            e.preventDefault();
            void run(() => load());
          }}
        >
          {(["start", "end", "camera", "person"] as const).map((field, i) => (
            <label key={field}>
              {["از تاریخ", "تا تاریخ", "دوربین", "فرد"][i]}
              <input
                type={i < 2 ? "date" : "search"}
                placeholder={i >= 2 ? "نام یا شناسه" : undefined}
                required={i < 2}
                value={filters[field]}
                onChange={(e) => set({ ...filters, [field]: e.target.value })}
              />
            </label>
          ))}
          <label>
            وضعیت
            <select
              value={filters.status}
              onChange={(e) => set({ ...filters, status: e.target.value })}
            >
              <option value="all">همه</option>
              <option value="known">شناسایی‌شده</option>
              <option value="unknown">بدون تطبیق</option>
            </select>
          </label>
          <button disabled={busy || filters.start > filters.end}>
            جست‌وجو
          </button>
        </form>
        <p>زمان‌ها به وقت تهران هستند. برای دیدن تصویر کامل روی چهره بزنید.</p>
        <div role="status">
          {filters.start > filters.end
            ? "تاریخ پایان پیش از شروع است."
            : busy
              ? "در حال دریافت…"
              : msg || (!rows.length ? "تصویری در این بازه پیدا نشد." : "")}
        </div>
        <div className="archive-grid">
          {rows.flatMap((row) =>
            row[3].map((face, i) => (
              <button
                className="ghost"
                key={row[0] + "-" + i}
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    const src = await (
                      await request("archive/" + row[0])
                    ).json();
                    view({ src, row, face });
                    dialog.current?.showModal();
                  })
                }
              >
                <img loading="lazy" src={face.portrait} alt="" />
                <strong className="match-state" data-known={face.id !== null}>
                  {face.name ?? "ناشناس"}
                </strong>
                <span>{row[2]}</span>
                <time dir="ltr">{row[1]}</time>
              </button>
            )),
          )}
        </div>
        {hasMore && (
          <button disabled={busy} onClick={() => void run(() => load(true))}>
            نمایش موارد قدیمی‌تر
          </button>
        )}
        <dialog
          ref={dialog}
          className="archive-full"
          onClose={() => view(undefined)}
        >
          {full && (
            <>
              <div className="row">
                <h2>
                  {full.face.name ?? "ناشناس"} · {full.row[2]}
                </h2>
                <button
                  className="ghost"
                  onClick={() => dialog.current?.close()}
                >
                  بستن
                </button>
              </div>
              <div className="archive-image">
                <img src={full.src} alt="تصویر کامل دوربین" />
                <div
                  className="monitor-box"
                  data-known={full.face.id !== null}
                  style={{
                    left: full.face.x * 100 + "%",
                    top: full.face.y * 100 + "%",
                    width: full.face.width * 100 + "%",
                    height: full.face.height * 100 + "%",
                  }}
                />
              </div>
              <div className="row">
                <time dir="ltr">{full.row[1]}</time>
                {full.face.id === null && (
                  <button onClick={() => enroll(full.face.portrait)}>
                    افزودن به افراد
                  </button>
                )}
                <button
                  className="ghost"
                  onClick={() => {
                    if (
                      confirm("تصویر کامل و همهٔ چهره‌های این فریم حذف شوند؟")
                    ) {
                      dialog.current?.close();
                      void run(async () => {
                        await request("archive/" + full.row[0], "DELETE");
                        show(rows.filter((r) => r[0] !== full.row[0]));
                      });
                    }
                  }}
                >
                  حذف فریم
                </button>
              </div>
            </>
          )}
        </dialog>
      </section>
    </main>
  );
}
