"""One CPU pass over registered photos missing the current embedding."""
import math
import os
import sys
from pathlib import Path

MODEL = "sface"
VERSION = Path(__file__).with_name("model_version.txt").read_text().strip()


class Rejected(ValueError):
    pass


def normalized(values):
    values = list(map(float, values))
    length = math.hypot(*values)
    if len(values) != 128 or not math.isfinite(length) or length <= 1e-12:
        raise ValueError("invalid SFace output")
    return [v / length for v in values]


def single_face(faces):
    if faces is None or len(faces) == 0:
        raise Rejected("no_face")
    if len(faces) != 1:
        raise Rejected("multiple_faces")
    return faces[0]


class Encoder:
    def __init__(self):
        import cv2
        self.cv = cv2
        threads = int(os.environ.get("OMNIEYE_WORKERS") or 1)
        if not 1 <= threads <= 32:
            raise ValueError("OMNIEYE_WORKERS must be 1..32")
        cv2.setNumThreads(threads)
        cv2.ocl.setUseOpenCL(False)
        self.detector = cv2.FaceDetectorYN.create("yunet.onnx", "", (320, 320), 0.9)
        self.recognizer = cv2.FaceRecognizerSF.create("sface.onnx", "")

    def feature(self, image, face):
        aligned = self.recognizer.alignCrop(image, face)
        return normalized(self.recognizer.feature(aligned).ravel())

    def detect(self, jpeg):
        import numpy as np
        image = self.cv.imdecode(np.frombuffer(jpeg, np.uint8), self.cv.IMREAD_COLOR)
        if image is None:
            raise Rejected("invalid_image")
        h, w = image.shape[:2]
        if min(h, w) < 32 or w*h > 16777216:
            raise Rejected("invalid_size")
        # Bound inference cost while retaining the original pixels for crops.
        scale = min(1, 1280 / max(w, h))
        dw, dh = round(w * scale), round(h * scale)
        if min(dw, dh) < 32:
            raise Rejected("invalid_size")
        sample = image if scale == 1 else self.cv.resize(image, (dw, dh), interpolation=self.cv.INTER_AREA)
        self.detector.setInputSize((dw, dh))
        _, faces = self.detector.detect(sample)
        if faces is not None and scale < 1:
            # YuNet returns a box followed by five x/y pairs and a confidence.
            faces[:, :14:2] *= w / dw
            faces[:, 1:14:2] *= h / dh
        return image, faces

    def __call__(self, jpeg):
        image, faces = self.detect(jpeg)
        face = single_face(faces)
        try:
            return self.feature(image, face)
        except ValueError as exc:
            raise Rejected("invalid_feature") from exc


def process(db, encoder=None, *, pending_only=False):
    # Photos are immutable. Recheck existence after inference without holding locks during it.
    cursor = 0
    counts = dict(stored=0, skipped=0, rejected=0)
    upper = db.execute("SELECT coalesce(max(id),0) FROM person_photos").fetchone()[0]
    while cursor < upper:
        row = db.execute("""
            SELECT id,jpeg FROM person_photos p
            WHERE id > %s AND id <= %s AND NOT EXISTS (
              SELECT 1 FROM face_embeddings e WHERE e.photo_id=p.id
              AND e.model=%s AND e.model_version=%s)
            AND (NOT %s OR NOT EXISTS (
              SELECT 1 FROM photo_rejections r WHERE r.photo_id=p.id
              AND r.model=%s AND r.model_version=%s))
            ORDER BY id LIMIT 1
        """, (cursor, upper, MODEL, VERSION, pending_only, MODEL, VERSION)).fetchone()
        if not row:
            break
        cursor, jpeg = row
        if encoder is None:
            encoder = Encoder()
        try:
            vector = encoder(jpeg)
        except Rejected as reason:
            db.execute("""
                INSERT INTO photo_rejections(photo_id,model,model_version,reason)
                SELECT id,%s,%s,%s FROM
                  (SELECT id FROM person_photos WHERE id=%s FOR KEY SHARE) p
                ON CONFLICT (photo_id,model,model_version) DO UPDATE SET reason=excluded.reason
            """, (MODEL, VERSION, str(reason), cursor))
            counts["rejected"] += 1
            print(f"photo_id={cursor} reason={reason}")
            continue
        result = db.execute("""
            INSERT INTO face_embeddings(photo_id,model,model_version,embedding)
            SELECT id,%s,%s,%s::vector FROM
              (SELECT id FROM person_photos WHERE id=%s FOR KEY SHARE) p
            ON CONFLICT DO NOTHING
        """, (MODEL, VERSION, str(vector), cursor))
        counts["stored" if result.rowcount else "skipped"] += 1
    return counts


if __name__ == "__main__":
    import psycopg
    with psycopg.connect(os.environ["DATABASE_URL"], autocommit=True) as db:
        print(process(db, pending_only="--pending" in sys.argv))
