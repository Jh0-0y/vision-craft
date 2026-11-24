"""Training job (`resources/worker/train.py`) and checkpoint cleaning (`safeload/finish.py`).
Run from src-tauri: python -I -B -m unittest discover -s tests/worker -t tests/worker
Unit parts need torch; the end-to-end parts run the real worker in a fresh interpreter on a
tiny generated dataset (CPU, 64 px) and need ultralytics too. Ultralytics is never imported
in this process, so the user's Ultralytics settings file is not touched.
"""

import json
import os
import shutil
import subprocess
import sys
import tempfile
import threading
import unittest
from pathlib import Path
from unittest import mock

HERE = Path(__file__).resolve().parent
WORKER = HERE.parents[1] / "resources" / "worker"
sys.path.insert(0, str(WORKER))

from job import JobFailed  # noqa: E402

try:
    import torch
except ImportError:
    torch = None
try:
    import importlib.util

    has_ultralytics = importlib.util.find_spec("ultralytics") is not None
except ImportError:
    has_ultralytics = False

CAP = 805_306_368
SETTINGS = {
    "settings_version": "0.0.8", "sync": False, "api_key": "", "openai_api_key": "",
    **{k: False for k in ("clearml", "comet", "dvc", "mlflow", "raytune", "tensorboard", "wandb")},
    "vscode_msg": False, "openvino_msg": False,
}
DESKTOP_RESULT = {"epochs_done", "stopped_at_epoch", "last", "best", "args_yaml", "stopped", "cleaned", "final", "files",
                  "results_csv"}
PROGRESS_KEYS = {"type", "stage", "epoch", "epochs", "batch", "batches", "batch_secs"}
EPOCH_END_KEYS = {"type", "epoch_end", "checkpoint", "metrics", "lr", "per_class"}


@unittest.skipUnless(torch, "torch not installed")
class Unit(unittest.TestCase):
    def setUp(self):
        import train

        self.train = train

    def test_advanced_checks(self):
        ok = {"patience": 0, "workers": 16, "optimizer": "MuSGD", "lr0": 1, "lrf": 0, "cos_lr": True,
              "close_mosaic": 5, "fliplr": 0.5, "flipud": 1.0, "degrees": 180, "scale": 0.5, "mosaic": 0, "mixup": 1}
        self.assertEqual(len(ok), 13)
        self.assertEqual(self.train.advanced_problems(ok, 5), [])
        bad = {"fliplr": 1.5, "optimizer": "Foo", "momentum": 0.9, "lr0": 0, "workers": 17, "patience": -1,
               "cos_lr": 1, "close_mosaic": 6, "degrees": 181, "mosaic": True}
        self.assertEqual(sorted(self.train.advanced_problems(bad, 5)), sorted(f"advanced.{k}" for k in bad))
        self.assertEqual(self.train.advanced_problems([], 5), ["advanced"])
        for start in ({"advanced": {"fliplr": 1.5}},
                      {"resume": True, "data": "d", "project": "p", "name": "n", "weights": "w", "device": "cpu",
                       "advanced": {"patience": 5}}):
            with self.subTest(start), self.assertRaises(JobFailed) as c:
                self.train.run({"kind": "train", "max_bytes": CAP, "data": "d", "project": "p", "name": "n",
                                "weights": "w", "epochs": 5, "imgsz": 64, "batch": 2, "seed": 0, "device": "cpu",
                                **start}, lambda m: None, threading.Event())
            self.assertEqual(c.exception.code, "bad_start")

    def test_resume_problems(self):
        ok = {"version": "8.4.215", "epoch": 1, "optimizer": {}, "train_args": {"epochs": 5}}
        rp = lambda **kw: self.train.resume_problem({**ok, **kw}, "8.4.215")  # noqa: E731
        self.assertIsNone(rp())
        self.assertEqual(rp(version="8.4.200"), "version_mismatch")
        self.assertEqual(rp(epoch=-1), "not_resumable")
        self.assertEqual(rp(optimizer=None), "not_resumable")
        self.assertEqual(rp(epoch=4), "finished")
        self.assertEqual(rp(train_args={"epochs": 5, "project": "/Users/x/runs"}), "path_args")
        self.assertEqual(rp(train_args={"epochs": 5, "pretrained": "/Users/x/a.pt"}), "path_args")
        # what the app overrides anyway may still be set
        self.assertIsNone(rp(train_args={"epochs": 5, "data": "/Users/x/d.yaml", "save_dir": "/x"}))

    def test_failure_codes(self):
        import cv2

        code = lambda e: (f := self.train.failure(e)) and f.code  # noqa: E731
        self.assertEqual(code(RuntimeError("MPS backend out of memory (MPS allocated: 1 GB)")), "out_of_memory")
        if hasattr(torch, "OutOfMemoryError"):
            self.assertEqual(code(torch.OutOfMemoryError("CUDA")), "out_of_memory")
        self.assertEqual(code(cv2.error("image too large")), "data_error")
        self.assertEqual(code(FileNotFoundError("Dataset 'x.yaml' images not found")), "data_error")
        self.assertIsNone(code(ValueError("something else")))  # -> internal from main.py

    def test_bad_start(self):
        with self.assertRaises(JobFailed) as c:
            self.train.run({"kind": "train", "max_bytes": CAP}, lambda m: None, threading.Event())
        self.assertEqual(c.exception.code, "bad_start")
        with self.assertRaises(JobFailed) as c:  # resume needs no epochs/imgsz/batch/seed
            self.train.run({"kind": "train", "max_bytes": CAP, "resume": True, "data": "d"},
                           lambda m: None, threading.Event())
        self.assertEqual(str(c.exception), "project, name, weights, device")

    def test_rejected_weights_never_reach_ultralytics(self):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d, "sd.pt")
            torch.save(torch.nn.Linear(2, 2).state_dict(), p)
            start = {"kind": "train", "max_bytes": CAP, "data": "d", "project": d, "name": "r",
                     "weights": str(p), "epochs": 1, "imgsz": 64, "batch": 2, "seed": 0, "device": "cpu"}
            with mock.patch.dict(sys.modules, {"ultralytics": None}):  # importing it would fail
                with self.assertRaises(JobFailed) as c:
                    self.train.run(start, lambda m: None, threading.Event())
            e = c.exception
            self.assertEqual((e.code, e.fields["stage"], e.fields["reason"]), ("checkpoint_rejected", 5, "no_model"))


