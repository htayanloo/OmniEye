"""Camera-local COCO object detection and stable scene transitions."""
import json
import math
import numpy as np

CLASSES = (
    "person|bicycle|car|motorcycle|airplane|bus|train|truck|boat|traffic light|"
    "fire hydrant|stop sign|parking meter|bench|bird|cat|dog|horse|sheep|cow|"
    "elephant|bear|zebra|giraffe|backpack|umbrella|handbag|tie|suitcase|frisbee|"
    "skis|snowboard|sports ball|kite|baseball bat|baseball glove|skateboard|"
    "surfboard|tennis racket|bottle|wine glass|cup|fork|knife|spoon|bowl|banana|"
    "apple|sandwich|orange|broccoli|carrot|hot dog|pizza|donut|cake|chair|couch|"
    "potted plant|bed|dining table|toilet|TV|laptop|mouse|remote|keyboard|cell phone|"
    "microwave|oven|toaster|sink|refrigerator|book|clock|vase|scissors|teddy bear|"
    "hair drier|toothbrush"
).split("|")


class Detector:
    def __init__(self, cv):
        self.cv = cv
        self.net = cv.dnn.readNetFromONNX("nanodet.onnx")
        self.mean = np.array([103.53, 116.28, 123.675], np.float32)
        self.std = np.array([57.375, 57.12, 58.395], np.float32)

    def __call__(self, image):
        h, w = image.shape[:2]
        ratio = 416 / max(h, w)
        width, height = max(1, round(w * ratio)), max(1, round(h * ratio))
        left, top = (416 - width) // 2, (416 - height) // 2
        canvas = np.zeros((416, 416, 3), np.float32)
        canvas[top:top+height, left:left+width] = self.cv.resize(image, (width, height))[:, :, ::-1]
        self.net.setInput(self.cv.dnn.blobFromImage((canvas - self.mean) / self.std))
        outputs = self.net.forward(self.net.getUnconnectedOutLayersNames())
        boxes, scores, classes = decode(outputs, left, top, width, height)
        if not boxes:
            return []
        # Use pixel units for OpenCV builds with integer rectangle bindings.
        pixels = [[round(x*w), round(y*h), max(1, round(bw*w)), max(1, round(bh*h))]
                  for x, y, bw, bh in boxes]
        indices = self.cv.dnn.NMSBoxesBatched(pixels, scores, classes, .4, .5)
        return [dict(label=CLASSES[classes[i]], score=round(scores[i], 3),
                     x=x, y=y, width=bw, height=bh)
                for i in indices[:50] for x, y, bw, bh in [boxes[i]]]


