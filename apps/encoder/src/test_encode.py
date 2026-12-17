import unittest
from unittest.mock import Mock
from encode import normalized, single_face, Rejected, process, MODEL, VERSION


class Tests(unittest.TestCase):
    def test_faces(self):
        for faces in ([], None, [1, 2]):
            with self.assertRaises(Rejected):
                single_face(faces)
        self.assertEqual(single_face([1]), 1)

    def test_vector(self):
        vector = normalized([3, 4] + [0] * 126)
        self.assertEqual(vector[:2], [0.6, 0.8])
        for bad in ([1], [0]*128, [float("inf")]*128, [float("nan")]*128):
            with self.assertRaises(ValueError):
                normalized(bad)

    def test_batch(self):
        db = Mock()
        vector = normalized([1]*128)
        encoder = Mock(side_effect=[Rejected("no_face"), vector, vector])
        responses = [Mock() for _ in range(7)]
        for idx, row in zip((0, 1, 3, 5), [(3,), (1, b"a"), (2, b"b"), (3, b"c")]):
            responses[idx].fetchone.return_value = row
        responses[4].rowcount = 1
        responses[6].rowcount = 0
        db.execute.side_effect = responses
        self.assertEqual(process(db, encoder), dict(stored=1, skipped=1, rejected=1))
        self.assertEqual(db.execute.call_args_list[2].args[1], (MODEL, VERSION, "no_face", 1))
        self.assertEqual(db.execute.call_args_list[4].args[1], (MODEL, VERSION, str(vector), 2))

    def test_idle_scan_does_not_load_models(self):
        from unittest.mock import patch
        db = Mock()
        db.execute.return_value.fetchone.side_effect = [(20,), None]
        with patch("encode.Encoder") as factory:
            self.assertEqual(process(db, pending_only=True)["stored"], 0)
            factory.assert_not_called()
        self.assertEqual(db.execute.call_args.args[1], (0, 20, MODEL, VERSION, True, MODEL, VERSION))


class HighResolutionTest(unittest.TestCase):
    def test_detector_uses_small_copy_and_maps_points_back_to_full_frame(self):
        import numpy as np
        from encode import Encoder
        encoder = Encoder.__new__(Encoder)
        encoder.cv = Mock()
        encoder.detector = Mock()
        frame = Mock(shape=(2160, 3840, 3))
        encoder.cv.imdecode.return_value = frame
        face = np.array([[12, 14, 100, 120, 23, 24, 50, 25, 30, 45, 28, 62, 45, 63, .99]], dtype=float)
        encoder.detector.detect.return_value = None, face.copy()
        original, found = encoder.detect(b"jpeg")
        encoder.detector.setScoreThreshold.assert_called_once_with(.90)
        self.assertIs(original, frame)
        encoder.detector.setInputSize.assert_called_once_with((1280, 720))
        encoder.detector.detect.assert_called_once_with(encoder.cv.resize.return_value)
        np.testing.assert_allclose(found[:, :14], face[:, :14] * 3)
        self.assertEqual(found[0, 14], face[0, 14])
        encoder.detect(b"jpeg", live=True)
        encoder.detector.setScoreThreshold.assert_called_with(.80)
        encoder.detect(b"jpeg")
        encoder.detector.setScoreThreshold.assert_called_with(.90)
