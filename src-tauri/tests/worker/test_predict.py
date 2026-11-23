"""Image inference job (`kind: predict-image`), plain and sliced, against Ultralytics' own predict.
Run from src-tauri: python -I -B -m unittest discover -s tests/worker -t tests/worker
Needs the engine's Python (skipped otherwise). conf is 0.001 because the tiny generated model
is untrained (its scores sit near 0.01).
"""

import json
import unittest

from engine_case import EngineCase

REF = r"""
import json, sys
from ultralytics import YOLO
(r,) = YOLO(sys.argv[1]).predict(sys.argv[2], imgsz=64, conf=0.001, iou=0.7, max_det=300, device="cpu",
                                 verbose=False, save=False)
b = r.boxes
print(json.dumps([[int(c), float(s), *map(float, xy)] for xy, s, c in zip(b.xyxy.tolist(), b.conf.tolist(), b.cls.tolist())]))
"""
RESULT = {"stopped", "cleaned", "width", "height", "names", "boxes", "settings", "tiles", "timing"}
SLICE = {"tile": 64, "stride": 48, "match": "ios", "threshold": 0.5}


class Predict(EngineCase):
    def start(self, **kw):
        return {"kind": "predict-image", "weights": self.w, "cleaned": True, "image": str(self.ds / "images/val/0.png"),
                "out": str(self.tmp / "out"), "imgsz": 64, "conf": 0.001, "iou": 0.7, "max_det": 300,
                "device": "cpu", "slice": None, **kw}

    def rows(self, r):
        return [[b["cls"], b["conf"], *b["xyxy"]] for b in r["boxes"]]

    def assertSameBoxes(self, got, want):
        self.assertEqual([g[0] for g in got], [w[0] for w in want])
        for g, w in zip(got, want):
            for a, b in zip(g[1:], w[1:]):
                self.assertAlmostEqual(a, b, delta=1e-4)

    def test_plain_equals_yolo_predict(self):
        msgs = self.job(self.start())
        self.assertEqual([m["type"] for m in msgs], ["done"])  # no progress for plain inference
        r = msgs[0]["result"]
        self.assertEqual(set(r), RESULT)
        self.assertEqual((r["stopped"], r["cleaned"], r["width"], r["height"], r["names"], r["tiles"]),
                         (False, True, 64, 64, ["box"], 1))
        self.assertEqual(r["settings"], {"imgsz": 64, "conf": 0.001, "iou": 0.7, "max_det": 300, "slice": None})
        ref = json.loads(self.py(REF, self.w, self.start()["image"], env={"TORCH_FORCE_WEIGHTS_ONLY_LOAD": "0"})
                         .splitlines()[-1])
        self.assertGreater(len(ref), 0)
        self.assertSameBoxes(self.rows(r), ref)
        self.assertEqual([b["conf"] for b in r["boxes"]], sorted((b["conf"] for b in r["boxes"]), reverse=True))

    def test_one_tile_slice_equals_plain(self):
        plain = self.job(self.start())[0]["result"]
        r = self.job(self.start(slice=SLICE))[-1]["result"]
        self.assertEqual(r["tiles"], 1)
        self.assertEqual(r["settings"]["slice"], {"rule": "merge-v1", "tiling": "tiling-v1", **SLICE})
        self.assertSameBoxes(self.rows(r), self.rows(plain))

    def test_sliced_wide_image(self):
        msgs = self.job(self.start(image=str(self.ds / "wide.png"), slice=SLICE))
        r = msgs[-1]["result"]
        self.assertEqual((r["width"], r["height"], r["tiles"]), (200, 150, 12))
        self.assertEqual([(m["stage"], m["done"], m["total"]) for m in msgs if m["type"] == "progress"],
                         [("slice", 8, 12), ("slice", 12, 12)])
        for b in r["boxes"]:  # original pixels: inside the image
            x1, y1, x2, y2 = b["xyxy"]
            self.assertTrue(0 <= x1 <= x2 <= 200 and 0 <= y1 <= y2 <= 150, b)

    def test_stop_while_sliced(self):
        r = self.call("predict", self.start(image=str(self.ds / "wide.png"), slice=SLICE), stopped=True)
        self.assertEqual((r["type"], r["result"], r["progress"]), ("done", {"stopped": True, "cleaned": True}, []))

    def test_image_errors(self):
        bad = self.tmp / "bad.png"
        bad.write_bytes(b"not an image")
        (m,) = self.job(self.start(image=str(bad)))
        self.assertEqual((m["code"], m["reason"], m["src"]), ("data_error", "unreadable", str(bad)))
        (m,) = self.job(self.start(), env={"OPENCV_IO_MAX_IMAGE_PIXELS": "1000"})  # 64x64 is over 1000 pixels
        self.assertEqual((m["code"], m["reason"]), ("data_error", "image_too_large"))

    def test_bad_start(self):
        (m,) = self.job({k: v for k, v in self.start().items() if k != "out"})
        self.assertEqual((m["code"], m["message"]), ("bad_start", "out"))
        (m,) = self.job(self.start(max_det=True))
        self.assertEqual((m["code"], m["message"]), ("bad_start", "max_det"))


if __name__ == "__main__":
    unittest.main()
