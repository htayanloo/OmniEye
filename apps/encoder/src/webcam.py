"""Webcam tests are read-only. Only dashboard cameras can emit scene metadata."""
import scene
import struct
from portrait import portrait
from collections import OrderedDict
from pipeline import Gallery, Motion
import json
import os
import sys

from encode import Encoder, MODEL, VERSION, Rejected, head_pose, side_view
from monitor import identify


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


def inspect_frame(db, encoder, jpeg, threshold, thumbnails=False, cache=None, objects=False):
    image, faces = encoder.detect(jpeg, live=True)
    h, w = image.shape[:2]
    gallery = len(cache.people) if cache is not None else db.execute("""
        SELECT count(DISTINCT f.person_id) FROM face_embeddings e
        JOIN person_photos f ON f.id=e.photo_id
        WHERE e.model=%s AND e.model_version=%s
    """, (MODEL, VERSION)).fetchone()[0]
    output = {"gallery": gallery, "faces": [], "truncated": False}
    if objects:
        output["objects"] = scene.detect(encoder, image)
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
        if gallery or thumbnails:
            feature = encoder.feature(image, face)
        if gallery:
            match = identify(cache if cache is not None else db, feature, threshold, alternative=side_view(encoder, image, face))
            if match:
                (person, revision), score = match
                row = db.execute("SELECT name FROM people WHERE id=%s AND revision=%s",
                                 (person, revision)).fetchone()
                if row:
                    result.update(name=row[0], id=person, score=score)
        if thumbnails:
            if result["id"] is None:
                result["feature"] = feature
            result["portrait"] = portrait(encoder.cv, image, left*w, top*h,
                                          (right-left)*w, (bottom-top)*h)
        output["faces"].append(result)
    return output


def serve(db, encoder, threshold, source, sink):
    recent = OrderedDict()
    gallery = Gallery()
    while header := source.read(4):
        flags = int.from_bytes(header, "big")
        size = flags & 0x07ffffff
        objects = bool(flags & 0x10000000)
        faces = not bool(flags & 0x08000000)
        pose_only = bool(flags & 0x40000000)
        thumbnails = bool(flags & 0x80000000)
        if len(header) != 4 or not 0 < size <= 16 * 1024 * 1024:
            raise ValueError("invalid input length")
        camera = None
        if flags & 0x20000000:
            camera = source.read(8)
            if len(camera) != 8:
                raise EOFError("incomplete camera metadata")
        jpeg = source.read(size)
        if len(jpeg) != size:
            raise EOFError("incomplete frame")
        try:
            if pose_only:
                result = pose_frame(encoder, jpeg)
            else:
                with db.transaction():
                    db.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
                    if camera is None:
                        result = inspect_frame(db, encoder, jpeg, threshold, thumbnails)
                    else:
                        if faces and gallery.refresh(db):
                            recent.clear()
                        key = (camera, thumbnails, objects, faces)
                        motion, previous = recent.pop(key, (Motion(), None))
                        if motion.accept(encoder.cv, jpeg, recheck=bool(objects and previous and previous["faces"])):
                            if faces:
                                result = inspect_frame(db, encoder, jpeg, threshold, thumbnails, gallery, objects)
                            else:
                                result = dict(faces=[], gallery=0, truncated=False,
                                              objects=scene.detect(encoder, encoder.decode(jpeg)))
                            # Reuse only public box labels. No crops or features in this cache.
                            previous = dict(result, unchanged=True, faces=[
                                {k: v for k, v in face.items() if k not in ("feature", "portrait")}
                                for face in result["faces"]
                            ])
                        else:
                            result = previous
                        recent[key] = motion, previous
                        if len(recent) > 64:
                            recent.popitem(last=False)
            if camera is not None and "objects" in result:
                centers = [scene.center(face) for face in result["faces"]]
                identities = [] if result.get("unchanged") else [face.get("id") for face in result["faces"]]
                visible = scene.sync(db, *struct.unpack(">ii", camera), result["objects"], centers, identities)
                result = dict(result, objects=visible)
            if camera is not None and not result.get("unchanged"):
                scene.building_sighting(db, *struct.unpack(">ii", camera),
                                         [face.get("id") for face in result["faces"]],
                                         result.get("objects", []))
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
