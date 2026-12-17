import { DiscoverIP } from "./Discovery.tsx";
import { privateAddress, dahuaPaths } from "./discovery.ts";
import { ConnectionCheck, type Connection } from "./ConnectionCheck.tsx";
import { Overview } from "./Overview.tsx";
import { CameraInventory } from "./CameraInventory.tsx";
import { Archive } from "./Archive.tsx";
import { PanelShell } from "./PanelShell.tsx";
import { Dashboard } from "./Dashboard.tsx";
import { Webcam } from "./Webcam.tsx";
import { Brand, Icon } from "./Icon.tsx";
import { Events } from "./Events.tsx";
import { Directory } from "./Directory.tsx";
import { Preview } from "./Preview.tsx";
import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import {
  canPreview,
  rectangle,
  validStream,
  type Point,
  type Camera,
} from "./model.ts";
import "./style.css";
import "./workspace.css";
import "./inventory.css";
import "./overview.css";
import { Accounts, type Identity } from "./Accounts.tsx";
import { request, connected, persist, snapshot, login } from "./api.ts";

const key = "omnieye.cameras.v1";
const empty = (): Camera => ({
  kind: "rtsp",
  enabled: true,
  name: "",
  stream: "",
  role: "ورود",
  zones: [],
  image: "",
});
function App() {
  const [user, identify] = useState<Identity>({
    id: 0,
    name: "",
    role: "admin",
  });
  const editor = React.useRef<HTMLDialogElement>(null);
  const [editing, showEditor] = useState(false);
  const [playing, play] = useState(false);
  const [feedback, report] = useState("");
  React.useEffect(() => {
    if (editing) editor.current?.showModal();
  }, [editing]);
  async function summaries(): Promise<Camera[]> {
    return (await request("cameras/summary")).json();
  }
  const [page, changePage] = useState(connected ? "dashboard" : "cameras");
  const [scope, scopeTo] = useState({ kind: "", role: "" });
  const [photo, seed] = useState<string>();
  function navigate(next: string) {
    scopeTo({ kind: "", role: "" });
    seed(undefined);
    changePage(next);
  }
  const [list, setList] = useState<Camera[]>(() => {
    if (connected) return [];
    try {
      const data = JSON.parse(localStorage.getItem(key) ?? "[]");
      return Array.isArray(data)
        ? data.map((c) => ({ kind: "rtsp", enabled: true, ...c }))
        : [];
    } catch {
      return [];
    }
  });
  const [index, select] = useState(list.length ? 0 : -1);
  const [camera, set] = useState(list[0] ?? empty());
  const [paths, profiles] = useState<string[]>([]);
  const device =
    connected && camera.kind === "rtsp"
      ? privateAddress(camera.stream)
      : undefined;
  const [verified, verify] = useState<Connection>();
  const [recheck, retest] = useState(false);
  const sameStream =
    list[index]?.kind === "rtsp" && list[index].stream === camera.stream;
  const needsCheck =
    connected && camera.kind === "rtsp" && (!sameStream || recheck);
  const blocked =
    needsCheck && (!verified || verified.stream !== camera.stream);
  const [message, notify] = useState("");
  const [zone, label] = useState("");
  const [drag, move] = useState<[Point, Point] | null>(null);
  const [busy, wait] = useState(connected);
  const [locked, lock] = useState(false);
  const [loading, loadingPage] = useState(connected);
  React.useEffect(() => {
    function clear() {
      seed(undefined);
      showEditor(false);
      setList([]);
      open(-1, []);
      lock(true);
      wait(false);
      loadingPage(false);
    }
    window.addEventListener("omnieye-signed-out", clear);
    return () => window.removeEventListener("omnieye-signed-out", clear);
  }, []);
  React.useEffect(() => {
    if (connected)
      request("me")
        .then(async (response) => {
          const me: Identity = await response.json();
          identify(me);
          if (me.role !== "admin") {
            navigate("events");
            return [];
          }
          return summaries();
        })
        .then((all) => {
          setList(all);
          open(all.length ? 0 : -1, all);
          wait(false);
          loadingPage(false);
        })
        .catch(() => {
          loadingPage(false);
          lock(true);
        });
  }, []);
  async function capture() {
    if (!validStream(camera.stream))
      return notify("نشانی دوربین را بررسی کنید.");
    wait(true);
    notify("در حال دریافت تصویر…");
    try {
      await upload(await snapshot(camera.stream));
    } catch (e) {
      notify(e instanceof Error ? e.message : "دریافت تصویر ناموفق بود.");
    } finally {
      wait(false);
    }
  }
  function open(i: number, all = list) {
    profiles([]);
    verify(undefined);
    retest(false);
    select(i);
    set(all[i] ?? empty());
    notify("");
    label("");
    move(null);
  }
  async function inventoryAction(fn: () => Promise<void>) {
    wait(true);
    report("");
    try {
      await fn();
    } catch (error) {
      report(error instanceof Error ? error.message : "درخواست انجام نشد.");
    } finally {
      wait(false);
    }
  }
  function editCamera(i: number, auto = false, address = "") {
    void inventoryAction(async () => {
      const c = list[i];
      const full =
        c && connected
          ? await (await request("cameras/" + c.id + "/" + c.revision)).json()
          : c;
      open(i);
      set(full ?? { ...empty(), stream: address });
      play(auto);
      showEditor(true);
    });
  }
  function toggle(i: number) {
    void inventoryAction(async () => {
      const c = list[i];
      const next = { ...c, enabled: !c.enabled };
      if (connected)
        next.revision = await (
          await request(
            "cameras/" + c.id + "/" + c.revision,
            "PATCH",
            next.enabled,
          )
        ).json();
      const updated = list.slice();
      updated[i] = next;
      if (!connected) localStorage.setItem(key, JSON.stringify(updated));
      setList(updated);
    });
  }
  function closeEditor() {
    editor.current?.close();
    showEditor(false);
    play(false);
    open(-1);
  }
  function patch(data: Partial<Camera>) {
    if (data.stream !== undefined && data.stream !== camera.stream) {
      verify(undefined);
      retest(false);
      data.username = undefined;
    }
    set((c) => ({ ...c, ...data }));
    notify("");
  }
  function afterSave(all: Camera[], i: number, again: boolean) {
    setList(all);
    if (again) {
      open(-1, all);
      set({
        ...empty(),
        kind: camera.kind,
        role: camera.role,
        enabled: camera.enabled,
      });
      notify("«" + camera.name + "» ذخیره شد. دوربین بعدی را وارد کنید.");
      requestAnimationFrame(() => {
        if (editor.current) {
          editor.current.scrollTop = 0;
          editor.current
            .querySelector<HTMLInputElement>(".fields input")
            ?.focus();
        }
      });
    } else {
      closeEditor();
      report(
        i < 0
          ? "دوربین حذف شد."
          : connected
            ? "دوربین ذخیره شد."
            : "در این مرورگر ذخیره شد.",
      );
    }
  }
  async function save(all: Camera[], i: number, again = false) {
    if (connected) {
      wait(true);
      try {
        const credentials = needsCheck && i >= 0 ? verified : undefined;
        const saved = await persist(
          {
            ...camera,
            username:
              camera.kind === "rtsp"
                ? (credentials?.username ?? list[index]?.username)
                : undefined,
          },
          i < 0,
          credentials?.password,
        );
        if (saved) all[i] = { ...saved, image: "" };
        afterSave(all, i, again);
      } catch (e) {
        notify(e instanceof Error ? e.message : "خطای ذخیره");
      } finally {
        wait(false);
      }
      return;
    }
    try {
      localStorage.setItem(key, JSON.stringify(all));
    } catch {
      notify("فضای مرورگر کافی نیست. تصویر کوچک‌تری انتخاب کنید.");
      return;
    }
    afterSave(all, i, again);
  }
  function changeKind(kind: Camera["kind"]) {
    if (camera.kind === kind) return;
    if (
      (camera.image || camera.zones.length || camera.stream) &&
      !confirm(
        "با تغییر نوع دوربین، نشانی، تصویر و زون‌های فرم پاک می‌شوند. ادامه می‌دهید؟",
      )
    )
      return;
    profiles([]);
    patch({ kind, stream: "", image: "", zones: [] });
    label("");
    move(null);
  }
  function submit(again = false) {
    if (blocked) return notify("ابتدا تصویر دوربین را بررسی کنید.");
    if (!camera.name.trim()) return notify("نام دوربین را وارد کنید.");
    if (camera.kind === "rtsp" && !validStream(camera.stream))
      return notify("نشانی معتبر RTSP بدون اطلاعات ورود را وارد کنید.");
    if (
      camera.kind === "rtsp" &&
      list.some((c, i) => i !== index && c.stream === camera.stream)
    )
      return notify("این نشانی قبلاً ثبت شده است.");
    const next = list.slice(),
      i = index < 0 ? list.length : index;
    next[i] = camera;
    save(next, i, again);
  }
  function position(e: React.PointerEvent<SVGSVGElement>) {
    const r = e.currentTarget.getBoundingClientRect();
    const clamp = (n: number) => Math.min(1, Math.max(0, n));
    return {
      x: clamp((e.clientX - r.left) / r.width),
      y: clamp((e.clientY - r.top) / r.height),
    };
  }
  async function upload(file: Blob) {
    const current = camera;
    try {
      const img = await createImageBitmap(file);
      // Only the zone reference needs to fit the 3 MiB camera settings request.
      let image = "";
      try {
        const canvas = document.createElement("canvas");
        let scale = Math.min(1, 4096 / Math.max(img.width, img.height));
        while (!image && scale > 0) {
          canvas.width = Math.max(1, Math.round(img.width * scale));
          canvas.height = Math.max(1, Math.round(img.height * scale));
          canvas
            .getContext("2d")!
            .drawImage(img, 0, 0, canvas.width, canvas.height);
          for (const quality of [0.94, 0.85, 0.75]) {
            const data = canvas.toDataURL("image/jpeg", quality);
            if (
              data.startsWith("data:image/jpeg;base64,") &&
              data.length <= 2800000
            ) {
              image = data;
              break;
            }
          }
          if (Math.max(canvas.width, canvas.height) <= 1280) break;
          scale *= 0.75;
        }
      } finally {
        img.close();
      }
      if (!image) throw Error();
      set((c) => (c === current ? { ...c, image } : c));
      notify("");
    } catch {
      notify("تصویر قابل خواندن نیست.");
    }
  }
  if (loading) return <p className="login">در حال بررسی نشست…</p>;
  if (locked) return <Login />;
  const preview = drag && rectangle(...drag);
  const content = (
    <>
      {page === "users" && user.role === "admin" ? (
        <Accounts current={user.id} />
      ) : page === "archive" && user.role === "admin" ? (
        <Archive
          enroll={(image) => {
            seed(image);
            changePage("directory");
          }}
        />
      ) : page === "monitor" ? (
        <Dashboard
          key="monitor"
          monitoring
          manage={() => navigate("cameras")}
        />
      ) : page === "dashboard" ? (
        <Overview
          cameras={list}
          refresh={setList}
          go={navigate}
          filter={(kind, role) => {
            scopeTo({ kind, role });
            changePage("cameras");
          }}
        />
      ) : page === "events" ? (
        <Events viewer={user.role === "viewer"} />
      ) : page === "directory" ? (
        <Directory cameras={list} photo={photo} />
      ) : (
        <>
          <CameraInventory
            key={scope.kind + scope.role}
            scope={scope}
            list={list}
            remote={connected}
            busy={busy}
            message={feedback}
            edit={editCamera}
            imported={(camera) =>
              setList((current) =>
                current.some((c) => c.id === camera.id)
                  ? current
                  : [...current, camera],
              )
            }
            toggle={toggle}
            reload={() =>
              void inventoryAction(async () => setList(await summaries()))
            }
          />
          {editing && (
            <dialog
              className="camera-sheet"
              ref={editor}
              aria-labelledby="camera-title"
              onCancel={(e) => {
                e.preventDefault();
                if (!busy) closeEditor();
              }}
            >
              <fieldset disabled={busy}>
                <div className="camera-editor">
                  <section>
                    <h2 id="camera-title">
                      <Icon name="camera" />
                      {index < 0 ? "افزودن دوربین" : list[index].name}
                      <button
                        className="ghost"
                        aria-label="بستن"
                        onClick={closeEditor}
                      >
                        <Icon name="close" />
                      </button>
                    </h2>
                    <div
                      className="source-picker"
                      role="group"
                      aria-label="نوع دوربین"
                    >
                      <button
                        aria-pressed={camera.kind === "rtsp"}
                        onClick={() => changeKind("rtsp")}
                      >
                        <Icon name="camera" /> تحت شبکه
                      </button>
                      <button
                        aria-pressed={camera.kind === "webcam"}
                        onClick={() => changeKind("webcam")}
                      >
                        <Icon name="monitor" /> وب‌کم این دستگاه
                      </button>
                    </div>
                    <div
                      className={
                        camera.kind === "webcam" ? "fields local" : "fields"
                      }
                    >
                      <label>
                        نام دوربین
                        <input
                          value={camera.name}
                          placeholder="درب اصلی"
                          onChange={(e) => patch({ name: e.target.value })}
                        />
                      </label>
                      <label>
                        نقش
                        <select
                          value={camera.role}
                          onChange={(e) => patch({ role: e.target.value })}
                        >
                          {["ورود", "خروج", "حضور"].map((x) => (
                            <option key={x}>{x}</option>
                          ))}
                        </select>
                      </label>
                      {camera.kind === "rtsp" && (
                        <label>
                          {connected
                            ? "IP دوربین یا نشانی RTSP"
                            : "نشانی RTSP یا RTSPS"}
                          <input
                            dir="ltr"
                            placeholder={
                              connected
                                ? "192.168.1.20 یا rtsp://host/live"
                                : "rtsp://host:554/live"
                            }
                            value={camera.stream}
                            onChange={(e) => {
                              profiles([]);
                              patch({ stream: e.target.value.trim() });
                            }}
                          />
                        </label>
                      )}
                    </div>
                    {connected &&
                      camera.kind === "rtsp" &&
                      validStream(camera.stream) &&
                      camera.stream.startsWith("rtsp://") &&
                      !camera.stream.includes("/cam/realmonitor?") && (
                        <button
                          className="ghost"
                          onClick={() => {
                            const url = new URL(camera.stream);
                            const streams = dahuaPaths(
                              url.hostname,
                              Number(url.port) || 554,
                            );
                            profiles(streams);
                            patch({ stream: streams[0] });
                            retest(true);
                          }}
                        >
                          استفاده از مسیر داهوا · کانال ۱
                        </button>
                      )}
                    {camera.kind === "rtsp" &&
                      paths.length === 1 &&
                      paths[0].endsWith(":554/") && (
                        <small>
                          مسیر پیش‌فرض RTSP در حال بررسی است. اگر تصویر دریافت
                          نشد، نشانی پخش را در کادر بالا کامل کنید.
                        </small>
                      )}
                    {camera.kind === "rtsp" && paths.length > 1 && (
                      <label>
                        مسیرهای پیشنهادی دوربین
                        <select
                          dir="ltr"
                          value={camera.stream}
                          onChange={(e) => patch({ stream: e.target.value })}
                        >
                          {paths.map((url) => (
                            <option key={url} value={url}>
                              {url}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                    {device ? (
                      <DiscoverIP
                        key={camera.stream}
                        device={device}
                        select={(urls) => {
                          profiles(urls);
                          patch({ stream: urls[0] });
                          retest(true);
                        }}
                      />
                    ) : needsCheck ? (
                      <ConnectionCheck
                        key={camera.stream}
                        stream={camera.stream}
                        savedUser={
                          sameStream ? list[index]?.username : undefined
                        }
                        onVerified={verify}
                      />
                    ) : (
                      connected &&
                      camera.kind === "rtsp" &&
                      sameStream && (
                        <div className="connection-check">
                          {list[index]?.username && (
                            <span>
                              نام کاربری ذخیره‌شده{" "}
                              <bdi>{list[index].username}</bdi> · رمز محفوظ است.
                            </span>
                          )}
                          <button
                            className="ghost"
                            onClick={() => {
                              play(false);
                              retest(true);
                            }}
                          >
                            بررسی دوباره و تغییر اطلاعات ورود
                          </button>
                        </div>
                      )
                    )}
                    <div className="camera-controls">
                      <label className="toggle">
                        <input
                          type="checkbox"
                          role="switch"
                          aria-label="فعال بودن دوربین"
                          checked={camera.enabled}
                          onChange={(e) => patch({ enabled: e.target.checked })}
                        />
                        {camera.enabled ? "فعال" : "غیرفعال"}
                      </label>
                      {index >= 0 && camera.enabled !== list[index].enabled ? (
                        <span>
                          برای اعمال تغییر وضعیت، دوربین را ذخیره کنید.
                        </span>
                      ) : camera.kind === "webcam" ? (
                        <span>
                          {camera.enabled
                            ? "آزمایش در مرورگر · بدون پایش سرور"
                            : "وب‌کم غیرفعال است."}
                        </span>
                      ) : connected && !camera.enabled ? (
                        <span>دریافت تصویر و پایش خاموش است.</span>
                      ) : null}
                    </div>
                    {camera.kind === "webcam" && camera.enabled && (
                      <Webcam
                        key={index}
                        useFrame={(image) => patch({ image })}
                      />
                    )}
                    {connected &&
                      !needsCheck &&
                      canPreview(camera, list[index]) && (
                        <Preview
                          autoPlay={playing}
                          key={index + ":" + camera.stream}
                          stream={camera.stream}
                          capture={capture}
                          useFrame={upload}
                        />
                      )}
                    <h3 className="zones">
                      <Icon name="zone" />
                      محدوده‌های تصویر{" "}
                      <em>{camera.zones.length.toLocaleString("fa-IR")}</em>
                    </h3>
                    {camera.image && (
                      <p>
                        برای رسم هر زون روی تصویر بکشید. تصویر همراه تنظیمات
                        ذخیره می‌شود.
                      </p>
                    )}
                    <div className="row">
                      <label
                        className={camera.image ? "file" : "file upload"}
                        onDragOver={(e) => e.preventDefault()}
                        onDrop={(e) => {
                          e.preventDefault();
                          const f = e.dataTransfer.files[0];
                          if (f && !busy) void upload(f);
                        }}
                      >
                        <Icon name="upload" />
                        {camera.image ? (
                          "تغییر تصویر"
                        ) : (
                          <>
                            <strong>
                              تصویر مرجع را اینجا بکشید یا انتخاب کنید
                            </strong>
                            <span>برای رسم زون‌ها · JPG، PNG یا WebP</span>
                          </>
                        )}
                        <input
                          className="visually-hidden"
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) void upload(f);
                            e.target.value = "";
                          }}
                        />
                      </label>
                      {camera.image && (
                        <input
                          aria-label="نام زون بعدی"
                          placeholder="نام زون بعدی"
                          value={zone}
                          onChange={(e) => label(e.target.value)}
                        />
                      )}
                    </div>
                    {camera.image && (
                      <div className="frame">
                        <img src={camera.image} alt="تصویر مرجع" />
                        <svg
                          viewBox="0 0 1 1"
                          preserveAspectRatio="none"
                          onPointerDown={(e) => {
                            if (!e.isPrimary || e.button !== 0) return;
                            e.currentTarget.setPointerCapture(e.pointerId);
                            move([position(e), position(e)]);
                          }}
                          onPointerMove={(e) => {
                            if (drag && e.isPrimary)
                              move([drag[0], position(e)]);
                          }}
                          onPointerCancel={() => move(null)}
                          onPointerUp={(e) => {
                            if (!drag || !e.isPrimary) return;
                            const box = rectangle(drag[0], position(e));
                            move(null);
                            if (box) {
                              patch({
                                zones: [
                                  ...camera.zones,
                                  {
                                    ...box,
                                    name:
                                      zone.trim() ||
                                      "زون " + (camera.zones.length + 1),
                                  },
                                ],
                              });
                              label("");
                            }
                          }}
                        >
                          {[...camera.zones, preview].map(
                            (z, i) =>
                              z && (
                                <rect
                                  key={i}
                                  x={z.x}
                                  y={z.y}
                                  width={z.width}
                                  height={z.height}
                                />
                              ),
                          )}
                        </svg>
                        {camera.zones.map((z, i) => (
                          <span
                            key={i}
                            style={{
                              left: z.x * 100 + "%",
                              top: z.y * 100 + "%",
                            }}
                          >
                            {i + 1}
                          </span>
                        ))}
                      </div>
                    )}
                    {camera.zones.map((z, i) => (
                      <div className="row" key={i}>
                        {i + 1} · {z.name}
                        <button
                          className="ghost"
                          onClick={() =>
                            patch({
                              zones: camera.zones.filter((_, j) => i !== j),
                            })
                          }
                        >
                          حذف زون
                        </button>
                      </div>
                    ))}
                    <footer>
                      <button disabled={blocked} onClick={() => submit()}>
                        <Icon name="check" />
                        ذخیره دوربین
                      </button>
                      {index < 0 && (
                        <button
                          className="save-another"
                          disabled={blocked}
                          onClick={() => submit(true)}
                        >
                          <Icon name="plus" />
                          ذخیره و افزودن بعدی
                        </button>
                      )}
                      {index >= 0 && (
                        <button
                          className="ghost"
                          onClick={() => {
                            if (confirm("دوربین و زون‌های آن حذف شوند؟"))
                              save(
                                list.filter((_, i) => i !== index),
                                -1,
                              );
                          }}
                        >
                          حذف دوربین
                        </button>
                      )}
                      <span role="status">{message}</span>
                    </footer>
                  </section>
                </div>
              </fieldset>
            </dialog>
          )}
        </>
      )}
    </>
  );
  return connected ? (
    <PanelShell user={user} page={page} go={navigate}>
      {content}
    </PanelShell>
  ) : (
    <div className="local-editor">
      <header>
        <Brand />
        <h1>مدیریت دوربین‌ها</h1>
        <small>نسخه محلی</small>
      </header>
      {content}
    </div>
  );
}
function Login() {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <div className="login-page">
      <section className="login">
        <div className="login-art">
          <Brand />
          <svg className="iris" aria-hidden="true" viewBox="-180 -180 360 360">
            {Array.from({ length: 42 }, (_, i) => (
              <ellipse
                key={i}
                rx="146"
                ry="54"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.2"
                transform={`rotate(${i * 4.28})`}
              />
            ))}
            <circle r="34" fill="currentColor" />
            <circle cx="12" cy="-12" r="8" fill="#fff" />
          </svg>
          <strong>سامانه مدیریت تردد</strong>
        </div>
        <div className="login-body">
          <h2>
            <Icon name="lock" />
            ورود به پنل
          </h2>
          <p>کلید شخصی یا کلید مدیر اصلی را وارد کنید.</p>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const form = e.currentTarget;
              const key = String(new FormData(form).get("key")).trim();
              form.reset();
              setBusy(true);
              setError("");
              try {
                await login(key);
                window.location.reload();
              } catch (e) {
                setError(e instanceof Error ? e.message : "خطای ورود");
                setBusy(false);
              }
            }}
          >
            <label>
              کلید ورود
              <input
                name="key"
                dir="ltr"
                type="password"
                autoComplete="current-password"
                required
                maxLength={128}
              />
            </label>
            <button disabled={busy}>
              {busy ? "در حال ورود…" : "ورود به پنل"}
            </button>
            <div role="alert">{error}</div>
          </form>
          <details>
            <summary>کلید مدیر را از کجا بگیرم؟</summary>
            <p>این فرمان را روی سرور اجرا کنید.</p>
            <code dir="ltr">./omni admin-key</code>
          </details>
        </div>
      </section>
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
