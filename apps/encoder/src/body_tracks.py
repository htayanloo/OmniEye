"""Short-lived, camera-local continuity for desk/map display only."""
import time
import numpy as np


def overlap(a, b):
    area = max(0, min(a[2], b[2])-max(a[0], b[0])) * max(0, min(a[3], b[3])-max(a[1], b[1]))
    return area / max(1e-8, (a[2]-a[0])*(a[3]-a[1])+(b[2]-b[0])*(b[3]-b[1])-area)


class BodyTracks:
    def __init__(self):
        self.tracker = None
        self.memory = {}
        self.last = None

    def detect(self, people, boxes):
        import supervision as sv
        if self.tracker is None:
            self.tracker = sv.ByteTrack(track_activation_threshold=.4, lost_track_buffer=1,
                                        frame_rate=4, minimum_consecutive_frames=1)
        batch = sv.Detections(xyxy=np.array(boxes, np.float32)*1000,
                              confidence=np.array([p["score"] for p in people], np.float32),
                              class_id=np.zeros(len(boxes), dtype=int),
                              data={"index": np.arange(len(boxes))})
        tracked = self.tracker.update_with_detections(batch)
        return dict(zip(tracked.data["index"], tracked.tracker_id)) if len(tracked) else {}

    def update(self, objects, centers, identities):
        now = time.monotonic()
        people = [o for o in objects if o["label"] == "person"]
        if not people or self.last is None or now-self.last > 3:
            self.tracker = None
            self.memory.clear()
        self.last = now
        if not people:
            return {}
        boxes = [(p["x"], p["y"], p["x"]+p["width"], p["y"]+p["height"]) for p in people]
        return self.link(boxes, self.detect(people, boxes), centers, identities, now)

    def link(self, boxes, tracks, centers, identities, now):
        # Drop missing tracks immediately, including tracks ByteTrack may recover.
        previous, self.memory = self.memory, {}
        hints = {}
        owners = [[j for j,(l,t,r,b) in enumerate(boxes) if l<=x<=r and t<=y<=b]
                  for x,y in centers]
        for j, track in tracks.items():
            box = boxes[j]
            hits = [i for i, group in enumerate(owners) if j in group]
            if len(hits)>1 or any(len(owners[i])!=1 for i in hits):
                continue
            if any(k!=j and overlap(box, other)>.15 for k,other in enumerate(boxes)):
                continue
            old = previous.get(track)
            if old and (now-old[1]>5 or overlap(box,old[3])<.45):
                old = None
            who = identities[hits[0]] if hits else None
            if who:
                if identities.count(who)==1:
                    count = old[2]+1 if old and old[0]==who else 1
                    self.memory[track] = (who,now,count,box)
            elif old and old[2]>=2 and old[0] not in identities:
                # A visible but unmatched face is a suggestion for admin review only.
                if hits:
                    hints[hits[0]] = old[0]
                    continue
                l,t,r,b = box
                centers.append(((l+r)/2,t+.32*(b-t)))
                identities.append(old[0])
                self.memory[track] = (*old[:3],box)
        return hints
