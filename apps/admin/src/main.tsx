import { Resources } from "./Resources.tsx";
import { Building } from "./Building.tsx";
import { EngineSettings } from "./Engines.tsx";
import { Desks } from "./Desks.tsx";
import { createDesk } from "./deskModel.ts";
import { roleLabel } from "./roleLabel.ts";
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
  framePoint,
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
import { request, connected, persist, login } from "./api.ts";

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
  const [deskMode, setDeskMode] = useState(false);
  const desks = camera.desks ?? [];
  const areas = deskMode ? desks : camera.zones;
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
          identify(me.id === 0 ? { ...me, name: "Primary administrator" } : me);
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
  function open(i: number, all = list) {
    profiles([]);
    verify(undefined);
    retest(false);
    setDeskMode(false);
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
      report(error instanceof Error ? error.message : "Request failed.");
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
      play(auto || !!full?.enabled);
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
      notify("“" + camera.name + "” saved. Enter the next camera.");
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
          ? "Camera deleted."
          : connected
            ? "Camera saved."
            : "Saved in this browser.",
      );
    }
  }
  async function save(all: Camera[], i: number, again = false, live = false) {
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
        if (live && saved) {
          setList(all);
          select(i);
          set({ ...saved, image: camera.image });
          verify(undefined);
          retest(false);
          play(true);
          notify("Camera saved. Draw areas and save again to apply them.");
          return;
        }
        afterSave(all, i, again);
      } catch (e) {
        notify(e instanceof Error ? e.message : "Could not save");
      } finally {
        wait(false);
      }
      return;
    }
    try {
      localStorage.setItem(key, JSON.stringify(all));
    } catch {
      notify("Insufficient browser storage. Choose a smaller image.");
      return;
    }
    afterSave(all, i, again);
  }
  function changeKind(kind: Camera["kind"]) {
    if (camera.kind === kind) return;
    if (
      (camera.image || camera.zones.length || desks.length || camera.stream) &&
      !confirm(
        "Changing camera type clears the address, image, zones and desks in this form. Continue?",
      )
    )
      return;
    profiles([]);
    setDeskMode(false);
    patch({ kind, stream: "", image: "", zones: [], desks: [] });
    label("");
    move(null);
  }
  function submit(again = false, live = false) {
    if (blocked) return notify("Check the camera image first.");
    if (desks.some(d => !d.name.trim()) ||
        new Set(desks.map(d => d.name.trim().toLowerCase())).size !== desks.length)
      return notify("Give each desk a unique name.");
    if (!camera.name.trim()) return notify("Enter a camera name.");
    if (camera.kind === "rtsp" && !validStream(camera.stream))
      return notify("Enter a valid RTSP address without credentials.");
    if (
      camera.kind === "rtsp" &&
      list.some((c, i) => i !== index && c.stream === camera.stream)
    )
      return notify("This address already exists.");
    const next = list.slice(),
      i = index < 0 ? list.length : index;
    next[i] = camera;
    save(next, i, again, live);
  }
  function position(e: React.PointerEvent<SVGSVGElement>) {
    return framePoint(e.currentTarget.getBoundingClientRect(), e.clientX, e.clientY);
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
      notify("Cannot read image.");
    }
  }
  if (loading) return <p className="login">Checking session…</p>;
  if (locked) return <Login />;
  const preview = drag && rectangle(...drag);
  const overlay = (
    <>
      <svg
        viewBox="0 0 1 1"
        preserveAspectRatio="none"
        onPointerDown={(e) => {
          if (!e.isPrimary || e.button !== 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          const start = position(e);
          move([start, start]);
        }}
        onPointerMove={(e) => {
          if (drag && e.isPrimary)
            move([drag[0], position(e)]);
        }}
        onLostPointerCapture={() => move(null)}
        onPointerCancel={() => move(null)}
        onPointerUp={(e) => {
          if (!drag || !e.isPrimary) return;
          const box = rectangle(drag[0], position(e));
          move(null);
          if (box) {
            if (areas.length >= 128) return notify("Maximum 128 areas per type.");
            if (deskMode) {
              patch({ desks: [...desks, createDesk(box, zone, desks)] });
            } else {
              patch({ zones: [...camera.zones, {
                ...box, name: zone.trim() || "Zone " + (camera.zones.length + 1),
              }] });
            }
            label("");
          }
        }}
      >
        {[...areas, preview].map(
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
      {areas.map((z, i) => (
        <span
          key={i}
          style={{
            left: z.x * 100 + "%",
            top: z.y * 100 + "%",
          }}
        >
          {deskMode ? z.name : i + 1}
        </span>
      ))}
    </>
  );
  const content = (
    <>
      {page === "users" && user.role === "admin" ? (
        <Accounts current={user.id} />
      ) : page === "resources" && user.role === "admin" ? (
        <Resources manage={() => navigate("cameras")} />
      ) : page === "building" && user.role === "admin" ? (
        <Building manage={() => navigate("cameras")} />
      ) : page === "desks" && user.role === "admin" ? (
        <Desks manage={() => navigate("cameras")} />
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
                      {index < 0 ? "Add camera" : list[index].name}
                      <button
                        className="ghost"
                        aria-label="Close"
                        onClick={closeEditor}
                      >
                        <Icon name="close" />
                      </button>
                    </h2>
                    <div
                      className="source-picker"
                      role="group"
                      aria-label="Camera type"
                    >
                      <button
                        aria-pressed={camera.kind === "rtsp"}
                        onClick={() => changeKind("rtsp")}
                      >
                        <Icon name="camera" /> Network
                      </button>
                      <button
                        aria-pressed={camera.kind === "webcam"}
                        onClick={() => changeKind("webcam")}
                      >
                        <Icon name="monitor" /> This device’s webcam
                      </button>
                    </div>
                    <div
                      className={
                        camera.kind === "webcam" ? "fields local" : "fields"
                      }
                    >
                      <label>
                        Camera name
                        <input
                          value={camera.name}
                          placeholder="Main entrance"
                          onChange={(e) => patch({ name: e.target.value })}
                        />
                      </label>
                      <label>
                        Role
                        <select
                          value={camera.role}
                          onChange={(e) => patch({ role: e.target.value })}
                        >
                          {["ورود", "خروج", "حضور"].map((x) => (
                            <option key={x} value={x}>{roleLabel(x)}</option>
                          ))}
                        </select>
                      </label>
                      {camera.kind === "rtsp" && (
                        <label>
                          {connected
                            ? "Camera IP or RTSP address"
                            : "RTSP or RTSPS address"}
                          <input
                            dir="ltr"
                            placeholder={
                              connected
                                ? "192.168.1.20 or rtsp://host/live"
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
                          Use Dahua path · Channel 1
                        </button>
                      )}
                    {camera.kind === "rtsp" &&
                      paths.length === 1 &&
                      paths[0].endsWith(":554/") && (
                        <small>
                          Checking the default RTSP path. If no image
                          appears, complete the stream address above.
                        </small>
                      )}
                    {camera.kind === "rtsp" && paths.length > 1 && (
                      <label>
                        Suggested camera paths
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
                              Saved username{" "}
                              <bdi>{list[index].username}</bdi> · Password retained.
                            </span>
                          )}
                          <button
                            className="ghost"
                            onClick={() => {
                              play(false);
                              retest(true);
                            }}
                          >
                            Retest and change credentials
                          </button>
                        </div>
                      )
                    )}
                    <div className="camera-controls">
                      <label className="toggle">
                        <input
                          type="checkbox"
                          role="switch"
                          aria-label="Camera enabled"
                          checked={camera.enabled}
                          onChange={(e) => patch({ enabled: e.target.checked })}
                        />
                        {camera.enabled ? "Active" : "Inactive"}
                      </label>
                      {index >= 0 && camera.enabled !== list[index].enabled ? (
                        <span>
                          Save the camera to apply status changes.
                        </span>
                      ) : camera.kind === "webcam" ? (
                        <span>
                          {camera.enabled
                            ? "Test in browser · No server monitoring"
                            : "Webcam disabled."}
                        </span>
                      ) : connected && !camera.enabled ? (
                        <span>Image capture and monitoring disabled.</span>
                      ) : null}
                    </div>
                    {connected && camera.kind === "rtsp" && (
                      <details key={camera.id}>
                        <summary>Overhead camera placement</summary>
                        <p>Choose a point where both eyes are visible. Place the attendance zone
                        farther from the wall if the camera mostly sees the top of the head.
                        Check the face size and lighting in live video before saving.</p>
                        <MountAngle />
                      </details>
                    )}
                    {connected && camera.kind === "rtsp" && (
                      <EngineSettings value={camera.engines} change={engines => patch({ engines })} />
                    )}
                    {camera.kind === "rtsp" && connected ? (
                      <div className="source-picker area-picker" role="group" aria-label="Area type">
                        {[false, true].map(mode => (
                          <button key={String(mode)} aria-pressed={deskMode === mode}
                            onClick={() => { play(true); setDeskMode(mode); label(""); move(null); }}>
                            {mode ? "Desk areas" : "Attendance zones"} ({mode ? desks.length : camera.zones.length})
                          </button>
                        ))}
                      </div>
                    ) : <h3 className="zones">Attendance zones ({camera.zones.length})</h3>}
                    {deskMode && camera.engines?.desks === false && (
                      <p role="status">Desk occupancy is off. You can edit areas now and enable monitoring under Camera engines.</p>
                    )}
                    <p>{deskMode
                      ? "Drag a box around the upper body of each seated person. Keep walkways outside the boxes."
                      : "Drag on the camera image to draw an attendance zone."} Save the camera to apply changes.</p>
                    <div className="row">
                      {!connected && (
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
                          "Change image"
                        ) : (
                          <>
                            <strong>
                              Drop a reference image here or select one
                            </strong>
                            <span>to draw zones · JPG, PNG or WebP</span>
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
                      )}
                        <input
                          aria-label={deskMode ? "Next desk name" : "Next zone name"}
                          placeholder={deskMode ? "Next desk name" : "Next zone name"}
                          maxLength={64}
                          value={zone}
                          onChange={(e) => label(e.target.value)}
                        />
                    </div>
                    {camera.kind === "webcam" && camera.enabled && (
                      <Webcam key={index} overlay={overlay} />
                    )}
                    {connected && camera.kind === "rtsp" && (
                      !camera.enabled ? <p>Enable the camera to view live video.</p>
                      : blocked ? <p>Verify the camera connection to enable live drawing.</p>
                      : needsCheck || !canPreview(camera, list[index]) ? (
                        <button disabled={busy} onClick={() => submit(false, true)}>
                          Save camera and open live editor
                        </button>
                      ) : (
                        <Preview key={index + ":" + camera.stream} stream={camera.stream}
                          editor={{ running: playing, run: play, deskMode, overlay }} />
                      )
                    )}
                    {!connected && camera.image && (
                      <div className="frame">
                        <img src={camera.image} alt="Reference image" />
                        {overlay}
                      </div>
                    )}
                    {deskMode ? desks.map((desk, i) => (
                      <div className="row" key={desk.id}>
                        <input aria-label={"Desk " + (i + 1) + " name"} maxLength={64}
                          value={desk.name} onChange={e => patch({ desks: desks.map(d =>
                            d.id === desk.id ? { ...d, name: e.target.value } : d) })} />
                        <button className="ghost" onClick={() => {
                          if (confirm("Remove this desk from monitoring and reports when saved?"))
                            patch({ desks: desks.filter(d => d.id !== desk.id) });
                        }}>Remove desk</button>
                      </div>
                    )) : camera.zones.map((z, i) => (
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
                          Delete zone
                        </button>
                      </div>
                    ))}
                    <footer>
                      <button disabled={blocked} onClick={() => submit()}>
                        <Icon name="check" />
                        Save camera
                      </button>
                      {index < 0 && (
                        <button
                          className="save-another"
                          disabled={blocked}
                          onClick={() => submit(true)}
                        >
                          <Icon name="plus" />
                          Save and add another
                        </button>
                      )}
                      {index >= 0 && (
                        <button
                          className="ghost"
                          onClick={() => {
                            if (confirm("Delete the camera and its zones?"))
                              save(
                                list.filter((_, i) => i !== index),
                                -1,
                              );
                          }}
                        >
                          Delete camera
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
        <h1>Manage cameras</h1>
        <small>Local edition</small>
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
          <strong>Attendance management</strong>
        </div>
        <div className="login-body">
          <h2>
            <Icon name="lock" />
            Sign in
          </h2>
          <p>Enter your personal access key or the primary administrator key.</p>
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
                setError(e instanceof Error ? e.message : "Sign-in failed");
                setBusy(false);
              }
            }}
          >
            <label>
              Access key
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
              {busy ? "Signing in…" : "Sign in"}
            </button>
            <div role="alert">{error}</div>
          </form>
          <details>
            <summary>Where can I get the administrator key?</summary>
            <p>Run this command on the server.</p>
            <code dir="ltr">./omni admin-key</code>
          </details>
        </div>
      </section>
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<App />);

function MountAngle() {
  const [values,set] = useState(["3","1.6","3"]);
  const [mount,eyes,distance] = values.map(Number);
  const angle = Math.atan2(mount-eyes,distance)*180/Math.PI;
  return <div>
    {["Camera height","Eye height","Horizontal distance"].map((label,i)=>
      <label key={label}>{label} (m)
        <input type="number" min="0" step="0.1" value={values[i]}
          onChange={e=>set(values.map((v,j)=>j===i?e.target.value:v))}/>
      </label>)}
    <output>{mount>=eyes && eyes>0 && distance>0
      ? "Downward angle at the face: "+angle.toFixed(1)+"° · "+
        (angle>30?"Try a more distant crossing point or a lower mount.":"Check visibility with a walking test.")
      : "Enter positive measurements with the camera at or above eye level."}</output>
  </div>;
}
