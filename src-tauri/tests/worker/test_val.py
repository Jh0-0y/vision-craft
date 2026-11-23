"""Validation job (`kind: val`), plain and slice score, against Ultralytics' own val.
Run from src-tauri: python -I -B -m unittest discover -s tests/worker -t tests/worker
Needs the engine's Python (skipped otherwise). The real-weights comparison (yolo26n, a trained
best.pt, ...) is in the P5 report; here a tiny generated model on CPU.
"""

import json
import unittest

from engine_case import EngineCase

REF = r"""
import json, sys
from ultralytics import YOLO
w, data, out, rect = sys.argv[1:5]
m = YOLO(w).val(data=data, imgsz=64, batch=4, conf=0.001, iou=0.7, max_det=300, device="cpu", rect=rect == "1",
                plots=False, verbose=False, project=out, name="ref", exist_ok=True)
print(json.dumps(m.results_dict))
"""
RESULT = {"stopped", "cleaned", "metrics", "per_class", "images", "instances", "names", "data_names",
          "names_differ", "settings", "timing"}
SLICE = {"tile": 64, "stride": 48, "match": "ios", "threshold": 0.5}


class Val(EngineCase):
    def start(self, **kw):
        return {"kind": "val", "weights": self.w, "cleaned": True, "data": str(self.ds / "data.yaml"),
                "out": str(self.tmp / "out"), "imgsz": 64, "batch": 4, "conf": 0.001, "iou": 0.7, "max_det": 300,
                "device": "cpu", "slice": None, **kw}

    def ref(self, rect: bool) -> float:
        # our own generated file: Ultralytics may open it directly here
        out = self.py(REF, self.w, str(self.ds / "data.yaml"), str(self.tmp / "ref"), "1" if rect else "0",
                      env={"TORCH_FORCE_WEIGHTS_ONLY_LOAD": "0"})
        return json.loads(out.splitlines()[-1])["metrics/mAP50-95(B)"]

    def test_plain_equals_yolo_val(self):
        msgs = self.job(self.start())
        r = msgs[-1]["result"]
        self.assertEqual(set(r), RESULT)
        self.assertEqual((r["stopped"], r["cleaned"], r["images"], r["instances"]), (False, True, 6, 12))
        self.assertEqual(set(r["metrics"]), {"precision", "recall", "mAP50", "mAP50-95"})
        self.assertEqual([c["cls"] for c in r["per_class"]], [0])
        self.assertEqual(r["settings"], {"imgsz": 64, "batch": 4, "conf": 0.001, "iou": 0.7, "max_det": 300,
                                         "split": "val", "slice": None})
        self.assertEqual((r["names"], r["data_names"], r["names_differ"]), (["box"], ["box"], False))
        self.assertGreater(r["metrics"]["mAP50-95"], 0)
        self.assertEqual(round(r["metrics"]["mAP50-95"], 4), round(self.ref(rect=True), 4))
        prog = [m for m in msgs if m["type"] == "progress"]
        self.assertEqual([(m["stage"], m["batch"], m["batches"]) for m in prog], [("val", 1, 2), ("val", 2, 2)])

    def test_one_tile_slice_equals_yolo_val_rect_false(self):
        """ADR-007 decision 6: a tile covering the whole image scores as plain val."""
        msgs = self.job(self.start(slice=SLICE))
        r = msgs[-1]["result"]
        self.assertEqual(set(r), RESULT | {"wide_objects"})
        self.assertEqual(r["settings"]["slice"], {"rule": "merge-v1", "tiling": "tiling-v1", **SLICE})
        self.assertEqual(r["wide_objects"], 12)  # every box is wider than tile - stride = 16
        self.assertEqual(round(r["metrics"]["mAP50-95"], 4), round(self.ref(rect=False), 4))
        prog = [m for m in msgs if m["type"] == "progress"]
        self.assertEqual([(m["stage"], m["done"], m["total"]) for m in prog], [("slice", i, 6) for i in range(1, 7)])

    def test_names_differ_and_class_mismatch(self):
        r = self.job(self.start(data=str(self.ds / "renamed.yaml")))[-1]["result"]
        self.assertEqual((r["data_names"], r["names_differ"]), (["square"], True))
        (m,) = self.job(self.start(data=str(self.ds / "data2.yaml")))
        self.assertEqual((m["code"], m["model_nc"], m["data_nc"]), ("class_mismatch", 1, 2))

    def test_stop(self):
        for s in (None, SLICE):
            r = self.call("val", self.start(slice=s), stopped=True)
            self.assertEqual((r["type"], r["result"]), ("done", {"stopped": True, "cleaned": True}), s)

    def test_bad_start_and_data_error(self):
        (m,) = self.job({k: v for k, v in self.start().items() if k not in ("data", "batch")})
        self.assertEqual((m["code"], m["message"]), ("bad_start", "data, batch"))
        (m,) = self.job(self.start(conf=2))
        self.assertEqual((m["code"], m["message"]), ("bad_start", "conf"))
        (m,) = self.job(self.start(slice={**SLICE, "tile": 640}))  # tile must be imgsz
        self.assertEqual(m["code"], "bad_start")
        (m,) = self.job(self.start(data=str(self.tmp / "nope.yaml")))
        self.assertEqual((m["code"], m["reason"]), ("data_error", "dataset"))

    def test_uncleaned_weights_are_cleaned_first(self):
        p = self.tmp / "uncleaned.pt"
        p.write_bytes((self.ds / "w.pt").read_bytes())
        r = self.job(self.start(weights=str(p), cleaned=False))[-1]["result"]
        self.assertEqual((r["stopped"], r["cleaned"]), (False, True))
        self.assertNotEqual(p.read_bytes(), (self.ds / "w.pt").read_bytes())  # scrub rewrote it


if __name__ == "__main__":
    unittest.main()
