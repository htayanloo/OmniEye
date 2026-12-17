"""Process authorized webcam frames sequentially. Never write photos, embeddings or events."""
from portrait import portrait
import json
import os
import sys

from encode import Encoder, MODEL, VERSION, Rejected
from monitor import identify


def head_pose(face):
    # Project onto the eye line and its perpendicular to compensate for roll.
    # Directions refer to the subject in the original, unmirrored frame.
    x1, y1, x2, y2, nx, ny, lx, ly, rx, ry = map(float, face[4:14])
    dx, dy = x2 - x1, y2 - y1
    span = dx * dx + dy * dy
    if span < 12 ** 2:
        return "unknown", None
    ex, ey = (x1 + x2) / 2, (y1 + y2) / 2
    vertical = ((ly + ry) / 2 - ey) * dx - ((lx + rx) / 2 - ex) * dy
    if vertical < .35 * span:
        return "unknown", None
    yaw = ((nx - ex) * dx + (ny - ey) * dy) / span
    pitch = ((ny - ey) * dx - (nx - ex) * dy) / vertical
    if abs(yaw) > .17:
        return ("left" if yaw > 0 else "right"), None
    if pitch < .44:
        return "up", pitch
    if pitch > .68:
        return "down", pitch
    return "front", pitch


def pose_frame(encoder, jpeg):
    image, faces = encoder.detect(jpeg)
    h, w = image.shape[:2]
    if faces is None or not len(faces):
        return {"direction": "none"}
    if len(faces) > 1:
        return {"direction": "multiple"}
    face = faces[0]
    x, y, width, height = map(float, face[:4])
    left, top = max(0, x / w), max(0, y / h)
    direction, pitch = head_pose(face)
    return dict(direction=direction, pitchRatio=pitch, x=left, y=top,
                width=min(1, (x + width) / w) - left,
                height=min(1, (y + height) / h) - top)


def inspect_frame(db, encoder, jpeg, threshold, thumbnails=False):
    image, faces = encoder.detect(jpeg)
    h, w = image.shape[:2]
    gallery = db.execute("""
        SELECT count(DISTINCT f.person_id) FROM face_embeddings e
        JOIN person_photos f ON f.id=e.photo_id
        WHERE e.model=%s AND e.model_version=%s
    """, (MODEL, VERSION)).fetchone()[0]
    output = {"gallery": gallery, "faces": [], "truncated": False}
    if faces is None:
        return output
    output["truncated"] = len(faces) > 10
    for face in faces[:10]:
        x, y, width, height = map(float, face[:4])
        left, top = max(0, x/w), max(0, y/h)
        right, bottom = min(1, (x+width)/w), min(1, (y+height)/h)
        if right <= left or bottom <= top:
            continue
        result = dict(x=left, y=top, width=right-left, height=bottom-top,
                      name=None, id=None, score=None)
        if gallery:
            match = identify(db, encoder.feature(image, face), threshold)
            if match:
                (person, revision), score = match
                row = db.execute("SELECT name FROM people WHERE id=%s AND revision=%s",
                                 (person, revision)).fetchone()
                if row:
                    result.update(name=row[0], id=person, score=score)
        if thumbnails:
            result["portrait"] = portrait(encoder.cv, image, left*w, top*h,
                                          (right-left)*w, (bottom-top)*h)
        output["faces"].append(result)
    return output


def serve(db, encoder, threshold, source, sink):
    while header := source.read(4):
        flags = int.from_bytes(header, "big")
        size = flags & 0x3fffffff
        pose_only = bool(flags & 0x40000000)
        thumbnails = bool(flags & 0x80000000)
        if len(header) != 4 or not 0 < size <= 16 * 1024 * 1024:
            raise ValueError("invalid input length")
        jpeg = source.read(size)
        if len(jpeg) != size:
            raise EOFError("incomplete frame")
        try:
            if pose_only:
                result = pose_frame(encoder, jpeg)
            else:
                with db.transaction():
                    db.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
                    result = inspect_frame(db, encoder, jpeg, threshold, thumbnails)
            payload = json.dumps(result, allow_nan=False).encode()
            del result
        except (Rejected, encoder.cv.error):
            payload = b""
        del jpeg
        sink.write(len(payload).to_bytes(4, "big"))
        sink.write(payload)
        sink.flush()
        del payload


def main():
    import psycopg
    threshold = float(os.environ.get("MATCH_THRESHOLD", "0.55"))
    if not 0 < threshold <= 1:
        raise ValueError("invalid threshold")
    encoder = Encoder()
    with psycopg.connect(os.environ["DATABASE_URL"], connect_timeout=3, autocommit=True) as db:
        serve(db, encoder, threshold, sys.stdin.buffer, sys.stdout.buffer)


if __name__ == "__main__":
    main()
