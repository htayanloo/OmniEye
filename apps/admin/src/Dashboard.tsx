import { useEffect, useMemo, useRef, useState } from "react";
import { FaceRail } from "./FaceRail.tsx";
import { request, type FaceTest } from "./api.ts";
import { Icon } from "./Icon.tsx";
import { follow } from "./feed.ts";
import {
  cameraPage,
  sightings,
  recentFaces,
  type Sighting,
  cycleMatches,
  faceSummary,
  type DashboardData,
  type LiveCamera,
} from "./dashboardModel.ts";

const fa = (n: number) => n.toLocaleString("fa-IR");
const time = () => new Date().toLocaleTimeString("fa-IR");
type Update = { url?: string; time?: string; error?: string; fps?: number };
type Match = { text: string; time: string; at: number; result?: FaceTest };
function LiveImage({
  name,
  url,
  result,
}: {
  name: string;
  url: string;
  result?: FaceTest;
}) {
  const [size, measure] = useState("");
  const [ratio, resize] = useState(16 / 9);
  return (
    <div
      className="live-plane"
      style={{
        width: "min(100cqw, " + ratio * 100 + "cqh)",
        aspectRatio: String(ratio),
      }}
    >
      <img
        src={url}
        alt={name}
        onLoad={({ currentTarget: img }) => {
          resize(img.naturalWidth / img.naturalHeight);
          measure(img.naturalWidth + "×" + img.naturalHeight);
        }}
      />
      {size && (
        <a
          className="live-resolution"
          dir="ltr"
          href={url}
          download={name + ".jpg"}
          title="دانلود عکس با وضوح اصلی"
          aria-label={"دانلود تصویر " + name + " " + size}
        >
          {size} ↓
        </a>
      )}
      {result?.faces.map((face, i) => (
        <div
          key={i}
          className="monitor-box"
          data-known={face.id !== null}
          style={{
            left: face.x * 100 + "%",
            top: face.y * 100 + "%",
            width: face.width * 100 + "%",
            height: face.height * 100 + "%",
          }}
        >
          <b
            style={{
              insetInlineStart: face.x > 0.5 ? 0 : "auto",
              insetInlineEnd: face.x > 0.5 ? "auto" : 0,
              top: face.y < 0.15 ? "0" : "auto",
              bottom: face.y < 0.15 ? "auto" : "100%",
            }}
          >
            {face.name ?? (result.gallery ? "ناشناس" : "بدون مرجع")}
          </b>
        </div>
      ))}
    </div>
  );
}
function Expand({ name }: { name: string }) {
  const [expanded, set] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const tile = button.current?.closest("section");
    function sync() {
      set(document.fullscreenElement === tile);
    }
    function exit(e: KeyboardEvent) {
      if (e.key === "Escape") {
        tile?.classList.remove("expanded");
        set(false);
      }
    }
    document.addEventListener("fullscreenchange", sync);
    document.addEventListener("keydown", exit);
    return () => {
      document.removeEventListener("fullscreenchange", sync);
      document.removeEventListener("keydown", exit);
    };
  }, []);
  const title = (expanded ? "خروج از تمام‌صفحه" : "تمام‌صفحه") + " · " + name;
  return (
    <button
      ref={button}
      className="ghost expand"
      title={title}
      aria-label={title}
      onClick={async (e) => {
        const tile = e.currentTarget.closest("section")!;
        if (document.fullscreenElement) {
          await document.exitFullscreen();
          return;
        }
        if (expanded) {
          tile.classList.remove("expanded");
          set(false);
          return;
        }
        try {
          await tile.requestFullscreen();
        } catch {
          tile.classList.add("expanded");
          set(true);
        }
      }}
    >
      <Icon name={expanded ? "close" : "expand"} />
    </button>
  );
}

