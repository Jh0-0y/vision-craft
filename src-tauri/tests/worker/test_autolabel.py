"""Auto-labeling job (`kind: autolabel`): one model gives `yolo predict`'s boxes (plain) and
`predict-image`'s (sliced), the class map, fusion plumbing, stop keeps whole batches, a bad .pt
fails before anything is written. conf is 0.001: the tiny generated model is untrained."""

import json
import unittest

from engine_case import WORKER, EngineCase

REF = r"""
import json, sys
from ultralytics import YOLO
m = YOLO(sys.argv[1])
out = {}
for p in sys.argv[2:]:
    (r,) = m.predict(p, imgsz=64, conf=0.001, iou=0.7, max_det=300, device="cpu", verbose=False, save=False)
    out[p] = [[int(c), *map(float, xy)] for xy, c in zip(r.boxes.xyxy.tolist(), r.boxes.cls.tolist())]
print(json.dumps(out))
"""
# Runs autolabel.run and sets stop once two batches have been written.
STOP_AFTER_TWO = r"""
import importlib, json, sys, threading
sys.path.insert(0, sys.argv[1])
import torch
from safeload.check import ENGINE_RESOURCES
from safeload.reduce import read_allowlist
names = read_allowlist(ENGINE_RESOURCES / "allowlist-load.txt", ENGINE_RESOURCES / "allowlist-load-extra.txt")
torch.serialization.add_safe_globals(
    [getattr(importlib.import_module(n.rpartition(".")[0]), n.rpartition(".")[2]) for n in sorted(names)])
import autolabel
stop = threading.Event()
def emit(m):
    if m.get("stage") == "write" and m["done"] >= 2 * json.loads(sys.argv[2])["batch"]:
        stop.set()
print(json.dumps(autolabel.run(json.loads(sys.argv[2]), emit, stop)))
"""
# Sets stop when the last model has finished the second batch, before that batch is written.
STOP_AFTER_LAST_MODEL = STOP_AFTER_TWO.replace(
    'm.get("stage") == "write" and m["done"] >= 2 *', 'm.get("stage") == "model" and m["done"] >= 1 *')
SLICE = {"tile": 64, "stride": 48, "match": "ios", "threshold": 0.5}


