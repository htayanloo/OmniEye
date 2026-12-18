import unittest
from unittest.mock import Mock, patch
from pathlib import Path
from tempfile import TemporaryDirectory
import numpy as np
from body_tracks import BodyTracks
from encode import head_pose, unknown_signature
from pipeline import Tracks, quality
from overhead import scrfd_rows, Overhead, Yolo
from compare_models import evaluate


class Continuity(unittest.TestCase):
    def setUp(self):
        self.body = BodyTracks()
        self.box = (.1,.1,.4,.7)

    def update(self, now, identities, box=None):
        centers = [(.24,.2)]*len(identities)
        hints = self.body.link([box or self.box], {0:5}, centers, identities, now)
        return identities, hints

    def test_requires_two_direct_matches_and_absolute_expiry(self):
        self.update(0,[4])
        self.assertEqual(self.update(1,[]),([],{}))
        self.update(2,[4])
        self.update(3,[4])
        self.assertEqual(self.update(4,[]),([4],{}))
        self.assertEqual(self.update(7,[]),([4],{}))
        self.assertEqual(self.update(9,[]),([],{}))

    def test_uncertain_identity_only_suggested(self):
        self.update(0,[4])
        self.update(1,[4])
        self.assertEqual(self.update(2,[None]),([None],{0:4}))
        self.assertEqual(self.update(3,[]),([],{}))

    def test_crossing_discontinuity_and_conflict_clear_identity(self):
        for kind in ("cross","lost","move","changed","shared"):
            self.update(0,[4])
            self.update(1,[4])
            if kind=="cross":
                self.body.link([self.box,self.box], {0:5,1:7}, [], [], 2)
            elif kind=="lost":
                self.body.update([],[],[])
            elif kind=="move":
                self.assertEqual(self.update(2,[],(.6,.1,.8,.7)),([],{}))
            else:
                self.update(2,[5] if kind=="changed" else [4,5])
            self.assertEqual(self.update(3,[]),([],{}),kind)

    def test_long_gap_resets_even_when_tracker_recycles_id(self):
        self.body.detect = Mock(return_value={0:1})
        people = [dict(label="person",x=.1,y=.1,width=.3,height=.6)]
        with patch("body_tracks.time.monotonic",side_effect=[0,1,5]):
            for _ in range(2):
                self.body.update(people,[(.2,.2)],[1])
            ids = []
            self.body.update(people,[],ids)
            self.assertEqual(ids,[])


class Models(unittest.TestCase):
    def test_short_quality_window_never_crosses_zones(self):
        tracks = Tracks.__new__(Tracks)
        tracks.last,tracks.peaks = 1,{}
        self.assertTrue(tracks.usable(2,"door",80))
        self.assertFalse(tracks.usable(2,"door",15))
        self.assertTrue(tracks.usable(2,"stairs",15))
        self.assertTrue(tracks.usable(2,"door",70))
        tracks.recent = {}
        with patch("pipeline.time.monotonic",return_value=3):
            tracks.update(None)
        self.assertTrue(tracks.usable(2,"door",15))

    def test_scrfd_coordinates_and_landmarks(self):
        sizes = (32,8,2)
        heads = [np.zeros((n,d), np.float32) for d in (1,4,10) for n in sizes]
        heads[0][10] = .9
        heads[3][10] = (1,1,2,2)
        row, = scrfd_rows(heads,32,.5)
        np.testing.assert_array_equal(row[:4],[0,0,24,24])
        np.testing.assert_array_equal(row[4:14],[8]*10)
        with self.assertRaises(ValueError):
            scrfd_rows(heads[:6],32,.5)

    def test_embedding_contract(self):
        backend = Overhead.__new__(Overhead)
        backend.cv = Mock()
        backend.recognizer = Mock(return_value=[np.ones((1,512))])
        for backend.model in ("adaface","arcface"):
            self.assertAlmostEqual(np.linalg.norm(backend.feature(None)),1)
            self.assertEqual(backend.cv.dnn.blobFromImage.call_args.kwargs["swapRB"],backend.model=="arcface")
        backend.recognizer.return_value=[np.ones(128)]
        with self.assertRaises(ValueError):
            backend.feature(None)
        encoder = Mock()
        encoder.recognizer.feature.return_value=np.ones(128)
        with patch("encode.MODEL","arcface"):
            self.assertEqual(len(unknown_signature(encoder,None,None,[0]*512)),128)

    def test_yolo_maps_boxes_without_padding(self):
        detector = Yolo.__new__(Yolo)
        detector.cv = Mock()
        detector.cv.resize.return_value = np.zeros((320,640,3),np.uint8)
        detector.cv.dnn.NMSBoxesBatched.return_value = [0]
        rows = np.zeros((1,84,8400),np.float32)
        rows[0,:5,0]=[320,160,320,160,.8]
        detector.net=Mock(return_value=[rows])
        person, = detector(np.zeros((400,800,3),np.uint8))
        self.assertEqual(person["label"],"person")
        self.assertEqual([person[k] for k in ("x","y","width","height")],[.25,.25,.5,.5])

    def test_compare_known_and_unseen(self):
        with TemporaryDirectory() as folder:
            root=Path(folder)
            for name in ("gallery/a","query/a","query/b"):
                path=root/name
                path.mkdir(parents=True)
                (path/"sample.jpg").write_bytes(b"sample")
            result=evaluate(Mock(side_effect=[[1,0],[1,0],[0,1]]),root,.55)
            self.assertEqual((result["correct"],result["unknown"],result["false_accept"]),(1,1,0))

    def test_diagonal_and_profile_views(self):
        cv=Mock()
        cv.Laplacian.return_value=np.ones((4,4))
        crop=np.full((64,64,3),128,np.uint8)
        face=[0,0,100,100,30,30,70,30,50,52,35,70,65,70,.95]
        frontal=quality(cv,crop,face)
        for x,y,name in [(60,60,"down_left"),(40,60,"down_right"),(67,50,"far_left"),(33,50,"far_right")]:
            face[8:10]=[x,y]
            self.assertEqual(head_pose(face)[0],name)
            self.assertLess(quality(cv,crop,face),frontal)