function Wall({
  cameras,
  recognition,
  onFaces,
}: {
  cameras: LiveCamera[];
  recognition: boolean;
  onFaces?: (batch: Sighting[]) => void;
}) {
  const [feeds, setFeeds] = useState<Record<number, Update>>({});
  const [matches, setMatches] = useState<Record<number, Match>>({});
  const latest = useRef(new Map<number, number>());
  const epoch = useRef(new Map<number, number>());
  const [now, tick] = useState(() => performance.now());
  useEffect(() => {
    const ctrl = new AbortController();
    const urls = new Map<number, string>();
    const timer = setInterval(() => tick(performance.now()), 1000);
    for (const [id, , , , stream] of cameras) {
      function forget() {
        epoch.current.set(id, (epoch.current.get(id) ?? 0) + 1);
        setMatches((old) => {
          const next = { ...old };
          delete next[id];
          return next;
        });
      }
      let start = performance.now(),
        count = 0,
        fps: number | undefined;
      function update(value: Update) {
        const old = urls.get(id);
        if (old) URL.revokeObjectURL(old);
        if (value.url) urls.set(id, value.url);
        else urls.delete(id);
        setFeeds((previous) => ({ ...previous, [id]: value }));
      }
      void follow(
        stream,
        ctrl.signal,
        (blob) => {
          const current = performance.now();
          if (current - (latest.current.get(id) ?? current) >= 3000) forget();
          latest.current.set(id, current);
          count++;
          if (current - start >= 1000) {
            fps = (count * 1000) / (current - start);
            count = 0;
            start = current;
          }
          update({ url: URL.createObjectURL(blob), time: time(), fps });
        },
        (message, seconds) => {
          forget();
          latest.current.delete(id);
          count = 0;
          start = performance.now();
          fps = undefined;
          update({
            error:
              message +
              (seconds ? " تلاش دوباره تا " + fa(seconds) + " ثانیه دیگر" : ""),
          });
        },
      );
    }
    return () => {
      ctrl.abort();
      clearInterval(timer);
      latest.current.clear();
      urls.forEach((url) => URL.revokeObjectURL(url));
    };
  }, [cameras]);

  const fresh = (id: number, clock: number) =>
    clock - (latest.current.get(id) ?? -Infinity) < 3000;
  useEffect(() => {
    setMatches({});
    if (!recognition) return;
    let generation = 0;
    let latestResult: FaceTest | undefined;
    let checked = 0;
    return cycleMatches(
      cameras,
      (id) => fresh(id, performance.now()),
      async (camera, signal) => {
        const [id, revision] = camera;
        const at = Date.now();
        checked = performance.now();
        latestResult = undefined;
        generation = epoch.current.get(id) ?? 0;
        const response = await request(
          `dashboard/${id}/${revision}/recognize` +
            (onFaces ? "?thumbnails=true" : ""),
          "POST",
          undefined,
          signal,
        );
        const result: FaceTest = await response.json();
        latestResult = result;
        if (
          onFaces &&
          !signal.aborted &&
          generation === (epoch.current.get(id) ?? 0) &&
          fresh(id, performance.now()) &&
          result.faces.length
        )
          onFaces(sightings(camera, result, at));
        return faceSummary(result);
      },
      (id, text) => {
        if (generation === (epoch.current.get(id) ?? 0))
          setMatches((old) => ({
            ...old,
            [id]: { text, time: time(), at: checked, result: latestResult },
          }));
      },
    );
  }, [recognition, cameras, onFaces]);

  const connected = cameras.filter(([id]) => fresh(id, now)).length;
  return (
    <>
      <div className="wall-summary">
        {fa(connected)} از {fa(cameras.length)} دوربین این صفحه متصل است
      </div>
      <div className="wall" data-cols={Math.ceil(Math.sqrt(cameras.length))}>
        {cameras.map(([id, , name, role]) => {
          const feed = feeds[id];
          const live = fresh(id, now) && feed?.url;
          const match = matches[id];
          return (
            <section className="tile" key={id} data-live={!!live}>
              <div className="tile-title">
                <i
                  className="stream-light"
                  aria-label={live ? "متصل" : feed?.error ? "قطع" : "در انتظار"}
                />
                <h3 title={name}>{name}</h3>
                <em data-role={role}>{role}</em>
                {live && <time>{feed.time}</time>}
                <Expand name={name} />
              </div>
              <div className="screen">
                {live ? (
                  <LiveImage
                    name={name}
                    url={live}
                    result={
                      recognition && match && now - match.at < 1500
                        ? match.result
                        : undefined
                    }
                  />
                ) : (
                  <div className="waiting">
                    <Icon name="camera" />
                    {feed?.error ??
                      (feed?.url ? "در انتظار فریم تازه…" : "در حال اتصال…")}
                  </div>
                )}
                <span className={live ? "on-air" : "offline"}>
                  {live ? "متصل" : feed?.error ? "قطع" : "در انتظار"}
                </span>
                {live && (
                  <bdi>
                    {feed.fps !== undefined ? feed.fps.toFixed(1) + " FPS" : ""}
                  </bdi>
                )}
              </div>
              {recognition && (
                <div className="tile-match">
                  <Icon name="people" />
                  <span>
                    {live
                      ? match
                        ? match.text
                        : "در انتظار تشخیص…"
                      : "تصویر زنده در دسترس نیست"}
                  </span>
                  {live && match && <time>{match.time}</time>}
                </div>
              )}
            </section>
          );
        })}
      </div>
    </>
  );
}

