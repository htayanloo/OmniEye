import { useEffect, useState } from "react";
import { Icon } from "./Icon.tsx";
import { NetworkScene } from "./NetworkScene.tsx";
import { request } from "./api.ts";
import type { Camera } from "./model.ts";
import { activity, equipment, groups } from "./overview.ts";
import { today } from "./report.ts";
import { Dashboard } from "./Dashboard.tsx";
const fa = (n: number) => n.toLocaleString("fa-IR");
const series = ["ورود", "خروج", "حضور"];
const colors = ["#19e5cd", "#ffbc59", "#59a8ff"];
function Trends({ hours }: { hours: number[][] }) {
  const [hour, focus] = useState<number>();
  const max = Math.max(1, ...hours.flat());
  const value = (i: number, n: number) =>
    [i * 20 + 10, 100 - (94 * n) / max].join(",");
  return (
    <div className="trend">
      <div className="chart-key">
        {series.map((s, i) => (
          <span key={s} style={{ color: colors[i] }}>
            {s}{" "}
            {fa(
              hour === undefined
                ? hours.reduce((sum, h) => sum + h[i], 0)
                : hours[hour][i],
            )}
          </span>
        ))}
        <span>{hour === undefined ? "امروز" : "ساعت " + fa(hour)}</span>
      </div>
      <svg viewBox="0 0 480 105" preserveAspectRatio="none" aria-hidden="true">
        {[6, 37, 69, 100].map((y) => (
          <path key={y} d={`M0 ${y}H480`} stroke="#39404b" strokeWidth=".7" />
        ))}
        {colors.map((color, n) => {
          const line = hours.map((h, i) => value(i, h[n])).join(" ");
          return (
            <g key={color}>
              <polygon
                points={"10,100 " + line + " 470,100"}
                fill={color}
                fillOpacity=".08"
              />
              <polyline
                points={line}
                fill="none"
                stroke={color}
                strokeWidth="2"
                vectorEffect="non-scaling-stroke"
                strokeLinejoin="round"
              />
            </g>
          );
        })}
      </svg>
      <div
        className="hour-scale"
        dir="ltr"
        onMouseLeave={() => focus(undefined)}
      >
        {hours.map((h, i) => (
          <button
            key={i}
            onMouseEnter={() => focus(i)}
            onClick={() => focus(i)}
            onFocus={() => focus(i)}
            onBlur={() => focus(undefined)}
            aria-label={
              "ساعت " +
              i +
              " " +
              series.map((s, n) => s + " " + h[n]).join("، ")
            }
          >
            {i % 3 === 0 ? fa(i) : ""}
          </button>
        ))}
      </div>
    </div>
  );
}
type Props = {
  cameras: Camera[];
  go: (page: string) => void;
  filter: (kind: string, role: string) => void;
  refresh: (rows: Camera[]) => void;
};
export function Overview({ cameras, go, filter, refresh }: Props) {
  const [role, setRole] = useState("همه");
  const [live, setLive] = useState(false);
  const [stats, show] = useState<ReturnType<typeof activity>>();
  const [error, warn] = useState("");
  useEffect(() => {
    if (live) return;
    const ctrl = new AbortController();
    let timer: number;
    async function load() {
      const day = today();
      try {
        const [list, rows] = await Promise.all([
          request("cameras/summary", "GET", undefined, ctrl.signal).then((r) =>
            r.json(),
          ),
          request(
            "reports",
            "POST",
            { start: day, end: day },
            ctrl.signal,
          ).then((r) => r.json()),
        ]);
        if (!ctrl.signal.aborted) {
          refresh(list);
          show(activity(rows));
          warn("");
        }
      } catch (e) {
        if (!ctrl.signal.aborted) {
          show(undefined);
          warn(e instanceof Error ? e.message : "خطای دریافت اطلاعات");
        }
      } finally {
        if (!ctrl.signal.aborted) timer = window.setTimeout(load, 60000);
      }
    }
    void load();
    return () => {
      ctrl.abort();
      clearTimeout(timer);
    };
  }, [live, refresh]);
  const recent = role === "همه" ? stats?.recent : stats?.byRole[role];
  const nodes = equipment(cameras);
  const enabled = cameras.filter((c) => c.enabled).length;
  const percent = cameras.length
    ? Math.round((enabled * 100) / cameras.length)
    : 0;
  const metrics = [
    ["camera", "کل دوربین‌ها", cameras.length, "cameras"],
    ["monitor", "دوربین‌های فعال", enabled, "cameras"],
    [
      "zone",
      "محدوده‌های ثبت‌شده",
      cameras.reduce((n, c) => n + c.zones.length, 0),
      "cameras",
    ],
    ["people", "افراد با تردد امروز", stats?.people, "events"],
    ["events", "ترددهای امروز", stats?.total, "events"],
  ] as const;
  return (
    <>
      <div className="overview-tabs">
        <button aria-pressed={!live} onClick={() => setLive(false)}>
          <Icon name="grid" />
          نمای کلی
        </button>
        <button aria-pressed={live} onClick={() => setLive(true)}>
          <Icon name="play" />
          پخش زنده
        </button>
      </div>
      {live ? (
        <Dashboard manage={() => go("cameras")} />
      ) : (
        <main className="overview">
          <div className="measurements">
            {metrics.map(([icon, title, count, page]) => (
              <button key={title} onClick={() => go(page)}>
                <Icon name={icon} />
                <span>
                  {title}
                  <b>{count === undefined ? "—" : fa(count)}</b>
                </span>
              </button>
            ))}
          </div>
          {error && <div role="alert">{error}</div>}
          <div className="map-row">
            {" "}
            <NetworkScene
              nodes={nodes}
              select={(i) => filter(groups[i].kind, groups[i].role)}
            />
            <section className="event-stream">
              <h2>
                آخرین ترددهای امروز
                <button onClick={() => go("events")}>گزارش‌ها</button>
              </h2>
              <div className="role-picker">
                {["همه", ...series].map((item) => (
                  <button
                    key={item}
                    aria-pressed={role === item}
                    onClick={() => setRole(item)}
                  >
                    {item}
                  </button>
                ))}
              </div>
              {recent?.map((row, i) => (
                <div className="last-event" key={i}>
                  <strong>
                    {row[3]}
                    <small>{row[5]}</small>
                  </strong>
                  <em data-role={row[6]}>{row[6]}</em>
                  <time dir="ltr">{row[1].slice(11)}</time>
                </div>
              ))}
              {!recent?.length && (
                <p>
                  {error
                    ? "گزارش در دسترس نیست"
                    : stats
                      ? "ترددی با این فیلتر ثبت نشده است."
                      : "در حال دریافت…"}
                </p>
              )}
            </section>
          </div>
          <div className="overview-panels">
            <section>
              <h2>وضعیت دوربین‌ها</h2>
              <div className="equipment-health">
                <div
                  className="ring"
                  style={{
                    background: `conic-gradient(var(--primary) ${percent}%,#354253 0)`,
                  }}
                >
                  <b>{cameras.length ? fa(percent) + "٪" : "—"}</b>
                </div>
                <div>
                  {["فعال", "غیرفعال", "تحت شبکه", "وب‌کم"].map((label, i) => (
                    <div key={label}>
                      {label}
                      <b>
                        {fa(
                          [
                            enabled,
                            cameras.length - enabled,
                            cameras.length - nodes[3].count,
                            nodes[3].count,
                          ][i],
                        )}
                      </b>
                    </div>
                  ))}
                </div>
              </div>
            </section>
            <section>
              <h2>تردد ساعتی امروز</h2>
              {stats ? (
                <Trends hours={stats.hours} />
              ) : (
                <p>{error ? "گزارش در دسترس نیست" : "در حال دریافت…"}</p>
              )}
            </section>
            <section>
              <h2>
                دوربین‌ها<button onClick={() => setLive(true)}>پخش زنده</button>
              </h2>
              <div className="camera-summary">
                {cameras.map((camera, i) => (
                  <button
                    key={i}
                    onClick={() =>
                      filter(
                        camera.kind,
                        camera.kind === "webcam" ? "" : camera.role,
                      )
                    }
                  >
                    <Icon name="camera" />
                    <strong>{camera.name}</strong>
                    <span data-enabled={camera.enabled}>
                      {camera.enabled ? "فعال" : "غیرفعال"}
                    </span>
                  </button>
                ))}
                {!cameras.length && (
                  <button onClick={() => go("cameras")}>
                    مدیریت دوربین‌ها
                  </button>
                )}
              </div>
            </section>
          </div>
        </main>
      )}
    </>
  );
}
