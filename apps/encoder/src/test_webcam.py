import unittest
from unittest.mock import Mock, patch

from webcam import inspect_frame


class FrameTests(unittest.TestCase):
    def inspect(self, faces, gallery):
        db, encoder = Mock(), Mock()
        encoder.detect.return_value = (Mock(shape=(100, 200, 3)), faces)
        db.execute.return_value.fetchone.side_effect = [(gallery,), ("نمونه",)]
        result = inspect_frame(db, encoder, b"jpeg", .55)
        for call in db.execute.call_args_list:
            self.assertTrue(call.args[0].strip().startswith("SELECT"))
        return result, encoder

    def test_empty(self):
        result, encoder = self.inspect(None, 3)
        self.assertEqual(result, dict(faces=[], gallery=3, truncated=False))
        encoder.feature.assert_not_called()

    def test_no_gallery(self):
        result, encoder = self.inspect([[-10, 10, 50, 100]] * 11, 0)
        self.assertTrue(result["truncated"])
        self.assertEqual(len(result["faces"]), 10)
        self.assertEqual(result["faces"][0], dict(
            x=0, y=.1, width=.2, height=.9, id=None, name=None, score=None))
        encoder.feature.assert_not_called()

    @patch("webcam.identify", side_effect=[((12, 1), .78), None])
    def test_known_and_unknown(self, identify):
        result, _ = self.inspect([[0, 0, 10, 20], [50, 10, 10, 20]], 2)
        first, second = result["faces"]
        self.assertEqual((first["name"], first["id"], first["score"]), ("نمونه", 12, .78))
        self.assertIsNone(second["name"])
        self.assertIsNone(second["score"])
        self.assertEqual(identify.call_args.args[-1], .55)


class WorkerTests(unittest.TestCase):
    @patch("webcam.inspect_frame")
    def test_multiple_frames_and_rejection(self, inspect):
        import io
        import json
        from unittest.mock import MagicMock
        from webcam import serve, Rejected

        db = MagicMock()
        encoder = Mock()
        encoder.cv.error = ValueError
        inspect.side_effect = [{"gallery": 1}, Rejected("invalid"), {"gallery": 2}]
        frames = [b"a", b"b\n\x00", b"cd"]
        source = io.BytesIO(b"".join(len(j).to_bytes(4, "big") + j for j in frames))
        sink = io.BytesIO()
        serve(db, encoder, .55, source, sink)
        self.assertEqual(db.transaction.call_count, 3)
        self.assertEqual([call.args[2] for call in inspect.call_args_list], frames)
        sink.seek(0)
        for expected in [1, None, 2]:
            size = int.from_bytes(sink.read(4), "big")
            if expected is None:
                self.assertEqual(size, 0)
            else:
                self.assertEqual(json.loads(sink.read(size))["gallery"], expected)
        self.assertEqual(sink.read(), b"")

    def test_reject_incomplete_or_oversized_input(self):
        import io
        from webcam import serve
        for data in [b"\x00", b"\x00\x00\x00\x02a", b"\xff"*4]:
            with self.assertRaises((ValueError, EOFError)):
                serve(Mock(), Mock(), .55, io.BytesIO(data), io.BytesIO())

class PortraitTests(unittest.TestCase):
    def test_crop_stays_inside_frame(self):
        from unittest.mock import MagicMock
        from webcam import portrait
        image = MagicMock(shape=(100, 200, 3))
        cv = Mock()
        cv.imencode.return_value = (True, b"jpg")
        self.assertEqual(portrait(cv, image, 180, 80, 20, 20), "data:image/jpeg;base64,anBn")
        image.__getitem__.assert_called_once_with((slice(74, 100), slice(174, 200)))
        self.assertEqual(cv.resize.call_args.args[1], (112, 112))

    @patch("webcam.portrait", side_effect=["photo1", "photo2"])
    @patch("webcam.identify", side_effect=[((4, 1), .9), None])
    def test_portraits_follow_the_corresponding_faces(self, identify, portrait):
        db, encoder = Mock(), Mock()
        encoder.detect.return_value = (Mock(shape=(100, 200, 3)), [[0, 0, 12, 12], [80, 0, 12, 12]])
        db.execute.return_value.fetchone.side_effect = [(1,), ("known",)]
        result = inspect_frame(db, encoder, b"jpeg", .55, True)
        self.assertEqual([(f["name"], f["portrait"]) for f in result["faces"]],
                         [("known", "photo1"), (None, "photo2")])

    @patch("webcam.portrait", return_value="photo")
    def test_internal_tracking_even_without_enrolled_people(self, portrait):
        db, encoder = Mock(), Mock()
        db.execute.return_value.fetchone.return_value = (0,)
        encoder.detect.return_value = (Mock(shape=(100, 100, 3)), [[5, 5, 20, 20]])
        encoder.feature.return_value = [1.0] + [0.0] * 127
        face = inspect_frame(db, encoder, b"jpeg", .55, True)["faces"][0]
        self.assertEqual(face["feature"], encoder.feature.return_value)
        self.assertNotIn("feature", inspect_frame(db, encoder, b"jpeg", .55)["faces"][0])
        encoder.feature.assert_called_once()

    @patch("webcam.inspect_frame", return_value={"faces":[]})
    def test_flag_is_per_frame(self, inspect):
        import io
        from unittest.mock import MagicMock
        from webcam import serve
        frames = io.BytesIO(b"\x80\x00\x00\x01a\x00\x00\x00\x01b")
        serve(MagicMock(), Mock(), .55, frames, io.BytesIO())
        self.assertEqual([c.args[4] for c in inspect.call_args_list], [True, False])


class PoseTests(unittest.TestCase):
    def test_direction_relative_to_subject(self):
        from webcam import head_pose
        for x, y, expected in [(50, 50, "front"), (60, 50, "left"),
                               (40, 50, "right"), (50, 40, "up"), (50, 47, "up"), (50, 60, "down")]:
            face = [0, 0, 100, 100, 30, 30, 70, 30, x, y, 35, 70, 65, 70]
            self.assertEqual(head_pose(face)[0], expected)
        self.assertEqual(head_pose([0] * 14)[0], "unknown")

    def test_pose_only_never_matches(self):
        import io
        import json
        from webcam import serve
        db, encoder = Mock(), Mock()
        face = [20, 10, 100, 80, 30, 30, 70, 30, 50, 50, 35, 70, 65, 70]
        image = Mock(shape=(100, 200, 3))
        encoder.detect.side_effect = [(image, faces) for faces in (None, [face, face], [face])]
        source = io.BytesIO(((0x40000004).to_bytes(4, "big") + b"jpeg") * 3)
        sink = io.BytesIO()
        serve(db, encoder, .55, source, sink)
        sink.seek(0)
        for expected in ["none", "multiple", "front"]:
            result = json.loads(sink.read(int.from_bytes(sink.read(4), "big")))
            self.assertEqual(result["direction"], expected)
        self.assertEqual(result["pitchRatio"], .5)
        self.assertEqual(result["width"], .5)
        self.assertEqual(result["y"], .1)
        db.transaction.assert_not_called()
        encoder.feature.assert_not_called()
