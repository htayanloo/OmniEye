import unittest
from unittest.mock import Mock, patch

import scene
from monitor import CameraState, monitor_enabled, sample


class Engines(unittest.TestCase):
    def test_only_active_consumers_need_background_streams(self):
        off = dict(faces=False, people=False, objects=False, desks=False)
        self.assertTrue(monitor_enabled(None, False))
        self.assertFalse(monitor_enabled(off, True))
        self.assertFalse(monitor_enabled(dict(off, desks=True), False))
        self.assertTrue(monitor_enabled(dict(off, desks=True), True))
        self.assertFalse(monitor_enabled(dict(off, faces=True, archive=False, attendance=False), True))

    @patch("monitor.archive_best")
    @patch("monitor.record")
    @patch("scene.sync")
    @patch("scene.detect", return_value=[])
    def test_anonymous_monitor_skips_face_model(self, detect, sync, record, archive):
        state = CameraState(dict(faces=False, people=False, objects=False), True)
        state.motion = Mock()
        encoder, client = Mock(), Mock()
        client.snapshot.return_value = b"jpeg"
        sample(Mock(), encoder, client, .55, 1, 1, "url", [], state=state)
        encoder.detect.assert_not_called()
        detect.assert_called_once()
        sync.assert_called_once()
        record.assert_not_called()
        archive.assert_not_called()

    @patch("monitor.Tracks")
    @patch("scene.detect")
    def test_face_only_skips_scene_model(self, detect, tracks):
        state = CameraState(dict(people=False, objects=False, desks=False), True)
        state.motion = Mock()
        encoder, client = Mock(), Mock()
        client.snapshot.return_value = b"jpeg"
        encoder.detect.return_value = Mock(shape=(100, 100, 3)), None
        sample(Mock(), encoder, client, .55, 1, 1, "url", [], state=state)
        encoder.detect.assert_called_once()
        detect.assert_not_called()

    def test_desk_only_has_no_scene_alerts_and_disabled_desks_do_not_write(self):
        db = Mock()
        desk = dict(id="d", x=0, y=0, width=1, height=1)
        person = dict(label="person", x=.2, y=.2, width=.2, height=.2)
        chair = dict(person, label="chair")
        opts = dict(people=False, objects=False)
        db.execute.return_value.fetchone.return_value = (1, None, 1, [desk], opts)
        self.assertEqual(scene.sync(db, 3, 5, [person]), [])
        self.assertEqual(db.execute.call_args.args[1], (3, 5, ["d"], "{}"))
        opts.update(people=True, desks=False)
        db.reset_mock()
        self.assertEqual(scene.sync(db, 3, 5, [person, chair]), [person])
        self.assertFalse(any("observe_desk_people" in c.args[0] for c in db.execute.call_args_list))
        opts.update(people=False, objects=True)
        self.assertEqual(scene.sync(db, 3, 5, [person, chair]), [chair])

    def test_map_sighting_only_contains_ids_and_counts(self):
        db = Mock()
        scene.building_sighting(db, 3, 2, [], [{"label":"chair"}], version=5)
        db.execute.assert_not_called()
        scene.building_sighting(db, 3, 2, [7, None], [{"label":"person"}], version=5)
        self.assertEqual(db.execute.call_args.args[1], ([7], 2, 1, [], 3, 2, 5, True, True))
        only_face = dict(faces=True, people=False, objects=False, desks=False, attendance=False, archive=False)
        self.assertTrue(monitor_enabled(only_face, False, 5))
        self.assertFalse(monitor_enabled(only_face, False, None))
