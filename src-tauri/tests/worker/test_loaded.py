"""Stage 6 (`resources/worker/safeload/loaded.py`): the model after a real weights_only load.
Run from src-tauri: python -I -B -m unittest discover -s tests/worker -t tests/worker
Needs torch (the engine's Python); skipped otherwise.
"""

import importlib
import pickle
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[1] / "resources" / "worker"))

from safeload.check import ENGINE_RESOURCES  # noqa: E402
from safeload.reduce import read_allowlist  # noqa: E402

try:
    import torch
    from torch import nn
except ImportError:
    torch = None

TORCH_ONLY = [  # the torch.nn part of the load list, so ultralytics isn't needed here
    n
    for n in read_allowlist(ENGINE_RESOURCES / "allowlist-load.txt")
    if n.startswith("torch.")
]


def load_like_worker(path: Path):
    """weights_only with the load list registered, as main.py does."""
    objs = [getattr(importlib.import_module(n.rpartition(".")[0]), n.rpartition(".")[2]) for n in TORCH_ONLY]
    with torch.serialization.safe_globals(objs):
        return torch.load(path, map_location="cpu", weights_only=True)


@unittest.skipUnless(torch, "torch not installed")
class CheckLoaded(unittest.TestCase):
    def setUp(self):
        from safeload.loaded import check_loaded

        self.check = check_loaded
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dir = Path(tmp.name)

    def saved(self, model) -> Path:
        p = self.dir / f"m{len(list(self.dir.iterdir()))}.pt"
        torch.save({"model": model}, p)
        return p

    def tiny(self):
        return nn.Sequential(nn.Conv2d(3, 4, 3), nn.SiLU(), nn.Conv2d(4, 4, 1))

    def test_plain_model_passes(self):
        m = load_like_worker(self.saved(self.tiny()))["model"]
        self.assertIsNone(self.check(m))

    def test_listed_object_as_hook(self):
        """A hook made of a listed class gets through the load; only stage 6 stops it."""
        m = self.tiny()
        m[1].register_forward_hook(nn.SiLU())
        m[2].register_forward_pre_hook(nn.Identity())
        loaded = load_like_worker(self.saved(m))["model"]
        self.assertTrue(loaded[1]._forward_hooks)  # the load kept it
        r = self.check(loaded)
        self.assertEqual((r.stage, r.reason), (6, "unsafe"))
        self.assertIn("_forward_hooks:1", r.names)
        self.assertIn("_forward_pre_hooks:2", r.names)

    def test_listed_object_as_forward(self):
        m = self.tiny()
        m[0].__dict__["forward"] = nn.Identity()  # what a crafted pickle's BUILD would set
        loaded = load_like_worker(self.saved(m))["model"]
        self.assertIn("forward", vars(loaded[0]))
        r = self.check(loaded)
        self.assertEqual((r.stage, r.reason, r.names), (6, "unsafe", ("forward:0",)))

    def test_function_hook_stops_at_the_load(self):
        """A plain function never reaches stage 6: weights_only refuses its global first."""
        m = self.tiny()
        m[0].register_forward_hook(print)
        with self.assertRaises(pickle.UnpicklingError):
            load_like_worker(self.saved(m))

    def test_hook_added_after_load(self):
        loaded = load_like_worker(self.saved(self.tiny()))["model"]
        loaded.register_forward_hook(lambda *a: None)
        r = self.check(loaded)
        self.assertEqual(r.names, ("_forward_hooks:model",))

    def test_str_in_a_method_name_is_fine(self):
        """Ultralytics keeps a str in `type`, which shadows Module.type(); it can't run."""
        m = self.tiny()
        m[0].type = "ultralytics.nn.modules.conv.Conv"
        self.assertIsNone(self.check(m))


if __name__ == "__main__":
    unittest.main()
