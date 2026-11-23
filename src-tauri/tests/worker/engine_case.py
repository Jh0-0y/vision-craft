"""Shared by test_val, test_predict, test_inspect: a tiny generated dataset and model, and two
ways to run a job in a fresh engine interpreter (never Ultralytics in the test process, so the
user's Ultralytics settings file is not touched):
- `job()`: the real worker (`main.py`) as the app starts it, messages back.
- `call()`: one job module's `run` with the allowlists registered and `stop` already set or not,
  for stop paths a pipe race would make flaky.
"""

import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
WORKER = HERE.parents[1] / "resources" / "worker"
CAP = 805_306_368

try:
    import importlib.util

    ENGINE = all(importlib.util.find_spec(m) for m in ("torch", "ultralytics"))
except ImportError:
    ENGINE = False

SETTINGS = {
    "settings_version": "0.0.8", "sync": False, "api_key": "", "openai_api_key": "",
    **{k: False for k in ("clearml", "comet", "dvc", "mlflow", "raytune", "tensorboard", "wandb")},
    "vscode_msg": False, "openvino_msg": False,
}

MAKE = r"""
import sys, numpy as np, cv2, torch
from pathlib import Path
from ultralytics.nn.tasks import DetectionModel
root = Path(sys.argv[1])
rng = np.random.default_rng(0)
(root / "images/val").mkdir(parents=True); (root / "labels/val").mkdir(parents=True)
for i in range(6):
    img = rng.integers(0, 60, (64, 64, 3), dtype=np.uint8); x, y = rng.integers(4, 40, 2)
    img[y:y + 20, x:x + 20] = 255
    cv2.imwrite(str(root / f"images/val/{i}.png"), img)
    # the whole image too: an untrained model's top boxes are near it, so the scores are not all 0
    (root / f"labels/val/{i}.txt").write_text(f"0 {(x + 10) / 64} {(y + 10) / 64} 0.3125 0.3125\n0 0.5 0.5 1 1\n")
img = rng.integers(0, 255, (150, 200, 3), dtype=np.uint8)
cv2.imwrite(str(root / "wide.png"), img)
for name, names in (("data.yaml", "  0: box"), ("data2.yaml", "  0: box\n  1: dot"), ("renamed.yaml", "  0: square")):
    (root / name).write_text(f"path: {root}\ntrain: images/val\nval: images/val\nnames:\n{names}\n")
torch.manual_seed(0)
m = DetectionModel("yolo26n.yaml", nc=1, verbose=False)  # built from the bundled yaml, nothing downloaded
m.names = {0: "box"}
ck = {"model": m, "ema": None, "epoch": -1, "optimizer": None, "train_args": {"imgsz": 64},
      "date": None, "version": "8.4.215"}
torch.save(ck, root / "w.pt")
m.model[0].register_forward_hook(torch.nn.SiLU())  # a listed class as a hook: only stage 6 stops it
torch.save(ck, root / "hooked.pt")
"""

CALL = r"""
import importlib, json, sys, threading
sys.path.insert(0, sys.argv[1])
import torch
from safeload.check import ENGINE_RESOURCES
from safeload.reduce import read_allowlist
names = read_allowlist(ENGINE_RESOURCES / "allowlist-load.txt", ENGINE_RESOURCES / "allowlist-load-extra.txt")
torch.serialization.add_safe_globals(
    [getattr(importlib.import_module(n.rpartition(".")[0]), n.rpartition(".")[2]) for n in sorted(names)])
from job import JobFailed
start, stopped = json.loads(sys.argv[2]), sys.argv[3] == "1"
stop = threading.Event()
if stopped:
    stop.set()
msgs = []
try:
    r = {"type": "done", "result": importlib.import_module(sys.argv[4]).run(start, msgs.append, stop)}
except JobFailed as e:
    r = {"type": "failed", "code": e.code, **e.fields}
print(json.dumps({"progress": msgs, **r}))
"""


@unittest.skipUnless(ENGINE, "needs the engine's Python")
class EngineCase(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = Path(tempfile.mkdtemp())
        cfg = cls.tmp / "cfg" / "Ultralytics"
        cfg.mkdir(parents=True)
        s = {**SETTINGS, **{k: str(cls.tmp / k) for k in ("datasets_dir", "weights_dir", "runs_dir")}}
        (cfg / "settings.json").write_text(json.dumps(s))
        cls.env = {"YOLO_CONFIG_DIR": str(cls.tmp / "cfg"), "YOLO_OFFLINE": "true", "YOLO_AUTOINSTALL": "false",
                   "ULTRALYTICS_SAFE_LOAD": "1", "TORCH_FORCE_WEIGHTS_ONLY_LOAD": "1",
                   "OPENCV_IO_MAX_IMAGE_PIXELS": "89478485",  # what the app sets (domain/job/mod.rs)
                   "MPLCONFIGDIR": str(cls.tmp / "mpl"), "HOME": os.environ.get("HOME", ""), "TMPDIR": str(cls.tmp)}
        cls.ds = cls.tmp / "ds"
        cls.py(MAKE, str(cls.ds))
        cls.w = str(cls.ds / "w.pt")

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.tmp)

    @classmethod
    def py(cls, code: str, *args: str, env=None) -> str:
        out = subprocess.run([sys.executable, "-I", "-B", "-c", code, *args], env={**cls.env, **(env or {})},
                             capture_output=True, text=True)
        if out.returncode:
            raise AssertionError(out.stderr[-3000:])
        return out.stdout

    def job(self, start: dict, env=None) -> list[dict]:
        """The real worker; messages after hello."""
        with subprocess.Popen([sys.executable, "-I", "-B", str(WORKER / "main.py")], env={**self.env, **(env or {})},
                              text=True, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                              stderr=subprocess.DEVNULL) as p:
            msgs = [json.loads(p.stdout.readline())]
            p.stdin.write(json.dumps({"type": "start", "job": "j", "seq": 0, "max_bytes": CAP, **start}) + "\n")
            p.stdin.flush()
            for line in p.stdout:
                msgs.append(json.loads(line))
                if msgs[-1]["type"] in ("done", "failed"):
                    break
            p.stdin.close()
            p.wait(timeout=60)
        return msgs[1:]

    def call(self, module: str, start: dict, stopped=False) -> dict:
        """{progress: [...], type: done|failed, result | code + fields} from module.run in a fresh interpreter."""
        out = self.py(CALL, str(WORKER), json.dumps({"max_bytes": CAP, **start}), "1" if stopped else "0", module)
        return json.loads(out.splitlines()[-1])