class Args:
    """Stands in for Ultralytics' IterableSimpleNamespace: attributes, iterable as pairs."""

    def __init__(self, **kw):
        self.__dict__.update(kw)

    def __iter__(self):
        return iter(self.__dict__.items())


@unittest.skipUnless(torch, "torch not installed")
class Finish(unittest.TestCase):
    def test_clean_args(self):
        from safeload.finish import _clean_args

        home = str(Path.home())
        d = _clean_args({"data": f"{home}/d.yaml", "model": f"{home}/w/yolo26n.pt", "pretrained": f"{home}/a.pt",
                         "epochs": 3, "name": "run1", "imgsz": 640})
        self.assertEqual(d, {"data": None, "model": "yolo26n.pt", "pretrained": None, "epochs": 3, "name": None, "imgsz": 640})
        self.assertIs(_clean_args({"pretrained": True})["pretrained"], True)
        ns = _clean_args(Args(project=f"{home}/runs", epochs=3))
        self.assertEqual((ns.project, ns.epochs), (None, 3))

    def test_leftovers(self):
        from safeload.finish import leftovers

        home = str(Path.home())
        self.assertEqual(leftovers({"train_args": {"epochs": 3}, "git": None}), [])
        self.assertEqual(leftovers({"train_args": {"project": "x", "foo": f"{home}/y"}, "git": {"origin": "t"}}),
                         ["git", "train_args.foo", "train_args.project"])

    def test_verify_final(self):
        from safeload.finish import verify_final

        with tempfile.TemporaryDirectory() as d:
            for ck, want in (({"epoch": -1, "optimizer": None}, True), ({"epoch": 2, "optimizer": {}}, False)):
                p = Path(d, "x.pt")
                torch.save(ck, p)
                self.assertIs(verify_final(p), want)

    def test_scrub_refuses_and_leaves_the_file(self):
        from safeload.finish import scrub

        with tempfile.TemporaryDirectory() as d:
            p = Path(d, "sd.pt")
            torch.save(torch.nn.Linear(2, 2).state_dict(), p)
            before = p.read_bytes()
            self.assertEqual(scrub(p, CAP).stage, 5)
            self.assertEqual(p.read_bytes(), before)
            self.assertEqual(sorted(os.listdir(d)), ["sd.pt"])


