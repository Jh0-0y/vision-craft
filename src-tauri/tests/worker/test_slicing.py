"""Slice inference (`resources/worker/slicing.py`): tiling-v1 positions on the bundled code,
the start message's `slice` check, merge-v1, and `predict` with a stand-in model (numpy only).
Run from src-tauri: python -I -B -m unittest discover -s tests/worker -t tests/worker
"""

import sys
import threading
import unittest
from pathlib import Path
from types import SimpleNamespace

try:
    import numpy as np
except ImportError:
    raise unittest.SkipTest("numpy not installed (the engine's Python has it)")

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[1] / "resources" / "worker"))

import slicing  # noqa: E402
from job import JobFailed  # noqa: E402
from test_tiling_rule import POSITION_ERRORS, POSITIONS  # noqa: E402

OK = {"tile": 640, "stride": 512, "match": "ios", "threshold": 0.5}


class Positions(unittest.TestCase):
    def test_tiling_v1_section_8_table(self):
        for args, want in POSITIONS:
            self.assertEqual(slicing.tiles(*args), want, args)
        for args in POSITION_ERRORS:
            self.assertRaises(ValueError, slicing.tiles, *args)

    def test_default_stride(self):
        self.assertEqual([slicing.default_stride(t) for t in (320, 640, 1280)], [256, 512, 1024])


class Options(unittest.TestCase):
    def test_null_and_good(self):
        self.assertIsNone(slicing.options(None, 640))
        self.assertEqual(slicing.options({**OK, "threshold": 1 / 2}, 640),
                         {"rule": "merge-v1", "tiling": "tiling-v1", "tile": 640, "stride": 512,
                          "match": "ios", "threshold": 0.5})
        self.assertEqual(slicing.options({**OK, "stride": 640, "match": "iou", "threshold": 0.9}, 640)["match"], "iou")

    def test_bad(self):
        for bad in ({**OK, "tile": 600}, {**OK, "stride": 0}, {**OK, "stride": 641}, {**OK, "match": "nms"},
                    {**OK, "threshold": 0.05}, {**OK, "threshold": 0.95}, {**OK, "threshold": "0.5"},
                    {**OK, "tile": 640.0}, {k: v for k, v in OK.items() if k != "match"}, [640], "x"):
            with self.assertRaises(JobFailed, msg=bad) as c:
                slicing.options(bad, 640)
            self.assertEqual(c.exception.code, "bad_start")
        with self.assertRaises(JobFailed):  # the tile is the model's input size
            slicing.options(OK, 1024)


def merge(boxes, match="ios", threshold=0.5, max_det=300):
    """boxes: (x1, y1, x2, y2, conf, cls, tile) rows -> kept row indices."""
    a = np.asarray(boxes, dtype=float).reshape(-1, 7)
    return slicing.merge(a[:, :4], a[:, 4], a[:, 5].astype(int), a[:, 6].astype(int), match, threshold, max_det).tolist()


BIG = (0, 0, 100, 100)
PIECE = (60, 0, 100, 40)  # inside BIG: IoS 1.0, IoU 0.16


class MergeV1(unittest.TestCase):
    def test_piece_from_another_tile_goes_with_ios_stays_with_iou(self):
        rows = [(*BIG, 0.9, 0, 0), (*PIECE, 0.8, 0, 1)]
        self.assertEqual(merge(rows, "ios"), [0])
        self.assertEqual(merge(rows, "iou"), [0, 1])
        self.assertEqual(merge(rows, "iou", threshold=0.16), [0])  # threshold is inclusive (>=)

    def test_lower_score_goes_whichever_is_bigger(self):
        self.assertEqual(merge([(*PIECE, 0.9, 0, 1), (*BIG, 0.8, 0, 0)]), [0])

    def test_same_tile_is_left_as_the_model_gave_it(self):
        self.assertEqual(merge([(*BIG, 0.9, 0, 0), (*PIECE, 0.8, 0, 0)]), [0, 1])

    def test_other_class_stays(self):
        self.assertEqual(merge([(*BIG, 0.9, 0, 0), (*PIECE, 0.8, 1, 1)]), [0, 1])

    def test_only_kept_boxes_remove(self):
        # 2 goes because of 0 (other tile); 1 overlaps 2 but 2 was dropped, and 1 is from 0's tile
        rows = [(0, 0, 50, 50, 0.9, 0, 0), (40, 0, 90, 50, 0.8, 0, 0), (0, 0, 45, 50, 0.7, 0, 1)]
        self.assertEqual(merge(rows), [0, 1])

    def test_coordinates_untouched_and_score_order_then_max_det(self):
        rows = [(0, 0, 10, 10, 0.3, 0, 0), (50, 50, 60, 60, 0.9, 1, 1), (20, 20, 30, 30, 0.6, 0, 2)]
        self.assertEqual(merge(rows), [1, 2, 0])
        self.assertEqual(merge(rows, max_det=2), [1, 2])  # max_det on the whole image

    def test_ties_keep_input_order_and_empty(self):
        self.assertEqual(merge([(0, 0, 10, 10, 0.5, 0, 0), (50, 50, 60, 60, 0.5, 0, 1)]), [0, 1])
        self.assertEqual(merge([]), [])

    def test_zero_area_box_does_not_divide_by_zero(self):
        self.assertEqual(merge([(*BIG, 0.9, 0, 0), (10, 10, 10, 20, 0.8, 0, 1)]), [0, 1])


