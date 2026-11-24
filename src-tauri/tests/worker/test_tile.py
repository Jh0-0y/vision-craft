"""Tile job (`resources/worker/tile.py`). Run from src-tauri:
    python -I -B -m unittest discover -s tests/worker -t tests/worker
Runs the job in a fresh interpreter with a throwaway YOLO_CONFIG_DIR (it imports Ultralytics).
Positions come from the tiling-v1 reference in test_tiling_rule.py.
"""

import importlib.util
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
WORKER = HERE.parents[1] / "resources" / "worker"
sys.path.insert(0, str(HERE))

from test_tiling_rule import POSITIONS, tiles  # noqa: E402

ready = all(importlib.util.find_spec(m) for m in ("cv2", "numpy", "ultralytics"))

RUN = r"""
import json, sys, threading
sys.path.insert(0, sys.argv[1])
import tile
from job import JobFailed
class StopAfter(threading.Event):
    def __init__(self, n):
        super().__init__(); self.n = n
    def is_set(self):
        self.n -= 1
        return self.n < 0
msgs = []
try:
    r = tile.run({"kind": "tile", "max_bytes": 1, "list": sys.argv[2]}, msgs.append, StopAfter(int(sys.argv[3])))
    print(json.dumps({"result": r, "msgs": msgs}))
except JobFailed as e:
    print(json.dumps({"failed": e.code, "fields": e.fields, "msgs": msgs}))
"""


@unittest.skipUnless(ready, "needs the engine's Python")
class Tile(unittest.TestCase):
    def setUp(self):
        import cv2
        import numpy as np

        self.cv2, self.np = cv2, np
        d = tempfile.TemporaryDirectory()
        self.addCleanup(d.cleanup)
        self.tmp = Path(d.name)
        (self.tmp / "cfg").mkdir()
        self.env = {"YOLO_CONFIG_DIR": str(self.tmp / "cfg"), "YOLO_OFFLINE": "true",
                    "HOME": os.environ.get("HOME", ""), "TMPDIR": str(self.tmp), "MPLCONFIGDIR": str(self.tmp)}

    def image(self, name: str, W: int, H: int) -> Path:
        img = self.np.random.default_rng(W * 7 + H).integers(0, 256, (H, W, 3), dtype=self.np.uint8)
        p = self.tmp / name
        self.cv2.imwrite(str(p), img)
        return p

    def run_list(self, items: list[dict], sources_before_stop: int = 10**6) -> dict:
        lst = self.tmp / "tiles.json"
        lst.write_text(json.dumps(items))
        out = subprocess.run([sys.executable, "-I", "-B", "-c", RUN, str(WORKER), str(lst), str(sources_before_stop)],
                             env=self.env, capture_output=True, text=True)
        self.assertEqual(out.returncode, 0, out.stderr[-2000:])
        return json.loads(out.stdout.splitlines()[-1])

    def test_rule_positions_cut_the_same_pixels(self):
        items, want = [], {}
        for i, ((W, H, T, S), _) in enumerate(POSITIONS):
            src = self.image(f"src{i}.png", W, H)
            img = self.cv2.imread(str(src))
            for j, (x, y, w, h) in enumerate(tiles(W, H, T, S)):
                dst = self.tmp / f"t{i}_{j}.png"
                items.append({"src": str(src), "dst": str(dst), "x": x, "y": y, "w": w, "h": h})
                want[dst] = img[y:y + h, x:x + w]
        out = self.run_list(items)
        self.assertEqual(out["result"], {"written": len(items), "stopped": False})
        self.assertEqual(out["msgs"][-1], {"type": "progress", "done": len(items), "total": len(items)})
        for dst, px in want.items():
            self.assertTrue(self.np.array_equal(self.cv2.imread(str(dst)), px), dst.name)
        self.assertEqual(sorted(self.tmp.glob("*.tmp.png")), [])

    def test_korean_folder(self):
        """Tiles are written with imencode + Python's open (cv2.imwrite takes an ANSI path on Windows)."""
        d = self.tmp / "한글 폴더"
        d.mkdir()
        src = self.image("한글 폴더/원본.png", 100, 50)
        img = self.cv2.imread(str(src))
        items = [{"src": str(src), "dst": str(d / f"조각{i}.png"), "x": x, "y": 0, "w": 50, "h": 50}
                 for i, x in enumerate((0, 50))]
        out = self.run_list(items)
        self.assertEqual(out["result"], {"written": 2, "stopped": False})
        for it in items:
            px = img[0:50, it["x"]:it["x"] + 50]
            self.assertTrue(self.np.array_equal(self.cv2.imread(it["dst"]), px), it["dst"])

    def test_tile_outside_the_image_is_data_error(self):
        src = str(self.image("s.png", 100, 50))
        for x, y, w, h in ((0, 0, 101, 50), (0, 1, 100, 50), (99, 0, 2, 2)):
            out = self.run_list([{"src": src, "dst": str(self.tmp / "o.png"), "x": x, "y": y, "w": w, "h": h}])
            self.assertEqual(out["failed"], "data_error", (x, y, w, h))
        out = self.run_list([{"src": str(self.tmp / "none.png"), "dst": str(self.tmp / "o.png"), "x": 0, "y": 0, "w": 1, "h": 1}])
        self.assertEqual(out["failed"], "data_error")

    def test_bad_list_is_bad_start(self):
        for item in ({"src": "a", "dst": "b", "x": 0, "y": 0, "w": 0, "h": 1},
                     {"src": "a", "dst": "b", "x": -1, "y": 0, "w": 1, "h": 1},
                     {"src": "a", "dst": "b", "x": 0.5, "y": 0, "w": 1, "h": 1},
                     {"src": "a", "x": 0, "y": 0, "w": 1, "h": 1}):
            self.assertEqual(self.run_list([item])["failed"], "bad_start", item)

    def test_stop_between_sources(self):
        items = []
        for i in range(3):
            src = str(self.image(f"s{i}.png", 64, 64))
            items += [{"src": src, "dst": str(self.tmp / f"o{i}_{j}.png"), "x": 0, "y": 0, "w": 32, "h": 32} for j in range(2)]
        out = self.run_list(items, sources_before_stop=1)
        self.assertEqual(out["result"], {"written": 2, "stopped": True})
        self.assertEqual(sorted(p.name for p in self.tmp.glob("o*.png")), ["o0_0.png", "o0_1.png"])


if __name__ == "__main__":
    unittest.main()
