"""Sample authorized camera snapshots and record confirmed observations."""
import http.cookiejar
import threading
import scene
from encode import unknown_signature, match_threshold
from body_tracks import BodyTracks
from concurrent.futures import ThreadPoolExecutor
from pipeline import Gallery, Motion, Tracks, quality
import json
import math
import os
import time
import urllib.error
import urllib.request

from portrait import portrait
from encode import head_pose, Encoder, MODEL, VERSION, Rejected, side_view


def zone_at(zones, face, width, height):
    x = (float(face[0]) + face[2] / 2) / width
    y = (float(face[1]) + face[3] / 2) / height
    if not (0 <= x <= 1 and 0 <= y <= 1):
        return None
    if not zones:
        return ""
    for z in zones:
        if (z["x"] <= x <= z["x"] + z["width"]
                and z["y"] <= y <= z["y"] + z["height"]):
            return z["name"]
    return None


def choose(rows, threshold):
    if not rows or not all(math.isfinite(r[2]) for r in rows):
        return None
    person, revision, score = rows[0]
    if score < threshold or (len(rows) > 1 and score - rows[1][2] < 0.05):
        return None
    return (person, revision), min(score, 1.0)


def candidates(db, vector):
    if isinstance(db, Gallery):
        return db.candidates(vector)
    return db.execute("""
        SELECT p.id,p.revision,max(1 - (e.embedding <=> %s::vector)) AS score
        FROM face_embeddings e JOIN person_photos f ON f.id=e.photo_id
        JOIN people p ON p.id=f.person_id
        WHERE e.model=%s AND e.model_version=%s
        GROUP BY p.id ORDER BY score DESC, p.id LIMIT 2
    """, (str(vector), MODEL, VERSION)).fetchall()


def identify(db, vector, threshold, *, alternative=None):
    rows = candidates(db, vector)
    if not rows or alternative is None or rows[0][2] >= threshold:
        return choose(rows, threshold)
    # Compare both views against the same runner-up margin. Never bypass an
    # ambiguous above-threshold result by retrying with a different view.
    scores = {}
    for person, revision, score in rows + candidates(db, alternative()):
        if not math.isfinite(score):
            return None
        key = (person, revision)
        scores[key] = max(score, scores.get(key, -1.0))
    ranked = sorted(((*key, score) for key, score in scores.items()),
                    key=lambda row: row[2], reverse=True)
    return choose(ranked[:2], threshold)


def observations(db, encoder, jpeg, zones, threshold, unmatched=None, archive=None, *, gallery=None, tracks=None, patches=None, scene_state=None):
    image, faces = encoder.detect(jpeg, live=True)
    h, w = image.shape[:2]
    if scene_state is not None and scene_state.scene_enabled:
        scene_state.objects = scene.detect(encoder, image)
    if scene_state is not None:
        scene_state.resolution = f"{w}×{h}"
        # Keep only geometry from the same sample, independent of attendance zones.
        scene_state.face_centers = [] if faces is None else [
            ((float(f[0]) + float(f[2]) / 2) / w,
             (float(f[1]) + float(f[3]) / 2) / h) for f in faces
        ]
        scene_state.identities = [None] * len(scene_state.face_centers)
    ids = tracks.update(faces) if tracks else {}
    found = {}
    archived = {}
    if faces is not None:
        for index, face in enumerate(faces):
            zone = zone_at(zones, face, w, h)
            location_check = scene_state is not None and bool(scene_state.desks or scene_state.pin or getattr(scene_state,"bodies",None))
            if zone is None and not location_check:
                continue
            track = ids.get(index)
            if tracks:
                x, y, fw, fh = map(int, face[:4])
                crop = image[max(0,y):min(h,y+fh), max(0,x):min(w,x+fw)]
                if not crop.size:
                    continue
                cv = encoder.cv
                patch = cv.cvtColor(cv.resize(crop, (32, 32)), cv.COLOR_BGR2GRAY)
                skip = tracks.skip(track, patch, zone)
                if skip and not location_check:
                    continue
                # Avoid spending a match on a tiny, clipped or washed-out face.
                if fw < 24 or fh < 24 or crop.size < fw*fh*2 or not 16 < patch.mean() < 240:
                    continue
                rank = quality(cv, crop, face)
                if not tracks.usable(track,zone,rank):
                    continue
            feature = encoder.feature(image, face)
            match = identify(gallery if gallery is not None else db, feature, threshold, alternative=side_view(encoder, image, face))
            if location_check and match:
                scene_state.identities[index] = match[0][0]
            if zone is None or (tracks and skip):
                continue
            if archive is not None and len(archive) < 10:
                x, y, fw, fh = map(float, face[:4])
                left, top = max(x, 0), max(y, 0)
                width, height = min(w, x+fw)-left, min(h, y+fh)-top
                if width > 0 and height > 0:
                    row = db.execute("SELECT name FROM people WHERE id=%s AND revision=%s",
                                     match[0]).fetchone() if match else None
                    archive.append(dict(id=match[0][0] if row else None, name=row[0] if row else None,
                                        score=match[1] if row else None, x=left/w, y=top/h,
                                        width=width/w, height=height/h,
                                        portrait=portrait(encoder.cv, image, left, top, width, height)))
                    if tracks:
                        archived[index] = archive[-1]
                        archive[-1]["pose"] = head_pose(face)[0]
                        archive[-1]["quality"] = rank
                        archive[-1]["track_id"] = track
                    if not row:
                        archive[-1]["feature"] = unknown_signature(encoder, image, face, feature)
            if not match and unmatched is not None:
                unmatched.add(zone)
            if match:
                person, score = match
                if tracks and track is not None:
                    patches[(*person, zone)] = (track, patch)
                # A person cannot occupy two locations in the same frame.
                found[person] = None if person in found else (zone, score)
    if isinstance(scene_state, CameraState) and scene_state.bodies is not None:
        direct = len(scene_state.identities)
        hints = scene_state.bodies.update(scene_state.objects, scene_state.face_centers,
                                          scene_state.identities)
        scene_state.tracked = scene_state.identities[direct:]
        for index, person_id in hints.items():
            if index in archived and archived[index]["id"] is None:
                archived[index]["suggestion"] = person_id
    return {(*person, item[0]): item[1] for person, item in found.items() if item}