MAKE = r"""
import sys, numpy as np, cv2, torch
from pathlib import Path
from ultralytics import YOLO
root = Path(sys.argv[1])
rng = np.random.default_rng(0)
for split, n in (("train", 8), ("val", 4)):
    (root / "images" / split).mkdir(parents=True); (root / "labels" / split).mkdir(parents=True)
    for i in range(n):
        img = rng.integers(0, 60, (64, 64, 3), dtype=np.uint8); x, y = rng.integers(8, 40, 2)
        img[y:y + 16, x:x + 16] = 255
        cv2.imwrite(str(root / "images" / split / f"{i}.png"), img)
        (root / "labels" / split / f"{i}.txt").write_text(f"0 {(x + 8) / 64} {(y + 8) / 64} 0.25 0.25\n")
(root / "data.yaml").write_text(f"path: {root}\ntrain: images/train\nval: images/val\nnames:\n  0: box\n")
m = YOLO("yolo26n.yaml")  # built from the bundled yaml, nothing downloaded
ck = {"model": m.model, "ema": None, "epoch": -1, "optimizer": None, "train_args": {}, "date": None, "version": None}
torch.save(ck, root / "w.pt")
m.model.model[0].register_forward_hook(torch.nn.SiLU())  # a listed class as a hook: only stage 6 stops it
torch.save(ck, root / "hooked.pt")
"""


SNIP = r"""
import importlib, json, sys, threading
sys.path.insert(0, {worker!r})
import torch
from safeload.check import ENGINE_RESOURCES
from safeload.reduce import read_allowlist
names = read_allowlist(ENGINE_RESOURCES / "allowlist-load.txt", ENGINE_RESOURCES / "allowlist-load-extra.txt")
torch.serialization.add_safe_globals(
    [getattr(importlib.import_module(n.rpartition(".")[0]), n.rpartition(".")[2]) for n in sorted(names)])
import ultralytics, ultralytics.nn.tasks as tasks
def opened(*a, **k):
    raise SystemExit("Ultralytics opened the file before stage 6")
ultralytics.YOLO = tasks.load_checkpoint = tasks.torch_safe_load = opened
import train
from job import JobFailed
start = dict(kind="train", max_bytes=805306368, data="d", project={tmp!r}, name="s12", weights={weights!r},
             epochs=1, imgsz=64, batch=4, seed=0, device="cpu")
stop = threading.Event()
if {resume!r}:
    start.update(resume=True, cleaned=False)
    stop.set()
try:
    print(json.dumps(train.run(start, print, stop)))
except JobFailed as e:
    print(e.code, e.fields["stage"])
"""


