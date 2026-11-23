"""Model import check (`kind: inspect-model`) and the shared opener (`safeload/opener.py`).
Run from src-tauri: python -I -B -m unittest discover -s tests/worker -t tests/worker
Unit parts need torch only; the rest needs the engine's Python. Shared large samples run only
when VC_BAD_PT_DIR points at docs/heygent/shared/p3-bad-pt-samples.
"""

import hashlib
import os
import shutil
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[1] / "resources" / "worker"))

from engine_case import EngineCase  # noqa: E402
from job import JobFailed  # noqa: E402

try:
    import torch
except ImportError:
    torch = None

SAMPLES = {  # (stage, reason) through the whole opener, as test_safeload's full order
    "empty.pt": (1, "corrupt"), "image_renamed.pt": (1, "corrupt"), "evil_plain.pt": (4, "unsafe"),
    "poc/reduce_conv2d.pt": (4, "unsafe"), "poc/reduce_conv2d_big.pt": (4, "unsafe"),
    "poc/reduce_detmodel.pt": (4, "unsafe"), "poc/reduce_torch_default.pt": (4, "unsafe"),
}
SHARED = {**SAMPLES, "truncated.pt": (1, "corrupt"), "evil_in_ckpt.pt": (4, "unsafe"),
          "state_dict_only.pt": (5, "no_model"), "poc/reduce_hidden_in_ckpt.pt": (4, "unsafe")}


class DetectionModel:  # detect_info looks at the class name only
    def __init__(self, names, task=None, args=None):
        self.names, self.task = names, task
        if args is not None:
            self.args = args


class SegmentationModel(DetectionModel):
    pass


@unittest.skipUnless(torch, "torch not installed")
class DetectInfo(unittest.TestCase):
    def info(self, model=None, **ck):
        from safeload.opener import detect_info

        return detect_info({"model": model or DetectionModel(["a", "b"]), **ck})

    def fails(self, **kw):
        with self.assertRaises(JobFailed) as c:
            self.info(**kw)
        e = c.exception
        return (e.code, e.fields.get("stage"), e.fields.get("reason"), e.fields.get("names"), e.fields.get("task"))

    def test_good(self):
        self.assertEqual(self.info(train_args={"imgsz": 640}, version="8.4.215"),
                         {"task": "detect", "names": ["a", "b"], "imgsz": 640, "ultralytics_version": "8.4.215"})
        r = self.info(DetectionModel({1: "b", 0: "a"}, task="detect", args={"imgsz": [320, 100]}))
        self.assertEqual((r["names"], r["imgsz"], r["ultralytics_version"]), (["a", "b"], 320, None))
        self.assertEqual(self.info(train_args={"imgsz": 650})["imgsz"], 672)  # up to a multiple of 32
        self.assertEqual(self.info()["imgsz"], 640)
        self.assertEqual(self.info(ema=DetectionModel(["e"]))["names"], ["e"])  # ema first, like Ultralytics
        self.assertEqual(len(self.info(version="v" * 500)["ultralytics_version"]), 200)

    def test_not_detect(self):
        self.assertEqual(self.fails(model=SegmentationModel(["a"])), ("wrong_task", None, None, None, "detect"))
        self.assertEqual(self.fails(model=DetectionModel(["a"], task="pose"))[::4], ("wrong_task", "pose"))

    def test_bad_names_and_imgsz(self):
        bad = ("checkpoint_rejected", 5, "corrupt", ["names"], None)
        for names in ({0: "a", 2: "b"}, {}, ["x"] * 1001, ["a", 1], ["a" * 201], None, "ab", {"0": "a"}):
            self.assertEqual(self.fails(model=DetectionModel(names)), bad, names)
        self.assertEqual(self.info(model=DetectionModel(["a" * 200] * 1000))["names"][0], "a" * 200)
        for imgsz in (-32, 9000, "640", 64.0):
            self.assertEqual(self.fails(train_args={"imgsz": imgsz})[3], ["imgsz"], imgsz)


def sha(p: Path) -> str:
    return hashlib.sha256(p.read_bytes()).hexdigest()


class Inspect(EngineCase):
    def inspect_copy(self, src: Path) -> dict:
        """Run the real worker on a copy alone in its folder; the folder and bytes must not change."""
        with tempfile.TemporaryDirectory(dir=self.tmp) as d:
            p = Path(d, "m.pt")
            shutil.copyfile(src, p)
            before = sha(p)
            msgs = self.job({"kind": "inspect-model", "weights": str(p)})
            self.assertEqual(os.listdir(d), ["m.pt"], src)
            self.assertEqual(sha(p), before, src)
        return msgs

    def test_passes_with_names_and_imgsz(self):
        (m,) = self.inspect_copy(Path(self.w))
        self.assertEqual(m["type"], "done", m)
        r = m["result"]
        self.assertEqual({k: r[k] for k in ("task", "names", "imgsz", "ultralytics_version")},
                         {"task": "detect", "names": ["box"], "imgsz": 64, "ultralytics_version": "8.4.215"})
        self.assertEqual(set(r["timing"]), {"load_secs"})

    def test_bad_samples_rejected_and_left_alone(self):
        root = os.environ.get("VC_BAD_PT_DIR")
        cases = {Path(root, k): v for k, v in SHARED.items()} if root else {HERE / "samples" / k: v for k, v in SAMPLES.items()}
        cases[self.ds / "hooked.pt"] = (6, "unsafe")
        for path, want in cases.items():
            (m,) = self.inspect_copy(path)
            self.assertEqual((m["type"], m["code"], m["stage"], m["reason"]),
                             ("failed", "checkpoint_rejected", *want), path)
            self.assertIsInstance(m["names"], list)

    def test_segmentation_model_is_not_opened(self):
        p = self.tmp / "seg.pt"
        self.py("import sys, torch\nfrom ultralytics.nn.tasks import SegmentationModel\n"
                "torch.save({'model': SegmentationModel('yolo26n-seg.yaml', nc=1, verbose=False), 'train_args': {}}, sys.argv[1])",
                str(p))
        (m,) = self.inspect_copy(p)
        self.assertEqual((m["code"], m["stage"], m["reason"]), ("checkpoint_rejected", 3, "unsupported_kind"))

    def test_missing_weights_is_bad_start(self):
        (m,) = self.job({"kind": "inspect-model"})
        self.assertEqual((m["code"], m["message"]), ("bad_start", "weights"))


if __name__ == "__main__":
    unittest.main()