export function Dashboard({
  manage,
  monitoring = false,
}: {
  manage: () => void;
  monitoring?: boolean;
}) {
  const [data, setData] = useState<DashboardData>();
  const [reload, refresh] = useState(0);
  const [layout, choose] = useState(4);
  const [requested, go] = useState(0);
  const [paused, pause] = useState(false);
  const [hidden, hide] = useState(document.hidden);
  const [recognition, recognize] = useState(monitoring);
  const [history, save] = useState<Sighting[]>([]);
  const append = useMemo(
    () => (batch: Sighting[]) => save((old) => recentFaces(old, batch)),
    [],
  );
  useEffect(() => {
    if (data)
      save((old) =>
        old.filter((x) =>
          data.cameras.some((c) => c[0] === x.camera && c[1] === x.revision),
        ),
      );
  }, [data]);
  const [error, warn] = useState("");
  useEffect(() => {
    function changed() {
      hide(document.hidden);
    }
    document.addEventListener("visibilitychange", changed);
    return () => document.removeEventListener("visibilitychange", changed);
  }, []);
  useEffect(() => {
    if (hidden) return;
    const ctrl = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function load() {
      try {
        const next: DashboardData = await (
          await request("dashboard", "GET", undefined, ctrl.signal)
        ).json();
        if (ctrl.signal.aborted) return;
        setData((prev) =>
          JSON.stringify(prev) === JSON.stringify(next) ? prev : next,
        );
        warn("");
      } catch {
        if (!ctrl.signal.aborted) warn("فهرست دوربین‌ها دریافت نشد.");
      }
      if (!ctrl.signal.aborted) timer = setTimeout(load, 20000);
    }
    void load();
    return () => {
      ctrl.abort();
      clearTimeout(timer);
    };
  }, [reload, hidden]);

  const { page, total, visible } = useMemo(
    () => cameraPage(data ?? { limit: 1, cameras: [] }, requested, layout),
    [data, requested, layout],
  );
  const running = !paused && !hidden;
  return (
    <main className={monitoring ? "dashboard surveillance" : "dashboard"}>
      <div className="row dash-actions">
        {monitoring && visible.length > 0 && (
          <div className="layout-select">
            <Icon name="grid" />
            چیدمان نما
            <div
              className="source-picker"
              role="group"
              aria-label="چیدمان دوربین‌ها"
            >
              {[1, 4, 9, 16].map((n) => (
                <button
                  key={n}
                  aria-label={fa(n) + " دوربین"}
                  aria-pressed={layout === n}
                  onClick={() => {
                    choose(n);
                    go(0);
                  }}
                >
                  {fa(n)}
                </button>
              ))}
            </div>
          </div>
        )}
        {!!visible.length && (
          <>
            <button className="ghost" onClick={() => pause(!paused)}>
              <Icon name={paused ? "play" : "pause"} />
              {paused ? "ادامه پخش" : "مکث"}
            </button>
            <button
              aria-pressed={recognition}
              disabled={paused}
              className="ghost recognition-toggle"
              title={recognition ? "توقف تشخیص" : "شروع تشخیص"}
              onClick={() => recognize(!recognition)}
            >
              <Icon name="scan" />
              تشخیص چهره
              <i aria-hidden="true" />
            </button>
          </>
        )}
        <button className="ghost" onClick={() => refresh((n) => n + 1)}>
          <Icon name="refresh" />
          به‌روزرسانی
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      {!data ? (
        !error && <p>در حال دریافت فهرست دوربین‌ها…</p>
      ) : !visible.length ? (
        <section className="no-camera">
          <Icon name="camera" />
          <h3>دوربین تحت شبکه فعالی وجود ندارد</h3>
          <button onClick={manage}>مدیریت دوربین‌ها</button>
        </section>
      ) : (
        <>
          {monitoring && data.limit < Math.min(layout, data.cameras.length) && (
            <p className="capacity-note">
              ظرفیت سرور {fa(data.limit)} دوربین در هر صفحه است. برای افزایش،
              PREVIEW_LIMIT را تغییر دهید.
            </p>
          )}
          <div className="row dash-pager" hidden={total === 1}>
            <span>{fa(data.cameras.length)} دوربین فعال تحت شبکه</span>
            {total > 1 && (
              <>
                <button
                  className="ghost"
                  disabled={!page}
                  onClick={() => go(page - 1)}
                >
                  قبلی
                </button>
                <span>
                  صفحه {fa(page + 1)} از {fa(total)}
                </span>
                <button
                  className="ghost"
                  disabled={page === total - 1}
                  onClick={() => go(page + 1)}
                >
                  بعدی
                </button>
              </>
            )}
          </div>
          <div className={monitoring ? "monitor-layout" : undefined}>
            <div>
              {running ? (
                <Wall
                  key={visible.map((c) => c[0] + "-" + c[1]).join(",")}
                  cameras={visible}
                  recognition={recognition}
                  onFaces={monitoring ? append : undefined}
                />
              ) : (
                <p>پخش متوقف است.</p>
              )}
              <details className="monitor-help">
                <summary>نحوهٔ تشخیص و ذخیرهٔ تصاویر</summary>
                <p>
                  تشخیص، کل تصویر دوربین‌های همین صفحه را به نوبت بررسی می‌کند.
                  نام و امتیاز شباهت مربوط به آخرین بررسی است. رویداد تردد ثبت
                  نمی‌شود.
                  {monitoring &&
                    " کادرها مربوط به آخرین بررسی هستند. تصاویر در آرشیو چهره‌ها ذخیره می‌شوند."}
                </p>
              </details>
            </div>
            {monitoring && (
              <FaceRail
                rows={history}
                active={recognition && running}
                clear={() => save([])}
              />
            )}
          </div>
        </>
      )}
    </main>
  );
}