def merge2(boxes, cut, match="ios", threshold=0.5, max_det=300):
    a = np.asarray(boxes, dtype=float).reshape(-1, 7)
    return slicing.merge(a[:, :4], a[:, 4], a[:, 5].astype(int), a[:, 6].astype(int), match, threshold, max_det,
                         cut).tolist()


class EdgeMargin(unittest.TestCase):
    def test_options(self):
        self.assertEqual(slicing.options({**OK, "edge_margin": None}, 640), slicing.options(OK, 640))
        self.assertEqual(slicing.options({**OK, "edge_margin": 8}, 640),
                         {"rule": "merge-v2", "tiling": "tiling-v1", "tile": 640, "stride": 512,
                          "match": "ios", "threshold": 0.5, "edge_margin": 8})
        self.assertEqual(slicing.options({**OK, "edge_margin": 0}, 640)["edge_margin"], 0)
        for bad in (-1, 65, 8.0, "8", True):
            with self.assertRaises(JobFailed, msg=bad):
                slicing.options({**OK, "edge_margin": bad}, 640)

    def test_cut_piece_no_longer_removes_the_whole_box(self):
        rows = [(*PIECE, 0.9, 0, 1), (*BIG, 0.8, 0, 0)]
        self.assertEqual(merge(rows), [0])  # merge-v1: the higher piece wins
        self.assertEqual(merge2(rows, [True, False]), [1])  # merge-v2: the whole box is looked at first
        self.assertEqual(merge2(rows, [False, False]), merge(rows))  # nothing cut = merge-v1
        self.assertEqual(merge2(rows, [True, True]), merge(rows))

    def test_cut_box_alone_stays_and_output_is_score_order(self):
        rows = [(0, 0, 10, 10, 0.9, 0, 0), (50, 50, 60, 60, 0.5, 0, 1)]
        self.assertEqual(merge2(rows, [True, False]), [0, 1])

    def test_edge_cut_only_on_inner_sides(self):
        b = np.array([[2, 30, 20, 40], [30, 30, 40, 40], [30, 58, 40, 64], [44, 2, 60, 10.0]])
        # tile at (0, 0) 64x64 in a 200x150 image: left and top are the image border
        self.assertEqual(slicing.edge_cut(b, 0, 0, 64, 64, 200, 150, 8).tolist(), [False, False, True, True])
        # tile at (48, 48): every side is inner
        self.assertEqual(slicing.edge_cut(b, 48, 48, 64, 64, 200, 150, 8).tolist(), [True, False, True, True])
        self.assertEqual(slicing.edge_cut(b, 48, 48, 64, 64, 200, 150, 0).tolist(), [False, False, True, False])

    def test_predict_without_edge_margin_equals_merge_v1(self):
        """No edge_margin: the same boxes as before this field existed (merge-v1)."""
        img = np.zeros((150, 200, 3), np.uint8)
        a = slicing.predict(Overlapping(), img, OPT, ARGS, threading.Event())
        b = slicing.predict(Overlapping(), img, {**OPT, "edge_margin": None}, ARGS, threading.Event())
        a1 = slicing.predict(Overlapping(), img, OPT, ARGS, threading.Event())
        for x, y in zip(a, b):
            np.testing.assert_array_equal(x, y)
        # and merge-v1 itself on the gathered boxes: the higher, cut piece won
        self.assertEqual(len(a1[0]), 1)
        self.assertEqual(a1[1].tolist(), [np.float32(0.9)])

    def test_predict_with_edge_margin_keeps_the_whole_box(self):
        img = np.zeros((150, 200, 3), np.uint8)
        opt = slicing.options({"tile": 64, "stride": 48, "match": "ios", "threshold": 0.5, "edge_margin": 4}, 64)
        xyxy, conf, _, _ = slicing.predict(Overlapping(), img, opt, ARGS, threading.Event())
        self.assertEqual((xyxy.tolist(), conf.tolist()), ([[54.0, 10.0, 74.0, 30.0]], [np.float32(0.6)]))


