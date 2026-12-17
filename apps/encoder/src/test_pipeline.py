import io
import json
import unittest
from unittest.mock import Mock, patch
from importlib.util import find_spec

import numpy as np

from benchmark_faces import yolo_boxes
from monitor import archive_best, sample
from pipeline import Gallery, Motion, Tracks, changed
from webcam import serve


class Pipeline(unittest.TestCase):
    @patch("pipeline.time.monotonic")
    def test_seated_person_recheck_needs_a_new_image(self, clock):
        gate, cv = Motion(), Mock()
        cv.imdecode.return_value = np.zeros((8, 8), np.uint8)
        clock.return_value = 10
        self.assertTrue(gate.accept(cv, b"a"))
        clock.return_value = 12
        self.assertFalse(gate.accept(cv, b"b", recheck=True))
        clock.return_value = 16
        self.assertFalse(gate.accept(cv, b"a", recheck=True))
        self.assertTrue(gate.accept(cv, b"c", recheck=True))

    def test_motion_noise_and_small_local_change(self):
        image = np.full((90, 160), 80, np.uint8)
        self.assertFalse(changed(image, image + 2))
        self.assertTrue(changed(image, image[1:]))
        current = image.copy()
        current[10:14, 10:14] = 125
        self.assertTrue(changed(image, current))
        self.assertTrue(changed(current, image))

    def test_slow_motion_accumulates_and_exact_duplicates_skip_decode(self):
        gate, cv = Motion(), Mock()
        cv.imdecode.side_effect = [np.full((8, 8), v, np.uint8) for v in (0, 7, 14)]
        self.assertTrue(gate.accept(cv, b"a"))
        self.assertFalse(gate.accept(cv, b"a", confirm=True))
        self.assertFalse(gate.accept(cv, b"b"))
        self.assertTrue(gate.accept(cv, b"c"))
        self.assertEqual(cv.imdecode.call_count, 3)

    @patch("monitor.update_health")
    @patch("monitor.observations", return_value={(1, 1, "door"): .88})
    def test_frozen_frame_never_confirms_or_reprocesses(self, inspect, health):
        state, db, client, encoder = Mock(), Mock(), Mock(), Mock()
        state.motion = Motion()
        state.pin = None
        state.objects = None
        encoder.cv.imdecode.return_value = np.zeros((8, 8), np.uint8)
        client.snapshot.return_value = b"frozen"
        for _ in range(3):
            self.assertEqual(sample(db, encoder, client, .55, 1, 1, "url", [], state=state), 0)
        inspect.assert_called_once()
        db.execute.assert_not_called()
        self.assertEqual(health.call_count, 3)

    @patch("webcam.inspect_frame")
    def test_dashboard_returns_only_cached_boxes_on_repeat(self, inspect):
        from unittest.mock import MagicMock
        inspect.return_value = {"faces": [{"portrait": "jpeg", "feature": [1], "x": .2}]}
        db, encoder = MagicMock(), Mock()
        db.execute.return_value.fetchall.return_value = []
        encoder.cv.imdecode.return_value = np.zeros((8, 8), np.uint8)
        packet = (0xa0000001).to_bytes(4, "big")
        frame = packet + b"12345678a"
        sink = io.BytesIO()
        serve(db, encoder, .55, io.BytesIO(frame + frame + packet + b"12345679a"), sink)
        self.assertEqual(inspect.call_count, 2)
        sink.seek(0)
        def read():
            return json.loads(sink.read(int.from_bytes(sink.read(4), "big")))
        self.assertIn("feature", read()["faces"][0])
        self.assertEqual(read(), {"faces": [{"x": .2}], "unchanged": True})
        self.assertIn("feature", read()["faces"][0])

    def test_gallery_top_two_grouped_by_person_and_refresh(self):
        db, gallery = Mock(), Gallery()
        rows = [(1, 1, 7), (1, 1, 8), (2, 1, 9)]
        db.execute.return_value.fetchall.side_effect = [
            rows, [(*r, v) for r, v in zip(rows, ["[1,0]", "[0,1]", "[-1,0]"])],
            rows, [], [],
        ]
        self.assertTrue(gallery.refresh(db))
        self.assertEqual(gallery.candidates([0, 1]), [(1, 1, 1.), (2, 1, 0.)])
        gallery.checked -= 2
        self.assertFalse(gallery.refresh(db))
        gallery.checked -= 2
        self.assertTrue(gallery.refresh(db))
        self.assertEqual(gallery.candidates([0, 1]), [])

    def test_best_portrait_keeps_original_frame(self):
        db = Mock()
        frames = [(b"a", [dict(id=1, quality=1), dict(id=2, quality=2)]),
                  (b"b", [dict(id=1, quality=5)])]
        archive_best(db, 3, 1, frames)
        self.assertEqual([(c.args[1][2], json.loads(c.args[1][3]))
                          for c in db.execute.call_args_list],
                         [(b"a", [{"id": 2}]), (b"b", [{"id": 1}])])

    def test_track_never_reused_across_zones_or_different_crops(self):
        tracks = Tracks.__new__(Tracks)
        crop = np.ones((32, 32), np.uint8)
        tracks.recent = {1: (0, crop, "a")}
        self.assertTrue(tracks.skip(1, crop, "a"))
        self.assertFalse(tracks.skip(1, crop, "b"))
        self.assertFalse(tracks.skip(1, crop * 80, "a"))
        self.assertFalse(tracks.skip(2, crop, "a"))

    def test_yolo_layout_and_nms(self):
        cv = Mock()
        cv.dnn.NMSBoxes.return_value = [0]
        rows = np.zeros((1, 2, 16), np.float32)
        rows[0, 0, [4, 15]] = .9
        self.assertEqual(yolo_boxes(rows, .5, cv), 1)
        self.assertEqual(len(cv.dnn.NMSBoxes.call_args.args[0]), 1)
        with self.assertRaises(ValueError):
            yolo_boxes(rows[:, :, :6], .5, cv)

    @unittest.skipUnless(find_spec("supervision"), "ByteTrack installed in encoder image")
    def test_tracker_links_two_overlapping_faces_across_frames(self):
        tracks = Tracks()
        faces = np.array([[10, 10, 50, 50] + [0]*10 + [.99]], dtype=np.float32)
        first = tracks.update(faces)
        faces[:, 0] += 1
        self.assertIn(0, first)
        self.assertEqual(tracks.update(faces), first)

    @unittest.skipUnless(find_spec("cv2"), "OpenCV installed in encoder image")
    def test_real_jpeg_motion(self):
        import cv2
        motion = Motion()
        image = np.zeros((480, 640, 3), np.uint8)
        jpeg = cv2.imencode(".jpg", image)[1].tobytes()
        self.assertTrue(motion.accept(cv2, jpeg))
        self.assertFalse(motion.accept(cv2, jpeg))
        image[150:215, 260:350] = 255
        self.assertTrue(motion.accept(cv2, cv2.imencode(".jpg", image)[1].tobytes()))
