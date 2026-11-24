"""wbf-v1 (`resources/worker/fuse.py`) against values worked out by hand from the standard WBF
(ensemble_boxes `conf_type="avg"`). Needs numpy only."""

import sys
import unittest
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "resources" / "worker"))

import fuse  # noqa: E402

BOTH = {"car": (2, 2.0), "person": (2, 2.0)}


def one(boxes, score, cls):
    return np.array(boxes, dtype=float).reshape(-1, 4), np.array(score, dtype=float), list(cls)


class Wbf(unittest.TestCase):
    def fused(self, models, weights=None, can_give=BOTH, thr=0.55):
        out = fuse.wbf(models, weights or [1.0] * len(models), can_give, thr)
        return sorted(((c, [round(v, 6) for v in xy], round(s, 6)) for c, xy, s in out), key=lambda b: -b[2])

    def test_overlap_is_averaged_by_score(self):
        # IoU 81/119 = 0.68 > 0.55; box = (0.9*a + 0.6*b) / 1.5; score = mean(0.9, 0.6) * 2/2
        got = self.fused([one([0, 0, 10, 10], [0.9], ["car"]), one([1, 1, 11, 11], [0.6], ["car"])])
        self.assertEqual(got, [("car", [0.4, 0.4, 10.4, 10.4], 0.75)])

    def test_no_overlap_halves_the_score(self):
        got = self.fused([one([0, 0, 10, 10], [0.9], ["car"]), one([20, 20, 30, 30], [0.6], ["car"])])
        self.assertEqual(got, [("car", [0, 0, 10, 10], 0.45), ("car", [20, 20, 30, 30], 0.3)])

    def test_class_only_one_model_gives_keeps_its_score(self):
        can = {"car": (1, 1.0), "dog": (1, 1.0)}
        got = self.fused([one([0, 0, 10, 10], [0.8], ["dog"]), one([0, 0, 10, 10], [0.7], ["car"])], can_give=can)
        self.assertEqual(got, [("dog", [0, 0, 10, 10], 0.8), ("car", [0, 0, 10, 10], 0.7)])

    def test_two_boxes_of_one_model(self):
        # IoU 0.9: one cluster of two; y2 = (0.9*10 + 0.5*9) / 1.4; score = 0.7 * min(2, 2) / 2
        got = self.fused([one([[0, 0, 10, 10], [0, 0, 10, 9]], [0.9, 0.5], ["car", "car"]), one([], [], [])])
        self.assertEqual(got, [("car", [0, 0, 10, round(13.5 / 1.4, 6)], 0.7)])

    def test_other_class_is_not_fused(self):
        got = self.fused([one([0, 0, 10, 10], [0.9], ["car"]), one([0, 0, 10, 10], [0.6], ["person"])])
        self.assertEqual(got, [("car", [0, 0, 10, 10], 0.45), ("person", [0, 0, 10, 10], 0.3)])

    def test_model_weights(self):
        # scores 1.8 and 0.6; box = (1.8*a + 0.6*b) / 2.4; score = mean(1.8, 0.6) * 2 / (2 + 1)
        got = self.fused([one([0, 0, 10, 10], [0.9], ["car"]), one([1, 1, 11, 11], [0.6], ["car"])],
                         weights=[2.0, 1.0], can_give={"car": (2, 3.0)})
        self.assertEqual(got, [("car", [0.25, 0.25, 10.25, 10.25], 0.8)])

    def test_iou_equal_to_threshold_does_not_join(self):
        got = self.fused([one([0, 0, 10, 10], [0.9], ["car"]), one([0, 0, 10, 5], [0.6], ["car"])], thr=0.5)
        self.assertEqual(len(got), 2)

    def test_joins_the_best_overlapping_fused_box(self):
        # two fused boxes exist; the third box overlaps the second more
        got = self.fused([one([[0, 0, 10, 10], [6, 0, 16, 10]], [0.9, 0.8], ["car", "car"]),
                          one([5.5, 0, 15.5, 10], [0.7], ["car"])], thr=0.3)
        self.assertEqual(len(got), 2)
        self.assertEqual(got[1], ("car", [0, 0, 10, 10], 0.45))
        self.assertAlmostEqual(got[0][1][0], (0.8 * 6 + 0.7 * 5.5) / 1.5, places=5)
        self.assertEqual(got[0][2], 0.75)


if __name__ == "__main__":
    unittest.main()
