"""One CPU pass over registered photos missing the current embedding."""
import math
import os
import sys
from pathlib import Path

MODEL = os.getenv("FACE_MODEL", "sface")
if MODEL not in ("sface", "arcface", "adaface"):
    raise ValueError("Unsupported FACE_MODEL")
VERSION = Path(__file__).with_name("model_version.txt").read_text().strip()


if MODEL != "sface":
    VERSION = MODEL + "-scrfd-v1-" + os.environ["FACE_FINGERPRINT"]
    if not 0 < float(os.environ["MODEL_THRESHOLD"]) <= 1:
        raise ValueError("Set a calibrated MODEL_THRESHOLD")


def match_threshold():
    return float(os.environ["MODEL_THRESHOLD"] if MODEL != "sface" else os.getenv("MATCH_THRESHOLD","0.55"))


class Rejected(ValueError):
    pass


def normalized(values):
    values = list(map(float, values))
    length = math.hypot(*values)
    if len(values) != 128 or not math.isfinite(length) or length <= 1e-12:
        raise ValueError("invalid SFace output")
    return [v / length for v in values]


def unknown_signature(encoder, image, face, feature):
    # Keep the transient 128-D archive deduplication index independent of the gallery model.
    if MODEL == "sface":
        return feature
    aligned = encoder.recognizer.alignCrop(image,face)
    return normalized(encoder.recognizer.feature(aligned).ravel())


def single_face(faces):
    if faces is None or len(faces) == 0:
        raise Rejected("no_face")
    if len(faces) != 1:
        raise Rejected("multiple_faces")
    return faces[0]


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
        side = "left" if yaw > 0 else "right"
        if pitch > .65:
            return "down_" + side, pitch
        if abs(yaw) > .36:
            return "far_" + side, pitch
        return side, pitch
    if pitch < .44:
        return "up", pitch
    if pitch > .68:
        return "down", pitch
    return "front", pitch


def side_view(encoder, image, face):
    # Only pay for a second embedding on a missed, angled face.
    if len(face) >= 14 and head_pose(face)[0] in ("left", "right", "down_left", "down_right", "far_left", "far_right"):
        return lambda: encoder.feature(image, face, mirrored=True)
    return None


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
        self.compiled = None
        self.overhead = None
        if os.getenv("OBJECT_MODEL", "nanodet") == "yolo":
            from overhead import Yolo
            self.objects = Yolo(cv2, "/models/yolo.onnx", threads)
        if MODEL != "sface":
            from overhead import Overhead
            self.overhead = Overhead(cv2, "/models", MODEL, threads, os.environ["FACE_FINGERPRINT"])
            return
        backend = os.getenv("SFACE_BACKEND", "opencv")
        if backend == "openvino":
            import numpy as np
            import openvino as ov
            model = ov.Core().compile_model("sface.onnx", "CPU", {
                "INFERENCE_NUM_THREADS": threads,
                "INFERENCE_PRECISION_HINT": "f32",
                "NUM_STREAMS": 1,
            })
            # Check preprocessing and model compatibility before mixing vectors
            # from either runtime with the existing enrollment gallery.
            probe = np.random.default_rng(42).integers(0, 256, (112, 112, 3), dtype=np.uint8)
            reference = normalized(self.recognizer.feature(probe).ravel())
            if np.dot(reference, self.infer(model, probe)) < .999:
                raise RuntimeError("OpenVINO SFace compatibility check failed")
            self.compiled = model
        elif backend != "opencv":
            raise ValueError("SFACE_BACKEND must be opencv or openvino")

    def infer(self, model, aligned):
        blob = self.cv.dnn.blobFromImage(aligned, swapRB=True)
        return normalized(model([blob])[0].ravel())

    def feature(self, image, face, *, mirrored=False):
        aligned = self.recognizer.alignCrop(image, face)
        if mirrored:
            aligned = self.cv.flip(aligned, 1)
        if self.overhead is not None:
            return self.overhead.feature(aligned)
        if self.compiled is not None:
            return self.infer(self.compiled, aligned)
        return normalized(self.recognizer.feature(aligned).ravel())

    def decode(self, jpeg):
        import numpy as np
        image = self.cv.imdecode(np.frombuffer(jpeg, np.uint8), self.cv.IMREAD_COLOR)
        if image is None:
            raise Rejected("invalid_image")
        h, w = image.shape[:2]
        if min(h, w) < 32 or w*h > 16777216:
            raise Rejected("invalid_size")
        return image

    def detect(self, jpeg, *, live=False):
        image = self.decode(jpeg)
        h, w = image.shape[:2]
        if getattr(self,"overhead",None) is not None:
            return image, self.overhead.detect(image,live)
        # Bound inference cost while retaining the original pixels for crops.
        scale = min(1, 1280 / max(w, h))
        dw, dh = round(w * scale), round(h * scale)
        if min(dw, dh) < 32:
            raise Rejected("invalid_size")
        sample = image if scale == 1 else self.cv.resize(image, (dw, dh), interpolation=self.cv.INTER_AREA)
        # Live detections still have to pass the independent identity checks.
        # Keep enrollment and pose guidance on the original detector threshold.
        self.detector.setScoreThreshold(0.80 if live else 0.90)
        self.detector.setInputSize((dw, dh))
        _, faces = self.detector.detect(sample)
        if faces is not None and scale < 1:
            # YuNet returns a box followed by five x/y pairs and a confidence.
            faces[:, :14:2] *= w / dw
            faces[:, 1:14:2] *= h / dh
        return image, faces

    def __call__(self, jpeg, *, live=False):
        image, faces = self.detect(jpeg, live=live)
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