class Overlapping:
    """One object at image x 52..74, y 10..30: tile (0, 0) sees it cut at its right side (x 52..64,
    score 0.9), tile (48, 0) sees it whole (crop x 6..26, score 0.6). Other tiles see nothing."""

    seen = 0  # tile number across predict calls

    def predict(self, crops, imgsz, batch, verbose, predictor, **args):
        out = []
        for _ in crops:
            n, self.seen = self.seen, self.seen + 1
            xy, cf = {0: ([[52, 10, 64, 30]], [0.9]), 1: ([[6, 10, 26, 30]], [0.6])}.get(n, (np.zeros((0, 4)), []))
            out.append(SimpleNamespace(boxes=SimpleNamespace(xyxy=Arr(xy).reshape(-1, 4), conf=Arr(cf),
                                                             cls=Arr([0] * len(cf)))))
        return out


class FakeYolo:
    """predict(crops) -> one box per crop at (1, 2, 11, 12) in crop pixels, conf by call order."""

    def __init__(self):
        self.calls = []

    def predict(self, crops, imgsz, batch, verbose, predictor, **args):
        self.calls.append((len(crops), imgsz, batch, args))
        out = []
        for c in crops:
            boxes = SimpleNamespace(xyxy=Arr([[1, 2, 11, 12]]), conf=Arr([0.5 + 0.01 * len(out)]), cls=Arr([0]))
            out.append(SimpleNamespace(boxes=boxes, shape=c.shape))
        return out


class Arr(np.ndarray):
    def __new__(cls, v):
        return np.asarray(v, dtype=np.float32).view(cls)

    def cpu(self):
        return self

    def numpy(self):
        return np.asarray(self)


OPT = slicing.options({"tile": 64, "stride": 48, "match": "ios", "threshold": 0.5}, 64)
ARGS = {"conf": 0.25, "iou": 0.7, "max_det": 300, "device": "cpu"}


class Predict(unittest.TestCase):
    def test_boxes_move_to_image_pixels_in_chunks(self):
        img = np.zeros((150, 200, 3), np.uint8)
        spots = slicing.tiles(200, 150, 64, 48)
        self.assertEqual(len(spots), 12)
        y, msgs = FakeYolo(), []
        xyxy, conf, cls, n = slicing.predict(y, img, OPT, ARGS, threading.Event(), msgs.append)
        self.assertEqual(n, 12)
        self.assertEqual([c[0] for c in y.calls], [8, 4])  # CHUNK tiles per call
        self.assertEqual({(c[1], c[2] == c[0]) for c in y.calls}, {(64, True)})
        self.assertEqual(y.calls[0][3], ARGS)
        self.assertEqual([(m["done"], m["total"]) for m in msgs], [(8, 12), (12, 12)])
        # far-apart tiles keep their boxes, each moved by its tile's corner; neighbours' boxes don't overlap
        self.assertEqual(sorted(map(tuple, xyxy.tolist())), sorted((x + 1, y_ + 2, x + 11, y_ + 12) for x, y_, _, _ in spots))
        self.assertEqual(xyxy.dtype, np.float64)
        self.assertEqual(set(cls.tolist()), {0})
        self.assertEqual(conf.tolist(), sorted(conf.tolist(), reverse=True))

    def test_small_image_is_one_tile_of_its_own_size(self):
        y = FakeYolo()
        _, _, _, n = slicing.predict(y, np.zeros((40, 50, 3), np.uint8), OPT, ARGS, threading.Event())
        self.assertEqual((n, y.calls[0][0]), (1, 1))

    def test_stop_between_chunks(self):
        stop = threading.Event()
        stop.set()
        y = FakeYolo()
        self.assertIsNone(slicing.predict(y, np.zeros((150, 200, 3), np.uint8), OPT, ARGS, stop))
        self.assertEqual(y.calls, [])


if __name__ == "__main__":
    unittest.main()
