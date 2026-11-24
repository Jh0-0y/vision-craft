"""yolo11 and yolo12 weights through the whole opening order (stages 0-6, `YOLO()`, a forward),
and the yolo12 checks from security review V7: W1/W3 (`AAttn.__setstate__` ints, checked inside
the load) and W2 (classes inside containers, stage 6).
VC_GOOD_PT_DIR: normal .pt files (official yolo26/yolo11/yolo12 n-x, yolov8n; another task's
model such as -seg/-pose must be refused as unsupported_kind).
VC_BAD_PT_DIR/v7: the security samples m1-m7 (vc-security 2026-11-24-v2-download-weights-review.md).
"""

import json
import os
import unittest
from pathlib import Path

from engine_case import CAP, WORKER, EngineCase

SETUP = r"""
import importlib, json, sys
sys.path.insert(0, sys.argv[1])
import torch
from safeload.check import ENGINE_RESOURCES
from safeload.reduce import read_allowlist
names = read_allowlist(ENGINE_RESOURCES / "allowlist-load.txt", ENGINE_RESOURCES / "allowlist-load-extra.txt")
torch.serialization.add_safe_globals(
    [getattr(importlib.import_module(n.rpartition(".")[0]), n.rpartition(".")[2]) for n in sorted(names)])
"""

# Each case: AAttn attributes to set on a fresh AAttn(64, 2, 4) saved without all_head_dim
# (as the official yolo12 files are), then a weights_only load.
AATTN = SETUP + r"""
from safeload.setstate import BadState, guard
from ultralytics.nn.modules.block import AAttn
guard()
out = {}
for name, state in json.loads(sys.argv[3]).items():
    a = AAttn(64, 2, 4)
    del a.__dict__["all_head_dim"]
    a.__dict__.update(state)
    p = sys.argv[2] + "/a.pt"
    torch.save({"m": a}, p)
    try:
        b = torch.load(p, map_location="cpu", weights_only=True)["m"]
        out[name] = ["ok", b.all_head_dim]
    except BadState as e:
        out[name] = ["refused", str(e)]
print(json.dumps(out))
"""

OPEN = SETUP + r"""
import resource
import numpy as np
from job import JobFailed
from safeload.opener import detect_info, load_yolo, open_checked
p = sys.argv[2]
try:
    detect_info(open_checked(p, int(sys.argv[3]), True))
    y = load_yolo(p)
    y.predict(np.zeros((64, 64, 3), np.uint8), imgsz=64, device="cpu", verbose=False, save=False)
    r = {"ok": True}
except JobFailed as e:
    r = {"ok": False, "stage": e.fields.get("stage"), "reason": e.fields.get("reason"), "names": e.fields.get("names")}
r["rss_mb"] = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss // (1 if sys.platform != "darwin" else 1024) // 1024
print(json.dumps(r))
"""


class Weights(EngineCase):
    def open(self, path: Path) -> dict:
        return json.loads(self.py(OPEN, str(WORKER), str(path), str(CAP)).splitlines()[-1])

    def test_aattn_state_is_checked_inside_the_load(self):
        cases = {
            "official": {},
            "with_all_head_dim": {"all_head_dim": 64},
            "list_times_big": {"head_dim": [0], "num_heads": 50_000_000},  # W1 m1
            "huge_int": {"num_heads": 10**15},
            "negative_area": {"area": -1},
            "float": {"head_dim": 32.0},
            "bool": {"num_heads": True},
            "all_head_dim_big": {"all_head_dim": 10**9},
        }
        out = json.loads(self.py(AATTN, str(WORKER), str(self.tmp), json.dumps(cases)).splitlines()[-1])
        self.assertEqual(out["official"], ["ok", 64])
        self.assertEqual(out["with_all_head_dim"], ["ok", 64])
        for name in list(cases)[2:]:
            with self.subTest(name):
                self.assertEqual(out[name][0], "refused")

    @unittest.skipUnless(os.environ.get("VC_BAD_PT_DIR"), "VC_BAD_PT_DIR not set")
    def test_security_v7_samples_are_refused(self):
        root = Path(os.environ["VC_BAD_PT_DIR"]) / "v7"
        expected = {  # (stage, reason, first name)
            "m1_listrep_5e7.pt": (6, "unsafe", "AAttn.head_dim"),
            "m2_listrep_1e15.pt": (6, "unsafe", "AAttn.head_dim"),
            "m3_bigint_attrs.pt": (6, "unsafe", "AAttn.num_heads"),
            "m4_forward_cls.pt": (6, "unsafe", "forward:model.6.m.0.0.attn"),
            "m5_class_in_list.pt": (6, "unsafe", "callable:model.6.m.0.0.attn.helpers[0]"),
            "m6_a2c2f_m_list.pt": (6, "unsafe", "callable:model.6.m[0]"),
            "m7_headdim_tensor.pt": (6, "unsafe", "AAttn.head_dim"),
        }
        for name, (stage, reason, first) in expected.items():
            with self.subTest(name):
                r = self.open(root / name)
                self.assertEqual((r["ok"], r["stage"], r["reason"], r["names"][0]), (False, stage, reason, first))
                self.assertLess(r["rss_mb"], 1024)  # m1 took 2.66 GB before the guard

    @unittest.skipUnless(os.environ.get("VC_GOOD_PT_DIR"), "VC_GOOD_PT_DIR not set")
    def test_official_weights_open_and_run(self):
        good = sorted(Path(os.environ["VC_GOOD_PT_DIR"]).glob("*.pt"))
        names = {p.stem for p in good}
        want = {f"yolo{v}{s}" for v in ("11", "12") for s in "nsmlx"}
        self.assertLessEqual(want, names, "VC_GOOD_PT_DIR needs yolo11 and yolo12 n-x")
        for p in good:
            with self.subTest(p.name):
                r = self.open(p)
                if p.stem.endswith(("-seg", "-pose")):
                    self.assertEqual((r["ok"], r["reason"]), (False, "unsupported_kind"))
                else:
                    self.assertTrue(r["ok"], r)


if __name__ == "__main__":
    unittest.main()
