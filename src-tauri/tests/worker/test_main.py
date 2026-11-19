"""Worker skeleton (`resources/worker/main.py`): start checks, kind dispatch, emit, stop.
Runs a copy of the worker with the fake job modules in `fake_jobs/` beside it, in a fresh
interpreter. Needs torch and ultralytics (the engine's Python); skipped otherwise.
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
RESOURCES = HERE.parents[1] / "resources"

try:
    import torch  # noqa: F401
    import ultralytics  # noqa: F401
except ImportError:
    torch = None

SETTINGS = {
    "settings_version": "0.0.8", "sync": False, "api_key": "", "openai_api_key": "",
    **{k: False for k in ("clearml", "comet", "dvc", "mlflow", "raytune", "tensorboard", "wandb")},
    "vscode_msg": False, "openvino_msg": False,
}


@unittest.skipIf(torch is None, "needs the engine's Python")
class Skeleton(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        worker = self.tmp / "worker"
        shutil.copytree(RESOURCES / "worker", worker, ignore=shutil.ignore_patterns("train.py", "tile.py"))
        for f in (HERE / "fake_jobs").glob("*.py"):
            shutil.copy(f, worker / f.name)
        shutil.copytree(RESOURCES / "engine", self.tmp / "engine")
        cfg = self.tmp / "cfg" / "Ultralytics"
        cfg.mkdir(parents=True)
        s = {**SETTINGS, **{k: str(self.tmp / k) for k in ("datasets_dir", "weights_dir", "runs_dir")}}
        (cfg / "settings.json").write_text(json.dumps(s))
        self.env = {"YOLO_CONFIG_DIR": str(self.tmp / "cfg"), "YOLO_OFFLINE": "true",
                    "HOME": os.environ.get("HOME", ""), "TMPDIR": str(self.tmp)}

    def tearDown(self):
        shutil.rmtree(self.tmp)

    def run_job(self, start: dict, stop_after_progress: bool = False) -> list[dict]:
        with subprocess.Popen(
            [sys.executable, "-I", "-B", str(self.tmp / "worker" / "main.py")], env=self.env,
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True,
        ) as p:
            msgs = [json.loads(p.stdout.readline())]
            self.assertEqual(msgs[0]["type"], "hello")
            p.stdin.write(json.dumps({"type": "start", "job": "j", "seq": 0, **start}) + "\n")
            p.stdin.flush()
            for line in p.stdout:
                msgs.append(json.loads(line))
                if stop_after_progress and msgs[-1]["type"] == "progress":
                    p.stdin.write('{"type":"stop","job":"j","seq":1}\n')
                    p.stdin.flush()
                    stop_after_progress = False
            p.wait(timeout=30)
            return msgs[1:]

    def test_missing_or_bad_size_cap_is_bad_start(self):
        for start in ({"kind": "hello"}, {"kind": "hello", "max_bytes": 0},
                      {"kind": "hello", "max_bytes": "805306368"}, {"kind": "hello", "max_bytes": True}):
            (m,) = self.run_job(start)
            self.assertEqual((m["type"], m["code"]), ("failed", "bad_start"), start)

    def test_train_reports_progress_then_done(self):
        msgs = self.run_job({"kind": "train", "max_bytes": 805306368})
        self.assertEqual([m["type"] for m in msgs], ["progress"] * 3 + ["done"])
        self.assertEqual(msgs[0]["batch_secs"], 0.05)
        self.assertEqual(msgs[0]["job"], "j")
        self.assertEqual(msgs[-1]["result"]["stopped"], False)
        self.assertEqual([m["seq"] for m in msgs], [1, 2, 3, 4])

    def test_stop_reaches_the_job(self):
        msgs = self.run_job({"kind": "train", "max_bytes": 805306368, "batches": 50, "sleep": 0.2},
                            stop_after_progress=True)
        self.assertEqual(msgs[-1]["type"], "done")
        self.assertTrue(msgs[-1]["result"]["stopped"])
        self.assertLess(len(msgs), 10)

    def test_job_failed_carries_code_and_fields(self):
        (m,) = self.run_job({"kind": "train", "max_bytes": 805306368, "fail": True})
        self.assertEqual((m["type"], m["code"], m["stage"], m["names"]), ("failed", "checkpoint_rejected", 4, ["x.y"]))

    def test_tile_and_unknown_kind(self):
        self.assertEqual(self.run_job({"kind": "tile", "max_bytes": 1})[-1]["result"], {"written": 1})
        (m,) = self.run_job({"kind": "export", "max_bytes": 1})
        self.assertEqual(m["code"], "unsupported_kind")


if __name__ == "__main__":
    unittest.main()
