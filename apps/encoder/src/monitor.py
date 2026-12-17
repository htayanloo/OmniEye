"""Sample authorized camera snapshots and record confirmed observations."""
import http.cookiejar
import json
import math
import os
import time
import urllib.error
import urllib.request

from portrait import portrait
from encode import Encoder, MODEL, VERSION, Rejected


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


def identify(db, vector, threshold):
    rows = db.execute("""
        SELECT p.id,p.revision,max(1 - (e.embedding <=> %s::vector)) AS score
        FROM face_embeddings e JOIN person_photos f ON f.id=e.photo_id
        JOIN people p ON p.id=f.person_id
        WHERE e.model=%s AND e.model_version=%s
        GROUP BY p.id ORDER BY score DESC, p.id LIMIT 2
    """, (str(vector), MODEL, VERSION)).fetchall()
    return choose(rows, threshold)


def observations(db, encoder, jpeg, zones, threshold, unmatched=None, archive=None):
    image, faces = encoder.detect(jpeg)
    h, w = image.shape[:2]
    found = {}
    if faces is not None:
        for face in faces:
            zone = zone_at(zones, face, w, h)
            if zone is None:
                continue
            match = identify(db, encoder.feature(image, face), threshold)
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
            if not match and unmatched is not None:
                unmatched.add(zone)
            if match:
                person, score = match
                # A person cannot occupy two locations in the same frame.
                found[person] = None if person in found else (zone, score)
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
        try:
            return self.request("snapshot", {"stream": stream})
        except urllib.error.HTTPError as error:
            if error.code != 401:
                raise
            self.request("session", os.environ["ADMIN_KEY"])
            return self.request("snapshot", {"stream": stream})


def update_health(db, camera, revision, failed, unmatched=False):
    db.execute("""
        INSERT INTO camera_health AS h(camera_id, revision, failures, unmatched_at)
        SELECT id, revision, %s, CASE WHEN %s THEN now() END FROM cameras
        WHERE id=%s AND revision=%s AND data->>'enabled'='true'
        ON CONFLICT(camera_id) DO UPDATE SET
          revision=excluded.revision, checked_at=now(),
          failures=CASE WHEN excluded.failures=0 OR h.revision<>excluded.revision
                   THEN excluded.failures ELSE least(3,h.failures+1) END,
          offline_since=CASE WHEN excluded.failures=1 AND h.revision=excluded.revision
                        AND h.failures>=2 THEN coalesce(h.offline_since,now()) END,
          unmatched_at=CASE WHEN h.revision<>excluded.revision THEN excluded.unmatched_at
                        WHEN h.unmatched_at>now()-interval '5 minutes' THEN h.unmatched_at
                        ELSE coalesce(excluded.unmatched_at,h.unmatched_at) END
    """, (int(failed), unmatched, camera, revision))


def sample(db, encoder, client, threshold, camera, revision, stream, zones):
    before, after = set(), set()
    try:
        jpeg = client.snapshot(stream)
        archive = []
        first = observations(db, encoder, jpeg, zones, threshold, before, archive)
        if archive:
            db.execute("SELECT archive_capture(%s,%s,%s,%s::jsonb)",
                       (camera, revision, jpeg, json.dumps(archive, allow_nan=False)))
        second = {}
        if first or before:
            second = observations(db, encoder, client.snapshot(stream), zones, threshold, after)
    except urllib.error.HTTPError as error:
        if error.code in (502, 504):
            update_health(db, camera, revision, True)
        raise
    update_health(db, camera, revision, False, bool(before & after))
    return record(db, camera, revision, first, second)


def monitor(db, encoder, client, threshold):
    if not db.execute("SELECT pg_try_advisory_lock(91360281)").fetchone()[0]:
        raise RuntimeError("another monitor is running")
    while True:
        cameras = db.execute("""
            SELECT id,revision,data->>'stream',data->'zones' FROM cameras WHERE data->>'enabled'='true'
            AND coalesce(data->>'kind','rtsp')='rtsp' ORDER BY id
        """).fetchall()
        for camera, revision, stream, zones in cameras:
            try:
                count = sample(db, encoder, client, threshold, camera, revision, stream, zones)
                if count:
                    print(f"camera_id={camera} events={count}")
            except (OSError, Rejected, encoder.cv.error) as error:
                print(f"camera_id={camera} error={type(error).__name__} status={getattr(error, 'code', '-')}")
        time.sleep(2)


if __name__ == "__main__":
    import psycopg
    threshold = float(os.environ.get("MATCH_THRESHOLD", "0.55"))
    if not 0 < threshold <= 1:
        raise ValueError("MATCH_THRESHOLD must be in (0,1]")
    with psycopg.connect(os.environ["DATABASE_URL"], autocommit=True) as db:
        monitor(db, Encoder(), CameraClient(), threshold)
