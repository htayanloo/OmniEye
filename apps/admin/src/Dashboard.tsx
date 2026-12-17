import { liveEngines } from "./engines.ts";
import { useDesks } from "./Desks.tsx";
import { deskStatus, type DeskRow } from "./deskModel.ts";
import { today } from "./report.ts";
import { roleLabel } from "./roleLabel.ts";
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

const numberLabel = (n: number) => n.toLocaleString("en-US");
const time = () => new Date().toLocaleTimeString("en-GB");
type Update = { url?: string; time?: string; error?: string; fps?: number };
type Match = { text: string; time: string; at: number; result?: FaceTest };
function LiveImage({
  name,
  url,
  desks,
  result,
}: {
  name: string;
  url: string;
  desks: DeskRow[];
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
          title="Download full-resolution image"
          aria-label={"Download image " + name + " " + size}
        >
          {size} ↓
        </a>
      )}
      {desks.map(row => (
        <div key={row.desk.id} className="desk-outline" data-state={deskStatus(row)}
          style={{
            left: row.desk.x * 100 + "%", top: row.desk.y * 100 + "%",
            width: row.desk.width * 100 + "%", height: row.desk.height * 100 + "%",
          }}>
          <b>{row.desk.name} · {row.person || deskStatus(row)}</b>
        </div>
      ))}
      {result?.objects?.map((box, i) => (
        <div
          key={"object-" + i}
          className="monitor-box scene-box"
          data-person={box.label === "person"}
          style={{
            left: box.x * 100 + "%", top: box.y * 100 + "%",
            width: box.width * 100 + "%", height: box.height * 100 + "%",
          }}
        >
          <b>{box.label} · {Math.round(box.score * 100)}%</b>
        </div>
      ))}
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
            {face.name ?? (result.gallery ? "Unknown" : "No reference")}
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
  const title = (expanded ? "Exit full screen" : "Full screen") + " · " + name;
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
  objects,
  onFaces,
}: {
  cameras: LiveCamera[];
  recognition: boolean;
  objects: boolean;
  onFaces?: (batch: Sighting[]) => void;
}) {
  const { rows: deskRows } = useDesks(today(), 0, 1440, objects);
  const [sceneStatus, setSceneStatus] = useState("");
  async function resetScene(id: number, revision: number, name: string) {
    if (!confirm("Use the next scene as the new reference for " + name + "?")) return;
    try {
      await request("dashboard/" + id + "/" + revision + "/scene", "DELETE");
      setSceneStatus(name + " · Reference will reset on the next analysis.");
    } catch {
      setSceneStatus(name + " · Could not reset the scene reference.");
    }
  }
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
              (seconds ? " Retrying in " + numberLabel(seconds) + " seconds" : ""),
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
    if (!recognition && !objects) return;
    let generation = 0;
    let latestResult: FaceTest | undefined;
    let checked = 0;
    const active = cameras.filter(camera => {
      const mode = liveEngines(camera[5], camera[6], recognition, objects);
      return mode.faces || mode.analyzeScene;
    });
    if (!active.length) return;
    return cycleMatches(
      active,
      (id) => fresh(id, performance.now()),
      async (camera, signal) => {
        const [id, revision] = camera;
        const mode = liveEngines(camera[5], camera[6], recognition, objects);
        const at = Date.now();
        checked = performance.now();
        latestResult = undefined;
        generation = epoch.current.get(id) ?? 0;
        const response = await request(
          `dashboard/${id}/${revision}/recognize?faces=${mode.faces}&objects=${mode.analyzeScene}&thumbnails=${!!onFaces && mode.archive}`,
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
        const parts = mode.faces ? [faceSummary(result)] : [];
        if (mode.analyzeScene) {
          const boxes = result.objects ?? [];
          const bodies = boxes.filter(box => box.label === "person").length;
          const items = boxes.length - bodies;
          // A visible face can confirm presence even when the body is occluded.
          const count = Math.max(bodies, result.faces.length);
          if (mode.objects) parts.unshift(items + (items === 1 ? " object" : " objects"));
          if (mode.people) parts.unshift(count + (count === 1 ? " person" : " people"));
          if (mode.desks && !mode.people && !mode.objects) parts.unshift("Desk monitoring");
        }
        return parts.join(" · ");
      },
      (id, text) => {
        if (generation === (epoch.current.get(id) ?? 0))
          setMatches((old) => ({
            ...old,
            [id]: { text, time: time(), at: checked, result: latestResult },
          }));
      },
    );
  }, [recognition, objects, cameras, onFaces]);

  const connected = cameras.filter(([id]) => fresh(id, now)).length;
  return (
    <>
      <div className="wall-summary">
        {numberLabel(connected)} of {numberLabel(cameras.length)} cameras on this page connected
      </div>
      {sceneStatus && <p role="status">{sceneStatus}</p>}
      <div className="wall" data-cols={Math.ceil(Math.sqrt(cameras.length))}>
        {cameras.map(([id, revision, name, role, , settings, hasDesks]) => {
          const mode = liveEngines(settings, hasDesks, recognition, objects);
          const feed = feeds[id];
          const live = fresh(id, now) && feed?.url;
          const match = matches[id];
          return (
            <section className="tile" key={id} data-live={!!live}>
              <div className="tile-title">
                <i
                  className="stream-light"
                  aria-label={live ? "Connected" : feed?.error ? "Offline" : "Pending"}
                />
                <h3 title={name}>{name}</h3>
                <em data-role={role}>{roleLabel(role)}</em>
                {live && <time>{feed.time}</time>}
                {mode.objects && live && (
                  <button className="ghost scene-reset" title="Reset scene reference"
                    aria-label={"Reset scene reference for " + name}
                    onClick={() => resetScene(id, revision, name)}>
                    <Icon name="refresh" />
                  </button>
                )}
                <Expand name={name} />
              </div>
              <div className="screen">
                {live ? (
                  <LiveImage
                    name={name}
                    url={live}
                    desks={mode.desks ? deskRows?.filter(row => row.camera === id && row.revision === revision) ?? [] : []}
                    result={
                      (mode.faces || mode.analyzeScene) && match && now - match.at < 1500
                        ? match.result
                        : undefined
                    }
                  />
                ) : (
                  <div className="waiting">
                    <Icon name="camera" />
                    {feed?.error ??
                      (feed?.url ? "Waiting for a fresh frame…" : "Connecting…")}
                  </div>
                )}
                <span className={live ? "on-air" : "offline"}>
                  {live ? "Connected" : feed?.error ? "Offline" : "Pending"}
                </span>
                {live && (
                  <bdi>
                    {feed.fps !== undefined ? feed.fps.toFixed(1) + " FPS" : ""}
                  </bdi>
                )}
              </div>
              {(mode.faces || mode.analyzeScene) && (
                <div className="tile-match">
                  <Icon name="people" />
                  <span>
                    {live
                      ? match
                        ? match.text
                        : "Waiting for analysis…"
                      : "Live view unavailable"}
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
  const [objects, detectObjects] = useState(true);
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
        if (!ctrl.signal.aborted) warn("Could not load cameras.");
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
            Layout
            <div
              className="source-picker"
              role="group"
              aria-label="Camera layout"
            >
              {[1, 4, 9, 16].map((n) => (
                <button
                  key={n}
                  aria-label={numberLabel(n) + " Camera"}
                  aria-pressed={layout === n}
                  onClick={() => {
                    choose(n);
                    go(0);
                  }}
                >
                  {numberLabel(n)}
                </button>
              ))}
            </div>
          </div>
        )}
        {!!visible.length && (
          <>
            <button className="ghost" onClick={() => pause(!paused)}>
              <Icon name={paused ? "play" : "pause"} />
              {paused ? "Resume" : "Pause"}
            </button>
            <button
              aria-pressed={objects}
              disabled={paused}
              className="ghost recognition-toggle"
              onClick={() => detectObjects(!objects)}
            >
              <Icon name="camera" />
              People &amp; objects
              <i aria-hidden="true" />
            </button>
            <button
              aria-pressed={recognition}
              disabled={paused}
              className="ghost recognition-toggle"
              title={recognition ? "Stop recognition" : "Start recognition"}
              onClick={() => recognize(!recognition)}
            >
              <Icon name="scan" />
              Face recognition
              <i aria-hidden="true" />
            </button>
          </>
        )}
        <button className="ghost" onClick={() => refresh((n) => n + 1)}>
          <Icon name="refresh" />
          Refresh
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      {!data ? (
        !error && <p>Loading cameras…</p>
      ) : !visible.length ? (
        <section className="no-camera">
          <Icon name="camera" />
          <h3>No active network cameras</h3>
          <button onClick={manage}>Manage cameras</button>
        </section>
      ) : (
        <>
          {monitoring && data.limit < Math.min(layout, data.cameras.length) && (
            <p className="capacity-note">
              Server capacity is {numberLabel(data.limit)} cameras per page. To increase it, change
              PREVIEW_LIMIT on the server.
            </p>
          )}
          <div className="row dash-pager" hidden={total === 1}>
            <span>{numberLabel(data.cameras.length)} active network cameras</span>
            {total > 1 && (
              <>
                <button
                  className="ghost"
                  disabled={!page}
                  onClick={() => go(page - 1)}
                >
                  Previous
                </button>
                <span>
                  Page {numberLabel(page + 1)} of {numberLabel(total)}
                </span>
                <button
                  className="ghost"
                  disabled={page === total - 1}
                  onClick={() => go(page + 1)}
                >
                  Next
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
                  objects={objects}
                  onFaces={monitoring ? append : undefined}
                />
              ) : (
                <p>Playback paused.</p>
              )}
              <details className="monitor-help">
                <summary>How recognition and scene alerts work</summary>
                <p>
                  People &amp; objects uses the first view of each camera as a reference.
                  Open Alerts to review people and changes that persist for at least
                  two seconds. Use the reset icon beside the camera name after moving
                  a camera. These switches control this view within each camera’s engine settings. The background
                  monitor continues independently.
                </p>
                <p>
                  Recognition checks each full camera frame on this page in turn.
                  Names and similarity scores reflect the last check. Attendance events are
                  not recorded.
                  {monitoring &&
                    " Boxes reflect the last check. Images are saved only for cameras with Face archive enabled."}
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