class Autolabel(EngineCase):
    n = 0

    def start(self, models=None, images=None, **kw):
        Autolabel.n += 1
        d = self.tmp / f"al{self.n}"
        d.mkdir()
        imgs = images if images is not None else self.paths()
        (d / "images.json").write_text(json.dumps([{"id": i, "path": p} for i, p in enumerate(imgs)]))
        model = {"weights": self.w, "cleaned": True, "imgsz": 64, "iou": 0.7, "max_det": 300, "map": {"0": "box"},
                 "slice": None}
        return {"kind": "autolabel", "images": str(d / "images.json"), "out": str(d / "result.jsonl"),
                "device": "cpu", "models": models or [model], "conf": 0.001, "batch": 4, **kw}

    def paths(self):
        return [str(self.ds / f"images/val/{i}.png") for i in range(6)] + [str(self.ds / "wide.png")]

    def lines(self, start):
        from pathlib import Path

        p = Path(start["out"])
        return [json.loads(x) for x in p.read_text().splitlines()] if p.exists() else None

    def assertBoxes(self, got, want):
        self.assertEqual(len(got), len(want))
        for g, w in zip(got, want):
            self.assertEqual(g["cls"], w[0])
            for a, b in zip(g["xyxy"], w[1:]):
                self.assertAlmostEqual(a, b, delta=1e-4)

    def test_one_model_equals_yolo_predict(self):
        s = self.start()
        msgs = self.job(s)
        r = msgs[-1]["result"]
        self.assertEqual((r["stopped"], r["done"], r["total"], r["errors"]), (False, 7, 7, 0))
        self.assertIsNone(r["settings"]["fusion"])
        lines = self.lines(s)
        self.assertEqual([x["id"] for x in lines], list(range(7)))
        ref = json.loads(self.py(REF, self.w, *self.paths(), env={"TORCH_FORCE_WEIGHTS_ONLY_LOAD": "0"}).splitlines()[-1])
        self.assertGreater(sum(map(len, ref.values())), 0)
        for x, p in zip(lines, self.paths()):
            self.assertEqual(x["n"], len(x["boxes"]))
            self.assertBoxes(x["boxes"], [["box", *b[1:]] for b in ref[p]])
        self.assertEqual(r["boxes"], sum(x["n"] for x in lines))
        stages = [m["stage"] for m in msgs if m["type"] == "progress"]
        self.assertEqual(stages, ["model", "write", "model", "write"])

    def test_one_sliced_model_equals_predict_image(self):
        model = {"weights": self.w, "cleaned": True, "imgsz": 64, "iou": 0.7, "max_det": 300, "map": {"0": "box"},
                 "slice": SLICE}
        wide = str(self.ds / "wide.png")
        s = self.start(models=[model], images=[wide])
        self.assertEqual(self.job(s)[-1]["type"], "done")
        pi = self.job({"kind": "predict-image", "weights": self.w, "cleaned": True, "image": wide,
                       "out": str(self.tmp / "pi"), "imgsz": 64, "conf": 0.001, "iou": 0.7, "max_det": 300,
                       "device": "cpu", "slice": SLICE})[-1]["result"]
        self.assertGreater(len(pi["boxes"]), 0)
        self.assertBoxes(self.lines(s)[0]["boxes"], [["box", *b["xyxy"]] for b in pi["boxes"]])

    def test_edge_margin_reaches_the_merge_like_predict_image(self):
        edge = {**SLICE, "edge_margin": 8}
        model = {"weights": self.w, "cleaned": True, "imgsz": 64, "iou": 0.7, "max_det": 300, "map": {"0": "box"},
                 "slice": edge}
        wide = str(self.ds / "wide.png")
        s = self.start(models=[model], images=[wide])
        r = self.job(s)[-1]["result"]
        self.assertEqual(r["settings"]["models"][0]["slice"], {"rule": "merge-v2", "tiling": "tiling-v1", **edge})
        pi = self.job({"kind": "predict-image", "weights": self.w, "cleaned": True, "image": wide,
                       "out": str(self.tmp / "pi-edge"), "imgsz": 64, "conf": 0.001, "iou": 0.7, "max_det": 300,
                       "device": "cpu", "slice": edge})[-1]["result"]
        self.assertBoxes(self.lines(s)[0]["boxes"], [["box", *b["xyxy"]] for b in pi["boxes"]])

    def test_two_models_fuse_and_map(self):
        one = self.start()
        self.job(one)
        base = self.lines(one)
        m = {"weights": self.w, "cleaned": True, "imgsz": 64, "iou": 0.7, "max_det": 300, "map": {"0": "box"},
             "slice": None}
        # The same model twice, fused at IoU 0.99: every box meets its twin, so the boxes are the
        # model's own. Only the copies collapse: the untrained model gives several boxes that NMS
        # keeps apart and the image border then clips to the same [0, 0, 64, 64].
        def coords(line):
            return {tuple(round(v, 3) for v in b["xyxy"]) for b in line["boxes"]}

        two = self.start(models=[m, m], fuse={"method": "wbf", "iou": 0.99, "weights": None})
        r = self.job(two)[-1]["result"]
        self.assertEqual(r["settings"]["fusion"], "wbf-v1")
        self.assertEqual([p["boxes"] for p in r["per_model"]], [sum(x["n"] for x in base)] * 2)
        for a, b in zip(self.lines(two), base):
            self.assertEqual(coords(a), coords(b))
            self.assertEqual(a["n"], len(coords(b)))
        # a model whose numbers are not in its map gives nothing; per_class_max caps a class
        none = {**m, "map": {"5": "dot"}}
        capped = self.start(models=[m, none], fuse={"method": "wbf", "iou": 0.99, "weights": None},
                            per_class_max={"box": 2})
        r = self.job(capped)[-1]["result"]
        self.assertEqual(r["per_model"][1]["boxes"], 0)
        for a, b in zip(self.lines(capped), base):
            self.assertEqual(a["n"], 2)
            self.assertLessEqual(coords(a), coords(b))

    def test_stop_keeps_whole_batches(self):
        s = self.start(images=self.paths() * 2, batch=3)  # 14 images, batches of 3
        r = json.loads(self.py(STOP_AFTER_TWO, str(WORKER), json.dumps({"max_bytes": 805_306_368, **s})).splitlines()[-1])
        self.assertEqual((r["stopped"], r["done"], r["total"]), (True, 6, 14))
        self.assertEqual([x["id"] for x in self.lines(s)], list(range(6)))

    def test_stop_after_every_model_keeps_that_batch(self):
        s = self.start(images=self.paths() * 2, batch=3)
        r = json.loads(self.py(STOP_AFTER_LAST_MODEL, str(WORKER), json.dumps({"max_bytes": 805_306_368, **s}))
                       .splitlines()[-1])
        self.assertEqual((r["stopped"], r["done"], r["total"]), (True, 6, 14))
        self.assertEqual([x["id"] for x in self.lines(s)], list(range(6)))

    def test_korean_folder_in_a_cp949_locale(self):
        """Korean Windows reads text in cp949 unless told otherwise (V2 review: bad_start).
        LC_ALL=ko_KR.CP949 makes this Python's stdin and default file encoding cp949 too."""
        import shutil
        from pathlib import Path

        d = self.tmp / "한글 폴더"
        d.mkdir(exist_ok=True)
        imgs = [shutil.copy(p, d / f"사진{i}.png") for i, p in enumerate(self.paths()[:3])]
        w = shutil.copy(self.w, d / "가중치.pt")
        m = {"weights": str(w), "cleaned": True, "imgsz": 64, "iou": 0.7, "max_det": 300, "map": {"0": "상자"},
             "slice": None}
        s = self.start(models=[m], images=[str(x) for x in imgs])
        s["out"] = str(d / "결과.jsonl")
        Path(s["images"]).write_text(json.dumps([{"id": i, "path": str(p)} for i, p in enumerate(imgs)],
                                                ensure_ascii=False), encoding="utf-8")
        msgs = self.job(s, env={"LC_ALL": "ko_KR.CP949"})
        self.assertEqual(msgs[-1]["type"], "done", msgs[-1])
        self.assertEqual((msgs[-1]["result"]["done"], msgs[-1]["result"]["errors"]), (3, 0))
        lines = [json.loads(x) for x in Path(s["out"]).read_text(encoding="utf-8").splitlines()]
        self.assertEqual({b["cls"] for x in lines for b in x["boxes"]}, {"상자"})

    def test_stopped_before_start_writes_nothing(self):
        s = self.start()
        r = self.call("autolabel", s, stopped=True)
        self.assertEqual((r["type"], r["result"]["stopped"], r["result"]["done"]), ("done", True, 0))
        self.assertEqual(self.lines(s), [])

    def test_bad_pt_fails_before_any_line(self):
        m = {"weights": self.w, "cleaned": True, "imgsz": 64, "iou": 0.7, "max_det": 300, "map": {"0": "box"},
             "slice": None}
        s = self.start(models=[m, {**m, "weights": str(self.ds / "hooked.pt")}])
        (msg,) = self.job(s)
        self.assertEqual(msg["type"], "failed")
        self.assertIsNone(self.lines(s))

    def test_unreadable_image_is_a_line_not_a_failure(self):
        bad = self.tmp / "not.png"
        bad.write_bytes(b"not an image")
        s = self.start(images=[str(bad), self.paths()[0]])
        r = self.job(s)[-1]["result"]
        self.assertEqual((r["done"], r["errors"]), (2, 1))
        self.assertEqual(self.lines(s)[0], {"id": 0, "error": "unreadable"})

    def test_bad_start(self):
        m = {"weights": self.w, "imgsz": 64, "iou": 0.7, "max_det": 300, "map": {"0": "box"}, "slice": None}
        s = self.start()
        open(s["out"], "w").close()
        cases = {"out must be a new file": s,
                 "models[0].map": self.start(models=[{**m, "map": {}}]),
                 "models[0].imgsz": self.start(models=[{**m, "imgsz": 50}]),
                 "slice": self.start(models=[{**m, "slice": {**SLICE, "tile": 128}}]),
                 "fuse": self.start(fuse={"method": "nms", "iou": 0.5}),
                 "conf": self.start(conf=2)}
        for why, start in cases.items():
            with self.subTest(why):
                (msg,) = self.job(start)
                self.assertEqual(msg["code"], "bad_start")
                self.assertIn(why, msg["message"])


if __name__ == "__main__":
    unittest.main()
