"""Small per-camera motion state and a read-only in-memory reference gallery."""
import hashlib
import json
import time
import numpy as np

from encode import MODEL, VERSION, Rejected


def changed(reference, current, threshold=12):
    if reference is None or reference.shape != current.shape:
        return True
    # Compare against the last analyzed frame, so slow movement accumulates.
    delta = np.abs(current.astype(np.int16) - reference)
    # A small face can be a tiny fraction of a wide shot. Count local changes.
    mask = delta >= threshold
    if mask.sum() < 5:
        return False
    h, w = mask.shape
    tiles = np.add.reduceat(mask, np.arange(0, h, 8), axis=0)
    return bool((np.add.reduceat(tiles, np.arange(0, w, 8), axis=1) >= 5).any())


class Motion:
    def __init__(self):
        self.digest = self.reference = None
        self.skipped = self.analyzed = 0
        self.checked_at = 0.0

    def accept(self, cv, jpeg, *, confirm=False, recheck=False):
        digest = hashlib.blake2b(jpeg, digest_size=16).digest()
        if self.digest == digest:
            self.skipped += 1
            return False
        small = cv.imdecode(np.frombuffer(jpeg, np.uint8), cv.IMREAD_REDUCED_GRAYSCALE_8)
        if small is None:
            raise Rejected("invalid_image")
        # Never count a repeated JPEG as another identity observation. During
        # confirmation keep subtle changes in a stationary face.
        # Revalidate a stationary desk occupant only on a new JPEG.
        due = recheck and time.monotonic() - self.checked_at >= 5
        if not due and not changed(self.reference, small, threshold=7 if confirm else 12):
            self.skipped += 1
            return False
        self.digest, self.reference = digest, small
        self.checked_at = time.monotonic()
        self.analyzed += 1
        return True


class Gallery:
    def __init__(self):
        self.key = None
        self.checked = -1e9
        self.people = []

    def refresh(self, db):
        now = time.monotonic()
        if now - self.checked < 1:
            return False
        source = """
            FROM face_embeddings e JOIN person_photos f ON f.id=e.photo_id
            JOIN people p ON p.id=f.person_id
            WHERE e.model=%s AND e.model_version=%s ORDER BY p.id,f.id
        """
        # Photos and embeddings are immutable. Revisions also cover name edits.
        key = db.execute("SELECT p.id,p.revision,f.id " + source,
                         (MODEL, VERSION)).fetchall()
        if key == self.key:
            self.checked = now
            return False
        rows = db.execute("SELECT p.id,p.revision,f.id,e.embedding::text " + source,
                          (MODEL, VERSION)).fetchall()
        self.people, starts = [], []
        for i, (person, rev, _, _) in enumerate(rows):
            if not self.people or self.people[-1] != (person, rev):
                self.people.append((person, rev))
                starts.append(i)
        self.starts = starts
        self.matrix = np.asarray([json.loads(r[3]) for r in rows], dtype=np.float32)
        if rows:
            self.matrix /= np.maximum(np.linalg.norm(self.matrix, axis=1, keepdims=True), 1e-12)
        self.key = [r[:3] for r in rows]
        self.checked = now
        return True

    def candidates(self, feature):
        if not self.people:
            return []
        values = self.matrix @ np.asarray(feature, dtype=np.float32)
        scores = np.maximum.reduceat(values, self.starts)
        return [(*self.people[i], float(scores[i])) for i in np.argsort(-scores, kind="stable")[:2]]


class Tracks:
    """Track detections, never use a track number as proof of identity."""
    def __init__(self):
        import supervision as sv
        self.sv = sv
        self.tracker = sv.ByteTrack(track_activation_threshold=.85, lost_track_buffer=15,
                                    frame_rate=4, minimum_consecutive_frames=1)
        self.recent = {}
        self.last = 0

    def update(self, faces):
        now = time.monotonic()
        if now - self.last > 3:
            self.tracker.reset()
            self.recent.clear()
        self.last = now
        self.recent = {k: v for k, v in self.recent.items() if now - v[0] < 2}
        if faces is None or not len(faces):
            self.recent.clear()
            return {}
        boxes = faces[:, :4].copy()
        boxes[:, 2:] += boxes[:, :2]
        detections = self.sv.Detections(xyxy=boxes, confidence=faces[:, 14],
                                       class_id=np.zeros(len(faces), dtype=int),
                                       data={"index": np.arange(len(faces))})
        tracked = self.tracker.update_with_detections(detections)
        if not len(tracked):
            return {}
        return dict(zip(tracked.data["index"], tracked.tracker_id))

    def skip(self, track, patch, zone):
        if track is None or track not in self.recent:
            return False
        _, previous, old_zone = self.recent[track]
        return zone == old_zone and not changed(previous, patch)


def quality(cv, crop, face):
    # Prefer large, sharp, well-lit crops with both eyes visible.
    sharpness = cv.Laplacian(crop, cv.CV_32F).var()
    light = 1 - abs(float(crop.mean()) - 128) / 160
    eyes = abs(float(face[6] - face[4]))
    return float(face[14]) * light * eyes * (1 + min(float(sharpness), 400) / 400)