def record(db, camera, revision, first, second):
    written = 0
    for person, version, zone in first.keys() & second.keys():
        key = (person, version, zone)
        score = min(first[key], second[key])
        written += db.execute("""
            INSERT INTO attendance_events
                (person_id,camera_id,camera_revision,camera_name,role,zone,similarity,model_version)
            SELECT p.id,c.id,c.revision,c.data->>'name',c.data->>'role',%s,%s,%s
            FROM people p CROSS JOIN cameras c
            WHERE p.id=%s AND p.revision=%s AND c.id=%s AND c.revision=%s AND c.data->>'enabled'='true'
            AND coalesce(c.data->>'kind','rtsp')='rtsp'
            AND NOT EXISTS (
                SELECT 1 FROM attendance_events e
                WHERE e.person_id=p.id AND e.camera_id=c.id AND e.zone=%s
                AND e.role=c.data->>'role'
                AND e.observed_at > now() - interval '60 seconds'
            ) FOR SHARE OF p,c
        """, (zone, score, VERSION, person, version, camera, revision, zone)).rowcount
    return written


class CameraClient:
    def __init__(self):
        self.persistent = False
        self.client = urllib.request.build_opener(
            urllib.request.ProxyHandler({}),
            urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()),
        )

    def request(self, path, body=None, method="POST"):
        req = urllib.request.Request(
            "http://127.0.0.1:8080/api/" + path,
            data=json.dumps(body).encode() if body is not None else None,
            headers={"X-OmniEye": "1", "Content-Type": "application/json"},
            method=method,
        )
        with self.client.open(req, timeout=13) as response:
            return response.read()

    def snapshot(self, stream):
        path = "preview" if self.persistent else "snapshot"
        try:
            return self.request(path, {"stream": stream})
        except urllib.error.HTTPError as error:
            if error.code != 401:
                raise
            self.request("session", os.environ["ADMIN_KEY"])
            return self.request(path, {"stream": stream})


def update_health(db, camera, revision, failed, unmatched=False, resolution=None):
    db.execute("""
        INSERT INTO camera_health AS h(camera_id, revision, failures, unmatched_at, resolution)
        SELECT id, revision, %s, CASE WHEN %s THEN now() END, %s::text FROM cameras
        WHERE id=%s AND revision=%s AND data->>'enabled'='true'
        ON CONFLICT(camera_id) DO UPDATE SET
          revision=excluded.revision, checked_at=now(),
          resolution=CASE WHEN h.revision=excluded.revision THEN coalesce(excluded.resolution,h.resolution)
                     ELSE excluded.resolution END,
          failures=CASE WHEN excluded.failures=0 OR h.revision<>excluded.revision
                   THEN excluded.failures ELSE least(3,h.failures+1) END,
          offline_since=CASE WHEN excluded.failures=1 AND h.revision=excluded.revision
                        AND h.failures>=2 THEN coalesce(h.offline_since,now()) END,
          unmatched_at=CASE WHEN h.revision<>excluded.revision THEN excluded.unmatched_at
                        WHEN h.unmatched_at>now()-interval '5 minutes' THEN h.unmatched_at
                        ELSE coalesce(excluded.unmatched_at,h.unmatched_at) END
    """, (int(failed), unmatched, resolution, camera, revision))


