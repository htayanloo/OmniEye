import unittest
from unittest.mock import Mock, patch
from monitor import choose, observations, record, zone_at


class MonitorTests(unittest.TestCase):
    @patch("scene.detect", return_value=[])
    @patch("monitor.identify", return_value=((7, 1), .8))
    def test_desk_outside_attendance_zone(self, identify, detect):
        encoder, state = Mock(), Mock(desks=True)
        encoder.detect.return_value = (Mock(shape=(100, 100, 3)), [[0, 0, 10, 10]])
        zones = [dict(x=.5, y=.5, width=.4, height=.4, name="Door")]
        self.assertEqual(observations(Mock(), encoder, b"", zones, .55, scene_state=state), {})
        self.assertEqual(state.identities, [7])
        self.assertEqual(state.face_centers, [(.05, .05)])

    def test_zone_center(self):
        zones = [dict(x=.25, y=.25, width=.5, height=.5, name=name)
                 for name in ("first", "second")]
        self.assertEqual(zone_at(zones, [0, 0, 50, 50], 100, 100), "first")
        self.assertIsNone(zone_at(zones, [0, 0, 10, 10], 100, 100))
        self.assertEqual(zone_at([], [0, 0, 10, 10], 100, 100), "")

    def test_threshold_and_ambiguity(self):
        self.assertIsNone(choose([], .55))
        self.assertIsNone(choose([(1, 1, .54)], .55))
        self.assertIsNone(choose([(1, 1, .75), (2, 1, .74)], .55))
        self.assertIsNone(choose([(1, 1, float("nan"))], .55))
        self.assertEqual(choose([(1, 1, .75), (2, 1, .6)], .55), ((1, 1), .75))

    @patch("monitor.identify")
    def test_multiple_faces(self, identify):
        encoder = Mock()
        encoder.detect.return_value = (Mock(shape=(100, 100, 3)), [[0, 0, 10, 10]]*3)
        identify.side_effect = [((1, 1), .8), ((2, 1), .7), ((1, 1), .9)]
        self.assertEqual(observations(Mock(), encoder, b"", [], .55), {(2, 1, ""): .7})

    def test_confirm_same_zone_and_revision(self):
        db = Mock()
        db.execute.return_value.rowcount = 1
        first = {(1, 1, "a"): .8, (2, 1, "b"): .9, (3, 1, "b"): .6}
        second = {(1, 1, "b"): .8, (2, 2, "b"): .9, (3, 1, "b"): .7}
        self.assertEqual(record(db, 4, 5, first, second), 1)
        self.assertEqual(db.execute.call_args.args[1][:2], ("b", .6))

    @patch("monitor.update_health")
    @patch("monitor.portrait", return_value="jpeg")
    @patch("monitor.identify", return_value=None)
    def test_unmatched_only_same_zone(self, identify, portrait, health):
        from monitor import sample
        encoder = Mock()
        image = Mock(shape=(100, 100, 3))
        encoder.feature.return_value = [1.0] + [0.0] * 127
        zones = [dict(x=0, y=0, width=.5, height=1, name="left"),
                 dict(x=.5, y=0, width=.5, height=1, name="right")]
        db = Mock()
        for x in (10, 70):
            encoder.detect.side_effect = [(image, [[10, 10, 10, 10]]),
                                          (image, [[x, 10, 10, 10]])]
            self.assertEqual(sample(db, encoder, Mock(), .55, 3, 1, "", zones), 0)
            health.assert_called_with(db, 3, 1, False, x == 10)

    @patch("monitor.update_health")
    def test_capacity_is_not_offline(self, health):
        from monitor import sample
        from urllib.error import HTTPError
        db, client = Mock(), Mock()
        for status in (429, 403, 502, 504):
            health.reset_mock()
            client.snapshot.side_effect = HTTPError("", status, "", {}, None)
            self.addCleanup(client.snapshot.side_effect.close)
            with self.assertRaises(HTTPError):
                sample(db, Mock(), client, .55, 3, 1, "", [])
            if status in (502, 504):
                health.assert_called_once_with(db, 3, 1, True)
            else:
                health.assert_not_called()


class AngleTests(unittest.TestCase):
    def test_only_yaw_retries_with_mirrored_crop(self):
        from encode import side_view
        encoder = Mock()
        face = [0, 0, 100, 100, 30, 30, 70, 30, 50, 50, 35, 70, 65, 70]
        self.assertIsNone(side_view(encoder, "frame", face))
        for nose in (40, 60):
            face[8] = nose
            retry = side_view(encoder, "frame", face)
            encoder.feature.assert_not_called()
            retry()
            encoder.feature.assert_called_once_with("frame", face, mirrored=True)
            encoder.feature.reset_mock()

    @patch("monitor.candidates")
    def test_retry_respects_identity_threshold_and_competing_person(self, candidates):
        from monitor import identify
        retry = Mock(return_value="mirror")
        candidates.side_effect = [[(1, 1, .49)], [(1, 1, .72)]]
        self.assertEqual(identify(None, "original", .55, alternative=retry), ((1, 1), .72))
        for score in (.54, .58):
            candidates.side_effect = [[(2, 1, .54)], [(1, 1, score)]]
            self.assertIsNone(identify(None, "original", .55, alternative=retry))
        retry.reset_mock()
        candidates.side_effect = [[(1, 1, .72), (2, 1, .70)], [(1, 1, .8)]]
        self.assertIsNone(identify(None, "original", .55, alternative=retry))
        self.assertEqual(identify(None, "original", .55, alternative=retry), ((1, 1), .8))
        retry.assert_not_called()

    @patch("monitor.update_health")
    @patch("monitor.observations")
    def test_two_of_three_same_person_revision_and_zone(self, observations, health):
        from monitor import sample
        key = (1, 3, "door")
        hit = {key: .81}
        for frames, expected in [
            ([hit, hit], 1),
            ([hit, {}, {key: .65}], 1),
            ([{}, hit, hit], 1),
            ([hit, {}, {}], 0),
            ([hit, {}, {(1, 3, "hall"): .8}], 0),
            ([hit, {}, {(2, 3, "door"): .8}], 0),
            ([hit, {}, {(1, 4, "door"): .8}], 0),
        ]:
            with self.subTest(frames=frames):
                db, client = Mock(), Mock()
                db.execute.return_value.rowcount = 1
                def observe(*args, **kwargs):
                    if len(args) > 5 and not frames[0]:
                        args[5].add("door")
                    return frames.pop(0)
                observations.side_effect = observe
                self.assertEqual(sample(db, Mock(), client, .55, 1, 1, "url", []), expected)
                self.assertEqual(db.execute.call_count, expected)
                self.assertFalse(frames)
