import { describePhoto, photoSummary } from "./photoStatus.ts";
import { Icon } from "./Icon.tsx";
import {
  appendPhotos,
  photoCameras,
  photoLimit,
  type PhotoSource,
} from "./photos.ts";
import { captureCandidate, directions, labels, poseProgress } from "./pose.ts";
import { usePose } from "./usePose.ts";
import { Webcam } from "./Webcam.tsx";
import { CameraEnrollment } from "./CameraEnrollment.tsx";
import type { Camera } from "./model.ts";
import { useCallback, useEffect, useState } from "react";
import { request } from "./api.ts";

type Group = [id: number, revision: number, name: string];
type Person = [...Group, group: number | null, count: number];
type Data = { groups: Group[]; people: Person[] };
const blank = {
  name: "",
  group_id: null as number | null,
  photos: [] as string[],
};

export function Directory({
  cameras,
  photo,
}: {
  cameras: Camera[];
  photo?: string;
}) {
  const sources = photoCameras(cameras);
  const [source, chooseSource] = useState<"upload" | "webcam" | "rtsp">(
    "upload",
  );
  const [cameraId, chooseCamera] = useState("");
  const networkCamera =
    sources.find((c) => String(c.id) === cameraId) ?? sources[0];
  function closeCamera() {
    chooseSource("upload");
    chooseCamera("");
  }
  const [data, setData] = useState<Data>({ groups: [], people: [] });
  const [selected, select] = useState<Person>();
  const [draft, set] = useState(() =>
    photo ? { ...blank, photos: [photo] } : blank,
  );
  const webcam = source === "webcam";
  const [busy, wait] = useState(true);
  const addCapture = useCallback((image: string) => {
    set((current) =>
      current.photos.length >= photoLimit || current.photos.includes(image)
        ? current
        : { ...current, photos: [...current.photos, image] },
    );
  }, []);
  const { setPlayer, live, results } = usePose(
    webcam,
    draft.photos,
    busy,
    addCapture,
  );
  const { covered, remaining } = poseProgress(draft.photos, results);
  const capturing =
    webcam && draft.photos.length < photoLimit && remaining.length > 0;
  const [savedPhotos, setSavedPhotos] = useState<string[]>([]);
  const [statuses, setStatuses] = useState<string[]>([]);
  const [statusError, reportStatus] = useState("");

  const [message, notify] = useState("");
  const [filter, search] = useState("");
  async function run(action: () => Promise<unknown>) {
    wait(true);
    notify("");
    try {
      await action();
    } catch (e) {
      notify(e instanceof Error ? e.message : "Request failed.");
    } finally {
      wait(false);
    }
  }
  function addPhotos(sources: PhotoSource[]) {
    if (!sources.length || busy) return;
    void run(async () => {
      const photos = await appendPhotos(draft.photos, sources);
      set({ ...draft, photos });
      if (photos.length === photoLimit && !webcam) closeCamera();
    });
  }
  function takePhoto(frame: PhotoSource) {
    addPhotos([frame]);
  }
  useEffect(() => {
    reportStatus("");
    setStatuses([]);
    if (!selected || !savedPhotos.length) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let attempts = 0;
    async function check() {
      try {
        const res = await request(
          `people/${selected![0]}/${selected![1]}/status`,
          "GET",
          undefined,
          controller.signal,
        );
        const states: string[] = await res.json();
        if (controller.signal.aborted) return;
        setStatuses(states);
        if (states.includes("pending")) {
          attempts++;
          if (attempts === 20)
            reportStatus(
              "Processing is taking longer than usual. If this continues, check the service status.",
            );
          timer = setTimeout(check, attempts < 20 ? 1500 : 10000);
        } else reportStatus("");
      } catch (e) {
        if (!controller.signal.aborted)
          reportStatus(
            e instanceof Error ? e.message : "Could not load photo status.",
          );
      }
    }
    void check();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [selected, savedPhotos]);

  async function loadPerson(p: Person) {
    const photos: string[] = await (
      await request(`people/${p[0]}/${p[1]}`)
    ).json();
    closeCamera();
    select(p);
    setSavedPhotos(photos);
    setStatuses([]);
    set({ name: p[2], group_id: p[3], photos });
  }
  function reset() {
    closeCamera();
    select(undefined);
    setSavedPhotos([]);
    set(blank);
    notify("");
  }
  async function refresh() {
    const next: Data = await (await request("directory")).json();
    setData(next);
    return next;
  }
  useEffect(() => {
    void run(refresh);
  }, []);
  function group(g?: Group, remove = false) {
    const label = remove ? undefined : prompt("Group name", g?.[2])?.trim();
    if (remove ? !confirm("Delete this empty group?") : !label) return;
    void run(async () => {
      await request(
        g ? `groups/${g[0]}/${g[1]}` : "groups",
        remove ? "DELETE" : g ? "PUT" : "POST",
        label,
      );
      if (remove && draft.group_id === g?.[0])
        set({ ...draft, group_id: null });
      await refresh();
    });
  }
  function save(remove = false) {
    if (
      remove &&
      !confirm(
        "Delete this person and all their photos, embeddings, attendance records, schedules and corrections?",
      )
    )
      return;
    void run(async () => {
      const response = await request(
        selected ? `people/${selected[0]}/${selected[1]}` : "people",
        remove ? "DELETE" : selected ? "PUT" : "POST",
        remove ? undefined : draft,
      );
      const id: number | undefined = remove ? undefined : await response.json();
      reset();
      try {
        const updated = await refresh();
        const person = updated.people.find((p) => p[0] === id);
        if (person && person[4] > 0) await loadPerson(person);
        notify(remove ? "Person deleted." : "Details saved.");
      } catch {
        notify("Changes saved. Refresh the list to see the result.");
      }
    });
  }
  return (
    <fieldset disabled={busy}>
      <main className="directory">
        <aside>
          <button onClick={reset}>
            <Icon name="plus" /> New person
          </button>
          <h3>People · {data.people.length}</h3>
          <input
            aria-label="Search people"
            placeholder="Search by name"
            value={filter}
            onChange={(e) => search(e.target.value)}
          />
          {data.people
            .filter((p) => p[2].includes(filter.trim()))
            .map((p) => (
              <button
                key={p[0]}
                className={selected?.[0] === p[0] ? "active" : "ghost"}
                onClick={() => run(() => loadPerson(p))}
              >
                {p[2]} · #{p[0]} · {p[4]} Photo
              </button>
            ))}
        </aside>
        <section>
          <div className="row">
            <h2>
              <Icon name="people" />
              {selected ? "Edit person" : "Add person"}
            </h2>
            <button className="ghost" onClick={() => run(refresh)}>
              Refresh list
            </button>
          </div>
          <div className="row">
            <label>
              Full name
              <input
                value={draft.name}
                maxLength={100}
                onChange={(e) => set({ ...draft, name: e.target.value })}
              />
            </label>
            <label>
              Group
              <select
                value={draft.group_id ?? ""}
                onChange={(e) =>
                  set({ ...draft, group_id: Number(e.target.value) || null })
                }
              >
                <option value="">No group</option>
                {data.groups.map(([id, , name]) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="person-photos">
            <h3>
              Profile photos{" "}
              <em aria-live="polite">
                {draft.photos.length.toLocaleString("en-US")} of {photoLimit}
              </em>
            </h3>
            {draft.photos.length < photoLimit ? (
              <>
                <p>
                  Start with a clear front view. Turn to each side, then lower your chin
                  and turn again. Keep both eyes visible. For overhead cameras, add
                  3–4 clear shots from the actual route using Registered camera or Archive.
                  Include only this person.
                </p>
                <small>
                  Selecting Webcam starts the camera and automatically captures one photo
                  per angle. To estimate head pose, live frames and selected photos are sent to
                  this panel’s server. Live frames are not saved.
                </small>
                <div
                  className="source-picker"
                  role="group"
                  aria-label="Photo source"
                >
                  {(
                    [
                      ["upload", "Upload photos"],
                      ["webcam", "Webcam"],
                      ["rtsp", "Registered camera"],
                    ] as const
                  ).map(([id, title]) => (
                    <button
                      key={id}
                      aria-pressed={source === id}
                      onClick={() => {
                        chooseSource(id);
                        notify("");
                      }}
                    >
                      {title}
                    </button>
                  ))}
                </div>
                {source === "upload" && (
                  <input
                    aria-label="Select profile photos"
                    type="file"
                    multiple
                    accept="image/jpeg,image/png,image/webp"
                    onChange={(e) => {
                      const files = Array.from(e.target.files ?? []);
                      e.target.value = "";
                      addPhotos(files);
                    }}
                  />
                )}

                {source === "rtsp" &&
                  (networkCamera ? (
                    <>
                      <label>
                        Network camera
                        <select
                          value={networkCamera.id}
                          onChange={(e) => {
                            chooseCamera(e.target.value);
                            notify("");
                          }}
                        >
                          {sources.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.name}
                            </option>
                          ))}
                        </select>
                      </label>
                      <CameraEnrollment
                        busy={busy} add={addCapture}
                        key={networkCamera.id}
                        stream={networkCamera.stream}
                        takePhoto={takePhoto}
                      />
                    </>
                  ) : (
                    <p role="status">
                      No active network cameras found. Go to Cameras to
                      add or enable a camera.
                    </p>
                  ))}
              </>
            ) : (
              <p role="status">
                Photo limit reached. Remove a photo to replace it.
              </p>
            )}
            {webcam && (
              <div className="pose-progress">
                <strong>
                  {remaining.length
                    ? "Remaining angles"
                    : "All nine angles captured"}
                </strong>
                {Object.entries(directions).map(([key, title]) => {
                  const done = !remaining.includes(key);
                  return (
                    <span
                      key={key}
                      data-done={done}
                      data-current={key === live?.direction}
                    >
                      {done ? "✓ " : ""}
                      {title}
                    </span>
                  );
                })}
                <div role="status">
                  {!remaining.length
                    ? "Photos ready. Review them and select “Save person” to continue."
                    : !capturing
                      ? "Remove a photo to capture another angle."
                      : live?.direction === "unavailable"
                        ? "Pose detection unavailable. Retrying…"
                        : live?.direction === "multiple"
                          ? "Only one person should be in view."
                          : live && captureCandidate(live, remaining)
                            ? "Hold still for a moment…"
                            : live && remaining.includes(live.direction)
                              ? (live.y ?? 1) <= 0.01
                                ? "Move down slightly to leave space above your head."
                                : "Center your entire face in the frame."
                              : remaining[0] === "up"
                                ? "Face the camera, lift your chin slightly and hold for one second."
                                : (live &&
                                  covered.has(live.direction) &&
                                  live.direction in directions
                                    ? "Angle captured. "
                                    : "") +
                                  "Turn your head slowly and pause at each angle. Suggested angle “" +
                                  directions[
                                    remaining[0] as keyof typeof directions
                                  ] +
                                  "”"}
                </div>
              </div>
            )}
            <div className={capturing ? "capture-layout" : undefined}>
              {capturing && <Webcam onPlayer={setPlayer} pose={live} />}
              {webcam && !draft.photos.length && (
                <div className="empty-photos">
                  Captured photos appear here.
                </div>
              )}
              {draft.photos.length > 0 && (
                <div className="photo-strip" data-mirror={webcam}>
                  {draft.photos.map((src, i) => {
                    const status = describePhoto(src, savedPhotos, statuses);
                    return (
                      <div key={i}>
                        <img src={src} alt={`Image ${i + 1}`} />
                        {webcam && (
                          <b className="photo-direction">
                            {labels[results.get(src)!] ?? "Check angle…"}
                          </b>
                        )}
                        <span className="photo-state" data-state={status.state}>
                          {status.label}
                        </span>
                        <button
                          className="ghost"
                          aria-label={`Remove photo ${i + 1}`}
                          onClick={() => {
                            set({
                              ...draft,
                              photos: draft.photos.filter((_, j) => i !== j),
                            });
                            notify("");
                          }}
                        >
                          Delete
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
            {draft.photos.length > 0 && (
              <>
                <p role="status">
                  {photoSummary(draft.photos, savedPhotos, statuses)}
                </p>
                {statusError && (
                  <p role="alert">
                    {statusError}{" "}
                    <button
                      className="ghost"
                      onClick={() => setSavedPhotos([...savedPhotos])}
                    >
                      Recheck
                    </button>
                  </p>
                )}
              </>
            )}
          </div>
          <footer>
            <button disabled={!draft.name.trim()} onClick={() => save()}>
              Save person
            </button>
            {selected && (
              <button className="ghost" onClick={() => save(true)}>
                Delete person
              </button>
            )}
            <span role="status">{busy ? "Processing…" : message}</span>
          </footer>
          <hr />
          <h3>Manage groups</h3>
          <button onClick={() => group()}>＋ New group</button>
          {data.groups.map((g) => (
            <div key={g[0]} className="row">
              <strong>{g[2]}</strong>
              <button className="ghost" onClick={() => group(g)}>
                Rename
              </button>
              <button
                className="ghost"
                disabled={data.people.some((p) => p[3] === g[0])}
                onClick={() => group(g, true)}
              >
                Delete group
              </button>
            </div>
          ))}
        </section>
      </main>
    </fieldset>
  );
}