def decode(outputs, left, top, width, height):
    # NanoDet-Plus predicts four discrete 8-bin distances per grid point.
    boxes, scores, classes = [], [], []
    levels = {}
    for output in outputs:
        matrix = output.reshape(-1, output.shape[-1])
        levels.setdefault(len(matrix), {})[matrix.shape[1]] = matrix
    for count, heads in levels.items():
        side = math.isqrt(count)
        stride = next(n for n in (8, 16, 32, 64) if 416 // n == side)
        confidence = heads[80].max(axis=1)
        hits = np.flatnonzero(confidence >= .4)
        if not len(hits):
            continue
        logits = heads[32][hits].reshape(-1, 4, 8)
        weights = np.exp(logits - logits.max(axis=2, keepdims=True))
        distances = (weights @ np.arange(8)) / weights.sum(axis=2) * stride
        for index, (l, t, r, b) in zip(hits, distances):
            cx = index % side * stride + (stride - 1) / 2 - left
            cy = index // side * stride + (stride - 1) / 2 - top
            x, y = max(0., (cx-l)/width), max(0., (cy-t)/height)
            x2, y2 = min(1., (cx+r)/width), min(1., (cy+b)/height)
            if x2 <= x or y2 <= y:
                continue
            boxes.append([float(v) for v in (x, y, x2-x, y2-y)])
            scores.append(float(confidence[index]))
            classes.append(int(heads[80][index].argmax()))
    return boxes, scores, classes


def detect(encoder, image):
    if not hasattr(encoder, "objects"):
        encoder.objects = Detector(encoder.cv)
    return encoder.objects(image)


def center(box):
    return box["x"] + box["width"]/2, box["y"] + box["height"]/2


def covered(box, people):
    for person in people:
        overlap = 1.
        for axis, size in (("x", "width"), ("y", "height")):
            end = min(box[axis]+box[size], person[axis]+person[size])
            overlap *= max(0, end-max(box[axis], person[axis])) / box[size]
        if overlap > .15:
            return True
    return False


def compare(old, current, people):
    """Match nearest same-class objects one-to-one, preserving stable anchors."""
    pairs = sorted((math.dist(center(a), center(b)), i, j)
                   for i, a in enumerate(old) for j, b in enumerate(current)
                   if a["label"] == b["label"])
    remaining, new = set(range(len(old))), set(range(len(current)))
    anchors, events = [], []
    for distance, i, j in pairs:
        if i not in remaining or j not in new:
            continue
        a, b = old[i], current[j]
        remaining.remove(i)
        new.remove(j)
        if distance < .065 or covered(a, people) or covered(b, people):
            anchors.append(a)
        else:
            anchors.append(b)
            events.append(["moved", a["label"], center(a), center(b)])
    for i in sorted(remaining):
        a = old[i]
        if covered(a, people):
            anchors.append(a)
        else:
            events.append(["removed", a["label"], center(a), None])
    for j in sorted(new):
        b = current[j]
        if not covered(b, people):
            anchors.append(b)
            events.append(["added", b["label"], None, center(b)])
    return anchors, events


def transition(previous, objects, now):
    people = [o for o in objects if o["label"] == "person"]
    current = [o for o in objects if o["label"] != "person"]
    state = dict(previous or {})
    events = []
    if people:
        if not state.get("occupied"):
            events.append(["person", "person", None, center(people[0])])
        state["occupied"] = True
        state.pop("empty_since", None)
    elif state.get("occupied"):
        if now - state.setdefault("empty_since", now) >= 5:
            state["occupied"] = False
            state.pop("empty_since")
    if "base" not in state:
        state["base"] = [o for o in current if not covered(o, people)]
        return state, events
    anchors, changes = compare(state["base"], current, people)
    pending = state.pop("pending", None)
    if changes:
        if pending and not compare(pending["boxes"], anchors, [])[1]:
            if now - pending["since"] >= 2:
                state["base"] = anchors
                events.extend(changes)
            else:
                state["pending"] = pending
        else:
            state["pending"] = {"since": now, "boxes": anchors}
    return state, events


def desk_assignments(desks, objects, face_centers=(), identities=()):
    occupied = set()

    def assign(x, y):
        nearby = [d for d in desks if d["x"] <= x <= d["x"]+d["width"]
                  and d["y"] <= y <= d["y"]+d["height"]]
        if nearby:
            closest = min(nearby, key=lambda desk: math.dist(center(desk), (x, y)))
            occupied.add(closest["id"])
            return closest["id"]
        return None

    # Prefer the torso. A face can recover a person obscured by a monitor,
    # but must not claim a second seat when the torso already has one.
    assigned = []
    for person in objects:
        if person["label"] == "person":
            desk = assign(person["x"] + person["width"] * .5,
                          person["y"] + person["height"] * .32)
            if desk:
                assigned.append((person, desk))
    candidates = {}
    for index, (x, y) in enumerate(face_centers):
        bodies = {d for p, d in assigned if p["x"] <= x <= p["x"] + p["width"]
                  and p["y"] <= y <= p["y"] + p["height"]}
        if len(bodies) > 1:
            continue
        desk = next(iter(bodies)) if bodies else assign(x, y)
        if desk:
            person = identities[index] if index < len(identities) else None
            candidates.setdefault(desk, []).append(person)
    # Do not attribute shared seats or conflicting matches to an individual.
    known = {d: ids[0] for d, ids in candidates.items()
             if len(ids) == 1 and ids[0] and identities.count(ids[0]) == 1}
    return sorted(occupied), known


def occupied_desks(desks, objects, face_centers=()):
    return desk_assignments(desks, objects, face_centers)[0]


def sync(db, camera, revision, objects, face_centers=(), identities=()):
    # Atomic compare-and-swap: dashboard and monitor may see the same change.
    # A busy concurrent writer wins; the next sample will read its new state.
    row = db.execute("""
        SELECT s.version,s.state,extract(epoch from clock_timestamp())::float8,c.data->'desks',c.data->'engines'
        FROM cameras c LEFT JOIN scene_state s ON s.camera_id=c.id AND s.revision=c.revision
        WHERE c.id=%s AND c.revision=%s AND c.data->>'enabled'='true'
    """, (camera, revision)).fetchone()
    if not row:
        return []
    version, previous, now, desks, options = row
    options = options or {}
    if desks and options.get("desks", True):
        busy, known = desk_assignments(desks, objects, face_centers, identities)
        db.execute("SELECT observe_desk_people(%s,%s,%s::text[],%s::jsonb)",
                   (camera, revision, busy, json.dumps(known)))
    visible = [obj for obj in objects
               if options.get("people" if obj["label"] == "person" else "objects", True)]
    if not (options.get("people", True) or options.get("objects", True)):
        return visible
    state, events = transition(previous, visible, now)
    if previous == state:
        return visible
    db.execute("""
        WITH saved AS (
          INSERT INTO scene_state AS s(camera_id,revision,state)
          SELECT id,revision,%s::jsonb FROM cameras
          WHERE id=%s AND revision=%s AND data->>'enabled'='true'
          ON CONFLICT(camera_id) DO UPDATE SET revision=excluded.revision,
            state=excluded.state,version=DEFAULT
          WHERE s.version=%s OR s.revision<excluded.revision
          RETURNING camera_id,revision
        )
        INSERT INTO scene_events(camera_id,revision,change)
        SELECT camera_id,revision,entry FROM saved CROSS JOIN jsonb_array_elements(%s::jsonb) entry
    """, (json.dumps(state, allow_nan=False), camera, revision, version,
          json.dumps(events, allow_nan=False)))
    return visible


def building_sighting(db, camera, revision, identities, objects, *, version=None, tracked=()):
    """Report a fresh detection at a placed camera, never a cached frame."""
    bodies = sum(obj["label"] == "person" for obj in objects)
    if not identities and not bodies:
        return
    ids = sorted({int(person) for person in identities if person})
    db.execute("""
        INSERT INTO building_presence AS old(camera_id,revision,pin_version,seen,people,total,tracked)
        SELECT c.id,c.revision,b.version,clock_timestamp(),
               CASE WHEN f.faces THEN %s::integer[] ELSE '{}'::integer[] END,
               greatest(CASE WHEN f.faces THEN %s::int ELSE 0 END,
                        CASE WHEN f.people THEN %s::int ELSE 0 END),
               CASE WHEN f.faces THEN %s::integer[] ELSE '{}'::integer[] END
        FROM cameras c JOIN building_pins b ON b.camera_id=c.id
        CROSS JOIN LATERAL (
          SELECT coalesce((c.data->'engines'->>'faces')::boolean,true) AS faces,
                 coalesce((c.data->'engines'->>'people')::boolean,true) AS people
        ) f
        WHERE c.id=%s AND c.revision=%s AND c.data->>'enabled'='true'
          AND b.level IS NOT NULL AND b.version=coalesce(%s::integer,b.version)
          AND ((f.faces AND %s) OR (f.people AND %s))
        ON CONFLICT(camera_id) DO UPDATE SET revision=excluded.revision,
            pin_version=excluded.pin_version,seen=excluded.seen,
            people=excluded.people,total=excluded.total,tracked=excluded.tracked
        WHERE old.seen<excluded.seen-interval '1 second'
           OR old.people<>excluded.people OR old.total<>excluded.total OR old.tracked<>excluded.tracked
    """, (ids, len(identities), bodies, list(tracked), camera, revision, version, bool(identities), bool(bodies)))