class CameraState:
    def __init__(self, engines=None, has_desks=False):
        options = engines or {}
        self.faces = options.get("faces", True)
        self.archive = self.faces and options.get("archive", True)
        self.attendance = self.faces and options.get("attendance", True)
        self.pin = None
        self.resolution = None
        self.desks = has_desks and options.get("desks", True)
        self.scene_enabled = self.desks or options.get("people", True) or options.get("objects", True)
        self.bodies = BodyTracks() if self.faces and (self.desks or options.get("people", True)) else None
        self.motion = Motion()
        self.tracks = Tracks() if self.faces else None
        self.gallery_key = None
        self.objects = None
        self.face_centers = []
        self.identities = []
        self.tracked = []


def archive_best(db, camera, revision, frames):
    # Keep every selected portrait attached to its own original full frame.
    best = {}
    for i, (_, faces) in enumerate(frames):
        for j, face in enumerate(faces):
            quality_score = face.pop("quality", 0)
            track = face.pop("track_id", None)
            key = ("id", face["id"]) if face["id"] is not None else ("unknown", i, j)
            if track is not None and face["id"] is None:
                key = ("track", track)
            if key not in best or quality_score > best[key][0]:
                best[key] = (quality_score, i, face)
    for i, (jpeg, _) in enumerate(frames):
        selected = [f for _, index, f in best.values() if index == i]
        if selected:
            db.execute("SELECT capture_sightings(%s,%s,%s,%s::jsonb) IS NOT NULL",
                       (camera, revision, jpeg, json.dumps(selected, allow_nan=False)))


def sample(db, encoder, client, threshold, camera, revision, stream, zones, *,
           state=None, gallery=None):
    attendance = state is None or state.attendance
    archive = state is None or state.archive
    before, after = set(), set()
    frames, patches = [], {}
    seen = set()

    def inspect(unmatched):
        jpeg = client.snapshot(stream)
        if state is not None:
            if jpeg in seen:
                state.motion.skipped += 1
                return {}
            seen.add(jpeg)
            if not state.motion.accept(encoder.cv, jpeg, confirm=bool(frames),
                                       recheck=not frames and (state.pin or (state.desks and bool(state.face_centers)))):
                return {}
        faces = []
        frames.append((jpeg, faces))
        if state is not None and not state.faces:
            if state.scene_enabled:
                image = encoder.decode(jpeg)
                if hasattr(image, "shape") and isinstance(image.shape, tuple):
                    state.resolution = f"{image.shape[1]}×{image.shape[0]}"
                state.objects = scene.detect(encoder, image)
            return {}
        return observations(db, encoder, jpeg, zones, threshold,
                            unmatched if attendance else None, faces if archive else None,
                            gallery=gallery, tracks=state.tracks if state else None,
                            patches=patches, scene_state=state if len(frames) == 1 else None)

    try:
        first = inspect(before)
        second = inspect(after) if attendance and (first or before) else {}
        pending = first.keys() ^ second.keys() if attendance else set()
        third = inspect(set()) if pending else {}
    except urllib.error.HTTPError as error:
        if error.code in (502, 504):
            update_health(db, camera, revision, True)
        raise
    if state is not None and isinstance(state.resolution, str):
        update_health(db, camera, revision, False, bool(before & after), state.resolution)
    else:
        update_health(db, camera, revision, False, bool(before & after))
    if archive:
        archive_best(db, camera, revision, frames)
    if state is not None and state.objects is not None:
        scene.sync(db, camera, revision, state.objects, state.face_centers,
                   state.identities if frames else ())
    if state is not None and state.pin and frames:
        scene.building_sighting(db, camera, revision, state.identities, state.objects or [],
                                version=state.pin, tracked=state.tracked)
    if not attendance:
        return 0
    written = record(db, camera, revision, first, second)
    singles = {key: first[key] if key in first else second[key] for key in pending}
    written += record(db, camera, revision, singles, third)
    if state:
        for key in (first.keys() & second.keys()) | (pending & third.keys()):
            if key in patches:
                track, patch = patches[key]
                state.tracks.recent[track] = (time.monotonic(), patch, key[2])
    return written


def monitor_enabled(engines, has_desks, pin=None):
    options = engines or {}
    return (options.get("people", True) or options.get("objects", True)
            or (has_desks and options.get("desks", True))
            or (options.get("faces", True) and
                (pin is not None or options.get("attendance", True) or options.get("archive", True))))