@unittest.skipUnless(torch and has_ultralytics, "needs the engine's Python")
class EndToEnd(unittest.TestCase):
    """The real worker, as the app starts it (TORCH_FORCE_WEIGHTS_ONLY_LOAD, lists registered)."""

    @classmethod
    def setUpClass(cls):
        cls.tmp = Path(tempfile.mkdtemp())
        cfg = cls.tmp / "cfg" / "Ultralytics"
        cfg.mkdir(parents=True)
        s = {**SETTINGS, **{k: str(cls.tmp / k) for k in ("datasets_dir", "weights_dir", "runs_dir")}}
        (cfg / "settings.json").write_text(json.dumps(s))
        cls.env = {"YOLO_CONFIG_DIR": str(cls.tmp / "cfg"), "YOLO_OFFLINE": "true", "YOLO_AUTOINSTALL": "false",
                   "ULTRALYTICS_SAFE_LOAD": "1", "TORCH_FORCE_WEIGHTS_ONLY_LOAD": "1",
                   "MPLCONFIGDIR": str(cls.tmp / "mpl"), "HOME": os.environ.get("HOME", ""), "TMPDIR": str(cls.tmp)}
        cls.ds = cls.tmp / "ds"
        subprocess.run([sys.executable, "-I", "-B", "-c", MAKE, str(cls.ds)], env=cls.env, check=True,
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.tmp)

    def job(self, name: str, stop_at=None, **start) -> list[dict]:
        start = {"kind": "train", "max_bytes": CAP, "data": str(self.ds / "data.yaml"), "project": str(self.tmp / "runs"),
                 "name": name, "device": "cpu", "cleaned": True, "resume": False, **start}
        with subprocess.Popen([sys.executable, "-I", "-B", str(WORKER / "main.py")], env=self.env, text=True,
                              stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL) as p:
            msgs = [json.loads(p.stdout.readline())]
            p.stdin.write(json.dumps({"type": "start", "job": "j", "seq": 0, **start}) + "\n")
            p.stdin.flush()
            for line in p.stdout:
                msgs.append(json.loads(line))
                if stop_at and stop_at(msgs[-1]):
                    p.stdin.write('{"type":"stop","job":"j","seq":1}\n')
                    p.stdin.flush()
                    stop_at = None
                if msgs[-1]["type"] in ("done", "failed"):
                    break
            p.stdin.close()
            p.wait(timeout=60)
        return msgs[1:]

    def new(self, name, epochs, **kw):
        return self.job(name, weights=str(self.ds / "w.pt"), epochs=epochs, imgsz=64, batch=4, seed=0, **kw)

    def test_messages_stop_and_resume(self):
        msgs = self.new("a", 2)
        done = msgs[-1]
        self.assertEqual(done["type"], "done", done)
        self.assertEqual(set(done["result"]), DESKTOP_RESULT)
        self.assertEqual((done["result"]["epochs_done"], done["result"]["stopped"], done["result"]["cleaned"]), (2, False, True))
        batches = [m for m in msgs if "batch" in m]
        ends = [m for m in msgs if "epoch_end" in m]
        self.assertEqual({k for m in batches for k in m} - {"job", "seq"}, PROGRESS_KEYS)
        self.assertEqual({m["stage"] for m in batches}, {"train", "val"})
        self.assertEqual([m["epoch_end"] for m in ends], [1, 2])  # final_eval's extra call is not an epoch
        self.assertEqual({k for m in ends for k in m} - {"job", "seq"}, EPOCH_END_KEYS)
        self.assertLessEqual(set(ends[0]["metrics"]), {"box_loss", "cls_loss", "dfl_loss", "l1_loss",
                                                       "precision", "recall", "mAP50", "mAP50-95"})
        self.assertIn("mAP50-95", ends[0]["metrics"])
        self.assertFalse((self.tmp / "runs/a/weights/checkpoint.pt").exists())  # PM: removed after a full run

        msgs = self.new("b", 3, stop_at=lambda m: m.get("epoch") == 2 and m.get("batch") == 1)
        r = msgs[-1]["result"]
        self.assertEqual((r["stopped"], r["stopped_at_epoch"], r["epochs_done"], r["cleaned"]), (True, 2, 1, True))
        keep = self.tmp / "runs/b/weights/checkpoint.pt"
        self.assertTrue(keep.exists())
        from safeload.check import check_checkpoint

        for f in (keep, self.tmp / "runs/b/weights/last.pt"):  # what a stop leaves passes stages 0-5
            self.assertIsNone(check_checkpoint(f, max_bytes=CAP), f.name)

        # stop before the first epoch: no epoch to name, epochs from the checkpoint, Ultralytics never runs
        shutil.copytree(self.tmp / "runs/b", self.tmp / "runs/s12")
        code = SNIP.format(worker=str(WORKER), weights=str(self.tmp / "runs/s12/weights/checkpoint.pt"),
                           tmp=str(self.tmp / "runs"), resume=True)
        out = subprocess.run([sys.executable, "-I", "-B", "-c", code], env=self.env, capture_output=True, text=True)
        r = json.loads(out.stdout.splitlines()[-1]) if out.stdout else out.stderr[-2000:]
        self.assertEqual((r["stopped"], r["stopped_at_epoch"], r["epochs_done"], r["cleaned"]), (True, None, 1, True))

        msgs = self.job("b", resume=True, weights=str(keep))
        self.assertEqual([m["epoch_end"] for m in msgs if "epoch_end" in m], [2, 3])
        self.assertEqual(msgs[-1]["result"]["epochs_done"], 3)

        (m,) = self.job("e", resume=True, weights=str(self.tmp / "runs/a/weights/last.pt"))
        self.assertEqual((m["code"], m["reason"]), ("cannot_resume", "not_resumable"))

    def test_advanced_and_result_values(self):
        adv = {"patience": 5, "optimizer": "SGD", "lr0": 0.02, "lrf": 0.1, "cos_lr": True, "close_mosaic": 0,
               "fliplr": 0.0, "mosaic": 0.0, "workers": 0}
        msgs = self.new("adv", 2, advanced=adv)
        r = msgs[-1]["result"]
        self.assertEqual(msgs[-1]["type"], "done", msgs[-1])
        args = dict(line.split(": ", 1) for line in Path(r["args_yaml"]).read_text().splitlines() if ": " in line)
        self.assertEqual({k: args[k] for k in adv}, {k: str(v).lower() if type(v) is bool else str(v) for k, v in adv.items()})
        ends = [m for m in msgs if "epoch_end" in m]
        self.assertEqual([m["epoch_end"] for m in ends], [1, 2])
        self.assertEqual(sorted(ends[0]["lr"]), ["pg0", "pg1", "pg2"])  # SGD: three param groups
        for m in ends:
            (pc,) = m["per_class"]  # one class, present in val
            self.assertEqual((pc["cls"], pc["name"], pc["instances"]), (0, "box", 4))
            self.assertEqual(set(pc), {"cls", "name", "p", "r", "ap50", "ap", "instances"})
        f = r["final"]  # best.pt's validation, not an epoch
        self.assertEqual(set(f), {"metrics", "per_class"})
        self.assertIn("mAP50-95", f["metrics"])
        self.assertEqual(f["per_class"][0]["cls"], 0)
        run = self.tmp / "runs/adv"
        self.assertEqual(r["files"], sorted(p.name for p in run.iterdir() if p.suffix in (".png", ".jpg")))
        for name in ("results.png", "confusion_matrix.png", "BoxPR_curve.png", "labels.jpg"):
            self.assertIn(name, r["files"])
        self.assertEqual(r["results_csv"], str(run / "results.csv"))
        header = (run / "results.csv").read_text().splitlines()[0]
        self.assertIn("lr/pg2", header)

    def test_hooked_weights_stop_at_stage_6(self):
        (m,) = self.job("h", weights=str(self.ds / "hooked.pt"), epochs=1, imgsz=64, batch=4, seed=0)
        self.assertEqual((m["code"], m["stage"], m["reason"]), ("checkpoint_rejected", 6, "unsafe"))
        self.assertIn("_forward_hooks:model.0", m["names"])

    def test_stage_6_runs_before_ultralytics_opens_the_file(self):
        """S12 (security recheck): any Ultralytics loader called first would fail this."""
        code = SNIP.format(worker=str(WORKER), weights=str(self.ds / "hooked.pt"), tmp=str(self.tmp), resume=False)
        out = subprocess.run([sys.executable, "-I", "-B", "-c", code], env=self.env, capture_output=True, text=True)
        self.assertEqual(out.stdout.split(), ["checkpoint_rejected", "6"], out.stderr[-2000:])

    def test_stop_during_the_final_val_is_a_finished_run(self):
        msgs = self.new("f", 1, stop_at=lambda m: m.get("epoch_end") == 1)
        r = msgs[-1]["result"]
        self.assertEqual((r["stopped"], r["stopped_at_epoch"], r["epochs_done"]), (False, None, 1))
        self.assertIsNone(r["final"])  # the final validation did not finish
        self.assertFalse((self.tmp / "runs/f/weights/checkpoint.pt").exists())

    def test_unexpected_error_becomes_internal_from_main(self):
        """train.py lets unknown errors through; main.py turns them into `internal`."""
        msgs = self.new("i", 1, device="cuda:7")  # no such device on this machine
        self.assertEqual((msgs[-1]["type"], msgs[-1]["code"]), ("failed", "internal"), msgs[-1])
        self.assertIn("cuda", msgs[-1]["message"].lower())

    def test_missing_dataset_is_data_error(self):
        (m,) = [x for x in self.job("d", weights=str(self.ds / "w.pt"), epochs=1, imgsz=64, batch=4, seed=0,
                                    data=str(self.tmp / "nope.yaml")) if x["type"] == "failed"]
        self.assertEqual(m["code"], "data_error")


if __name__ == "__main__":
    unittest.main()
