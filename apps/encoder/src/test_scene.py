import io
import json
import struct
import unittest
from importlib.util import find_spec
from pathlib import Path
from unittest.mock import MagicMock, Mock, patch

import numpy as np
from scene import CLASSES, Detector, compare, decode, transition


def box(x, label="chair"):
    return dict(label=label, x=x, y=.3, width=.15, height=.2, score=.91)


class SceneTests(unittest.TestCase):
    def test_move_stable_and_rolling_baseline(self):
        state, events = transition(None, [box(.1)], 0)
        self.assertEqual(events, [])
        for t in (1, 2):
            state, events = transition(state, [box(.7)], t)
            self.assertEqual(events, [])
        state, events = transition(state, [box(.71)], 3)
        self.assertEqual(events[0][:2], ["moved", "chair"])
        self.assertLess(events[0][2][0], events[0][3][0])
        self.assertEqual(transition(state, [box(.71)], 20)[1], [])

    def test_multiple_objects_order_and_jitter(self):
        old = [box(.1), box(.6)]
        self.assertFalse(compare(old, [box(.61), box(.11)], [])[1])
        events = compare(old, [box(.7), box(.11)], [])[1]
        self.assertEqual([e[0] for e in events], ["moved"])

    def test_person_occlusion_and_alert_rearm(self):
        chair, person = box(.1), box(.1, "person")
        state, _ = transition(None, [chair], 0)
        state, events = transition(state, [person], 1)
        self.assertEqual(events[0][0], "person")
        state, events = transition(state, [person], 10)
        self.assertEqual(events, [])
        self.assertEqual(state["base"], [chair])
        for now in (11, 17):
            state, events = transition(state, [chair], now)
            self.assertEqual(events, [])
        self.assertEqual(transition(state, [person], 20)[1][0][0], "person")

    def test_transient_and_settled_add_remove(self):
        state, _ = transition(None, [], 0)
        state, _ = transition(state, [box(.5)], 1)
        state, events = transition(state, [], 2)
        self.assertFalse(events)
        self.assertNotIn("pending", state)
        for t, objects, action in [(5, [box(.1)], "added"), (10, [], "removed")]:
            state, _ = transition(state, objects, t)
            state, events = transition(state, objects, t+3)
            self.assertEqual(events[0][0], action)

    def test_decode_letterbox_and_class(self):
        self.assertEqual(len(CLASSES), 80)
        scores = np.zeros((1, 13*13, 80), np.float32)
        scores[0, 84, 56] = .9
        offsets = np.zeros((1, 13*13, 32), np.float32)
        boxes, _, classes = decode([scores, offsets], 0, 104, 416, 208)
        self.assertEqual(CLASSES[classes[0]], "chair")
        self.assertAlmostEqual(boxes[0][0]+boxes[0][2]/2, .5, places=2)
        self.assertEqual(boxes[0][3], 1)

    @patch("scene.sync", return_value=[box(.15, "person")])
    @patch("scene.detect", return_value=[box(.15, "person")])
    def test_objects_without_identity_or_repeated_inference(self, detect, sync):
        from webcam import serve
        db, encoder = MagicMock(), Mock()
        encoder.cv.imdecode.return_value = np.zeros((8, 8), np.uint8)
        frame = struct.pack(">Iii", 0x38000001, 7, 3) + b"x"
        sink = io.BytesIO()
        serve(db, encoder, .55, io.BytesIO(frame*2), sink)
        detect.assert_called_once()
        encoder.detect.assert_not_called()
        encoder.feature.assert_not_called()
        self.assertEqual(sync.call_count, 2)
        self.assertEqual(sync.call_args.args[1:3], (7, 3))
        sink.seek(0)
        result = json.loads(sink.read(int.from_bytes(sink.read(4), "big")))
        self.assertEqual(result["objects"][0]["label"], "person")

    @unittest.skipUnless(find_spec("cv2") and Path("nanodet.onnx").exists(), "Docker model")
    def test_model_loads_and_decodes(self):
        import cv2
        self.assertIsInstance(Detector(cv2)(np.zeros((360,640,3), np.uint8)), list)


class DeskTests(unittest.TestCase):
    def test_face_only_inside_desk_and_missing_body(self):
        from scene import occupied_desks
        desks = [dict(id="seat", x=.346, y=.093, width=.27, height=.48)]
        self.assertEqual(occupied_desks(desks, [], [(.56, .19)]), ["seat"])
        self.assertEqual(occupied_desks(desks, [], [(.67, .19)]), [])
        self.assertEqual(occupied_desks(desks, [], []), [])

    def test_head_and_torso_do_not_claim_two_seats(self):
        from scene import occupied_desks
        desks = [dict(id="front", x=.2, y=.3, width=.3, height=.2),
                 dict(id="back", x=.2, y=.1, width=.3, height=.2)]
        body = dict(label="person", x=.2, y=.1, width=.3, height=.8)
        self.assertEqual(occupied_desks(desks, [body], [(.35, .18)]), ["front"])
        self.assertEqual(occupied_desks(desks[1:], [body], [(.35, .18)]), ["back"])

    def test_multiple_seats_and_no_face_required(self):
        from scene import occupied_desks
        desks = [dict(box(.1), id="one"), dict(box(.7), id="two")]
        people = [box(.1, "person"), box(.7, "person")]
        self.assertEqual(occupied_desks(desks, people), ["one", "two"])
        self.assertEqual(occupied_desks(desks, [people[1], box(.1, "chair")]), ["two"])
        self.assertEqual(occupied_desks(desks, []), [])
        self.assertEqual(occupied_desks(desks, [box(.45, "person")]), [])

    def test_one_person_does_not_fill_two_overlapping_desks(self):
        from scene import occupied_desks
        desks = [dict(box(.1), id="desk-a"), dict(box(.15), id="desk-b")]
        self.assertEqual(occupied_desks(desks, [box(.15, "person")]), ["desk-b"])

    def test_unchanged_scene_still_updates_desk_time(self):
        from scene import sync
        db = Mock()
        db.execute.return_value.fetchone.return_value = (1, {"base": []}, 20, [dict(box(.1), id="a")], None)
        sync(db, 3, 5, [])
        self.assertEqual(db.execute.call_count, 2)
        self.assertEqual(db.execute.call_args.args[1], (3, 5, [], "{}"))

    def test_identity_conflicts_and_occluded_body(self):
        from scene import desk_assignments
        desks = [dict(box(.1), id="a"), dict(box(.7), id="b")]
        faces = [(.15, .36), (.75, .36)]
        self.assertEqual(desk_assignments(desks, [], faces, [7, 8]),
                         (["a", "b"], {"a": 7, "b": 8}))
        self.assertEqual(desk_assignments(desks, [], faces, [7, 7])[1], {})
        self.assertEqual(desk_assignments(desks, [], faces[:1]*2, [7, None])[1], {})
        self.assertEqual(desk_assignments(desks, [], faces, [None, None])[1], {})
