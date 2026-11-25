"""Validation details (`resources/worker/valdetail.py`): the confusion-matrix pairing, TP/FP/FN,
wrong images and the size limit, on hand-made boxes (numpy only; the engine part is in test_val).
Run from src-tauri: python -I -B -m unittest discover -s tests/worker -t tests/worker
"""

import json
import sys
import unittest
from pathlib import Path

try:
    import numpy as np
except ImportError:
    raise unittest.SkipTest("numpy not installed (the engine's Python has it)")

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "resources" / "worker"))

import valdetail  # noqa: E402


def rec(file, gt, pred):
    """gt: [(cls, x1, y1, x2, y2)], pred: [(cls, conf, x1, y1, x2, y2)]."""
    g = np.asarray(gt, dtype=float).reshape(-1, 5)
    p = np.asarray(pred, dtype=float).reshape(-1, 6)
    return (file, g[:, 1:], g[:, 0].astype(int), p[:, 2:], p[:, 1], p[:, 0].astype(int))


class Judge(unittest.TestCase):
    def test_counts_matrix_and_wrong_images(self):
        records = [
            rec("/d/a.png", [(0, 0, 0, 10, 10), (1, 20, 20, 30, 30)],
                [(0, 0.9, 0, 0, 10, 10), (0, 0.8, 20, 20, 30, 30), (1, 0.7, 50, 50, 60, 60),
                 (1, 0.1, 0, 0, 10, 10)]),  # TP 0, cls 0 predicted for a 1 (wrong_class), FP 1, below 0.25
            rec("/d/b.png", [(1, 0, 0, 10, 10)], []),  # FN 1
            rec("/d/c.png", [(0, 0, 0, 10, 10)], [(0, 0.5, 1, 1, 10, 10)]),  # TP (IoU 0.81)
        ]
        M, wrong = valdetail.judge(records, 2)
        # rows = truth (0, 1, background), columns = prediction
        self.assertEqual(M.tolist(), [[2, 0, 0], [1, 0, 1], [0, 1, 0]])
        self.assertEqual([(w["name"], w["fp"], w["fn"]) for w in wrong], [("a.png", 2, 1), ("b.png", 0, 1)])
        a = wrong[0]["boxes"]
        self.assertEqual([b["kind"] for b in a], ["wrong_class", "fp"])
        self.assertEqual((a[0]["cls"], a[0]["true_cls"], a[0]["xyxy"], a[0]["true_xyxy"]),
                         (0, 1, [20.0, 20.0, 30.0, 30.0], [20.0, 20.0, 30.0, 30.0]))
        self.assertEqual(wrong[1]["boxes"], [{"kind": "fn", "cls": 1, "xyxy": [0.0, 0.0, 10.0, 10.0]}])
        self.assertEqual(wrong[0]["file"], "/d/a.png")

    def test_each_label_and_prediction_pairs_once_by_iou(self):
        # two predictions on one label: the better one pairs, the other is an FP
        records = [rec("x.png", [(0, 0, 0, 10, 10)], [(0, 0.9, 0, 0, 10, 8), (0, 0.6, 0, 0, 10, 10)])]
        M, wrong = valdetail.judge(records, 1)
        self.assertEqual(M.tolist(), [[1, 0], [1, 0]])
        self.assertEqual(wrong[0]["boxes"], [{"kind": "fp", "cls": 0, "xyxy": [0.0, 0.0, 10.0, 8.0]}])

    def test_iou_must_be_above_045(self):
        # IoU exactly 0.45 is not a pair (Ultralytics uses >)
        g = np.array([[0, 0, 100, 10.0]])
        p = np.array([[0, 0, 45, 10.0]])
        self.assertAlmostEqual(valdetail.box_iou(g, p)[0, 0], 0.45)
        self.assertEqual(valdetail.pairs(g, p), [])
        self.assertEqual(valdetail.pairs(np.zeros((0, 4)), p), [])

    def test_caps(self):
        many = [(0, 0.9, i * 20, 0, i * 20 + 10, 10) for i in range(150)]
        records = [rec(f"{i:03}.png", [], many if i == 0 else [many[0]]) for i in range(60)]
        _, wrong = valdetail.judge(records, 1)
        self.assertEqual((wrong[0]["name"], wrong[0]["fp"], len(wrong[0]["boxes"])), ("000.png", 150, 100))
        self.assertEqual(len(wrong), 60)  # detail() keeps the first 50 and the total


class Fit(unittest.TestCase):
    def result(self, n_cls: int, wrong: int):
        curve = [0.1234] * 101
        return {"curves": {"per_class": [{"cls": i, "precision": curve, "recall": curve, "f1": curve,
                                          "pr_precision": curve} for i in range(n_cls)]},
                "confusion": {"matrix": [[123456] * (n_cls + 1)] * (n_cls + 1)},
                "wrong_images": [{"boxes": [{"kind": "fp", "cls": 0, "xyxy": [1000.25] * 4}] * 100}] * wrong}

    def test_small_stays(self):
        r = self.result(2, 1)
        self.assertEqual(valdetail.fit(json.loads(json.dumps(r))), r)

    def test_order_per_class_curves_then_matrix_then_boxes(self):
        r = valdetail.fit(self.result(200, 1))  # curves alone are ~1.5 MB
        self.assertIsNone(r["curves"]["per_class"])
        self.assertIsNotNone(r["confusion"]["matrix"])
        r = valdetail.fit(self.result(400, 1))  # the matrix too
        self.assertEqual((r["curves"]["per_class"], r["confusion"]["matrix"]), (None, None))
        self.assertEqual(len(r["wrong_images"][0]["boxes"]), 100)
        r = valdetail.fit(self.result(1, 150))  # more than 50 x 100 can be: only to pass the limit
        self.assertEqual(r["wrong_images"][0]["boxes"], [])
        self.assertLessEqual(len(json.dumps(r)), valdetail.LIMIT)


if __name__ == "__main__":
    unittest.main()