def monitor(db, threshold):
    if not db.execute("SELECT pg_try_advisory_lock(91360281)").fetchone()[0]:
        raise RuntimeError("another monitor is running")
    workers = int(os.getenv("MONITOR_WORKERS", "3"))
    if not 1 <= workers <= 16:
        raise ValueError("MONITOR_WORKERS must be 1..16")
    admin = CameraClient()
    admin.request("session", os.environ["ADMIN_KEY"])
    limit = json.loads(admin.request("dashboard", method="GET"))["limit"]
    local = threading.local()

    def poll(row, state, persistent):
        if not hasattr(local, "encoder"):
            local.encoder, local.client, local.gallery = Encoder(), CameraClient(), Gallery()
        local.client.persistent = persistent
        if state.pin != row[6]:
            state.pin = row[6]
            state.motion = Motion()
        if state.faces:
            local.gallery.refresh(db)
        if state.faces and state.gallery_key != local.gallery.key:
            state.motion = Motion()
            state.tracks.recent.clear()
            state.tracks.peaks.clear()
            if state.bodies:
                state.bodies = BodyTracks()
            state.gallery_key = local.gallery.key
        try:
            count = sample(db, local.encoder, local.client, threshold, *row[:4],
                           state=state, gallery=local.gallery)
            if count:
                print(f"camera_id={row[0]} events={count}")
        except (OSError, Rejected, local.encoder.cv.error) as error:
            if getattr(error, "code", None) != 429:
                state.motion = Motion()
                if state.bodies:
                    state.bodies = BodyTracks()
                if state.tracks:
                    state.tracks.recent.clear()
                    state.tracks.peaks.clear()
            print(f"camera_id={row[0]} error={type(error).__name__} status={getattr(error, 'code', '-')}")
        return time.monotonic() + (.25 if persistent else 2)

    # Each camera has at most one outstanding job. Slow cameras do not delay
    # the next round for all the others. Psycopg serializes DB access only.
    states, running, due, modes = {}, {}, {}, {}
    next_refresh = stats = 0
    # Reserve one worker for live feeds when snapshot overflow is needed.
    # A queue of slow RTSP handshakes must not let those feed subscriptions expire.
    concurrency = min(workers, limit)
    with ThreadPoolExecutor(max_workers=concurrency) as pool, \
            ThreadPoolExecutor(max_workers=1) as live_pool:
        while True:
            now = time.monotonic()
            if now >= next_refresh:
                rows = db.execute("""
                    SELECT id,revision,data->>'stream',data->'zones',jsonb_array_length(data->'desks')>0,
                           data->'engines', (SELECT version FROM building_pins
                             WHERE camera_id=cameras.id AND level IS NOT NULL) FROM cameras
                    WHERE data->>'enabled'='true' AND coalesce(data->>'kind','rtsp')='rtsp'
                    ORDER BY id
                """).fetchall()
                rows = [r for r in rows if monitor_enabled(r[5], r[4], r[6])]
                active = {(r[0], r[1]) for r in rows}
                states = {k: v for k, v in states.items() if k in active}
                for key in active:
                    due.setdefault(key, 0)
                due = {k: v for k, v in due.items() if k in active}
                next_refresh = now + 2
            for key, job in list(running.items()):
                if job.done():
                    due[key] = job.result()
                    del running[key], modes[key]
            # Reserve slots for single-frame overflow and interactive use.
            persistent = limit if len(rows) <= limit else limit // 2
            overflow = len(rows) > limit
            slots = max(1, min(concurrency - 1, limit - persistent)) if overflow else concurrency
            busy_snapshots = sum(not live for live in modes.values())
            for i, row in sorted(enumerate(rows), key=lambda pair: due.get(pair[1][:2], 0)):
                key = (row[0], row[1])
                if key not in running and due.get(key, 0) <= now:
                    live = i < persistent
                    if not live and busy_snapshots >= slots:
                        continue
                    if overflow and live and any(modes.values()):
                        continue
                    if len(running) >= concurrency:
                        break
                    if key not in states:
                        states[key] = CameraState(row[5], row[4])
                    executor = live_pool if live and overflow else pool
                    modes[key] = live
                    busy_snapshots += int(not live)
                    running[key] = executor.submit(poll, row, states[key], live)
            if now >= stats:
                print(f"cameras={len(rows)} persistent={min(len(rows), persistent)} "
                      f"analyzed={sum(s.motion.analyzed for s in states.values())} "
                      f"skipped={sum(s.motion.skipped for s in states.values())}")
                stats = now + 60
            time.sleep(.1)


if __name__ == "__main__":
    import psycopg
    threshold = match_threshold()
    if not 0 < threshold <= 1:
        raise ValueError("MATCH_THRESHOLD must be in (0,1]")
    with psycopg.connect(os.environ["DATABASE_URL"], autocommit=True) as db:
        monitor(db, threshold)
