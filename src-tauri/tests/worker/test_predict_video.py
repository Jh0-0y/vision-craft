"""Video inference job (`kind: predict-video`) against Ultralytics' own `predict` on the same file.
Run from src-tauri with the engine's Python and the local ffmpeg:
    VC_FFMPEG=/opt/homebrew/bin/ffmpeg VC_FFPROBE=/opt/homebrew/bin/ffprobe \\
        <engine python> -I -B -m unittest discover -s tests/worker -t tests/worker
conf is 0.001 because the tiny generated model is untrained (its scores sit near 0.01).
"""

import json
import os
import sys
import unittest
from pathlib import Path

from engine_case import CALL, CAP, WORKER, EngineCase

sys.path.insert(0, str(Path(__file__).resolve().parent))
VIDEO_ENV = {"OPENCV_FFMPEG_CAPTURE_OPTIONS": "protocol_whitelist;file"}  # as job::worker_env
ready = bool(os.environ.get("VC_FFMPEG") and os.environ.get("VC_FFPROBE"))
LIMITS = {"max_width": 8192, "max_height": 8192, "max_pixels": 33_177_600, "max_frames": 1_000_000}
LINE = 1 << 20

REF = r"""
import json, sys
from ultralytics import YOLO
out = []
for r in YOLO(sys.argv[1]).predict(sys.argv[2], stream=True, imgsz=int(sys.argv[3]), conf=0.001, iou=0.7,
                                   max_det=300, device="cpu", verbose=False, save=False):
    b = r.boxes
    out.append([[int(c), float(s), *map(float, xy)] for xy, s, c in zip(b.xyxy.tolist(), b.conf.tolist(), b.cls.tolist())])
print(json.dumps(out))
"""


@unittest.skipUnless(ready, "needs VC_FFMPEG and VC_FFPROBE")
class PredictVideo(EngineCase):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        import videos

        cls.env = {**cls.env, **VIDEO_ENV}
        cls.v = videos.make(cls.tmp / "v")
        cls.probe = {n: videos.ffprobe(cls.v[n]) for n in videos.GOOD}

    def start(self, name="cfr30.mp4", **kw):
        return {"kind": "predict-video", "weights": self.w, "cleaned": True, "video": str(self.v[name]),
                "out": str(self.tmp / "out"), "imgsz": 64, "conf": 0.001, "iou": 0.7, "max_det": 300,
                "device": "cpu", "slice": None, "probe": self.probe[name][0], "limits": LIMITS, **kw}

    def raw(self, start):
        """The real worker's lines after hello, as text (to measure them)."""
        import subprocess

        with subprocess.Popen([sys.executable, "-I", "-B", str(WORKER / "main.py")], env=self.env, text=True,
                              stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL) as p:
            lines = [p.stdout.readline()]
            p.stdin.write(json.dumps({"type": "start", "job": "j", "seq": 0, "max_bytes": CAP, **start}) + "\n")
            p.stdin.flush()
            for line in p.stdout:
                lines.append(line)
                if json.loads(line)["type"] in ("done", "failed"):
                    break
            p.stdin.close()
            p.wait(timeout=120)
        return lines[1:]

    def frames(self, msgs):
        return [f for m in msgs if m["type"] == "progress" for f in m["frames"]]

    def assertSameBoxes(self, got, want):
        self.assertEqual([g[0] for g in got], [w[0] for w in want])
        for g, w in zip(got, want):
            self.assertAlmostEqual(g[1], w[1], delta=1e-4)  # conf sent with 4 decimals
            for a, b in zip(g[2:], w[2:]):
                self.assertAlmostEqual(a, b, delta=6e-3)  # pixels sent with 2 decimals

    def test_plain_equals_yolo_predict_frame_by_frame(self):
        for name in ("cfr30.mp4", "vfr.mp4", "rot90.mp4", "hevc10.mp4", "h264_10.mp4", "vp9.webm"):
            with self.subTest(name):
                msgs = self.job(self.start(name))
                r = msgs[-1]["result"]
                probe, times = self.probe[name]
                got = self.frames(msgs)
                self.assertEqual([f[0] for f in got], list(range(len(times))))  # each frame once, in order
                for (_, t, _), want in zip(got, times):
                    self.assertAlmostEqual(t, want, places=2)
                ref = json.loads(self.py(REF, self.w, str(self.v[name]), "64").splitlines()[-1])
                self.assertEqual(len(ref), len(got))
                self.assertGreater(sum(map(len, ref)), 0)
                for k, (f, want) in enumerate(zip(got, ref)):
                    with self.subTest(frame=k):
                        self.assertSameBoxes(f[2], want)
                self.assertEqual((r["stopped"], r["cleaned"], r["decoded"], r["names"]), (False, True, len(times), ["box"]))
                if name == "rot90.mp4":
                    self.assertEqual((r["width"], r["height"]), (240, 320))
                progress = [m for m in msgs if m["type"] == "progress"]
                self.assertEqual(progress[0]["names"], ["box"])
                self.assertTrue(all("names" not in m for m in progress[1:]))
                self.assertEqual(progress[-1]["done"], len(times))

    def test_empty_frames_still_come(self):
        msgs = self.job(self.start(conf=1.0))
        got = self.frames(msgs)
        self.assertEqual([f[0] for f in got], list(range(60)))
        self.assertTrue(all(f[2] == [] for f in got))

    def test_lines_stay_under_a_mebibyte(self):
        lines = self.raw(self.start(conf=0.0, max_det=1000))
        self.assertEqual(json.loads(lines[-1])["type"], "done")
        self.assertTrue(all(len(line.encode()) < LINE for line in lines))
        # with a small batch cap the frames split over many lines and none is lost or doubled
        code = CALL.replace("from job import JobFailed",
                            "from job import JobFailed\nimport predict_video; predict_video.MAX_FRAMES_BYTES = 3000")
        start = {"max_bytes": CAP, **self.start()}
        out = self.py(code, str(WORKER), json.dumps(start), "0", "predict_video")
        r = json.loads(out.splitlines()[-1])
        self.assertEqual(r["type"], "done")
        sizes = [len(json.dumps(p["frames"])) for p in r["progress"]]
        self.assertGreater(len(sizes), 5)
        self.assertTrue(all(s <= 3000 + 200 for s in sizes), sizes)
        self.assertEqual([f[0] for p in r["progress"] for f in p["frames"]], list(range(60)))

    def test_slice(self):
        tile = {"stride": 256, "match": "ios", "threshold": 0.5}
        one = self.job(self.start(imgsz=320, slice={"tile": 320, **tile}))  # 320x240: one tile = plain
        plain = self.job(self.start(imgsz=320))
        self.assertEqual(one[-1]["result"]["settings"]["slice"]["rule"], "merge-v1")
        for a, b in zip(self.frames(one), self.frames(plain), strict=True):
            self.assertSameBoxes(a[2], b[2])
        msgs = self.job(self.start("h264_10.mp4", slice={"tile": 64, "stride": 48, "match": "ios", "threshold": 0.5}))
        got = self.frames(msgs)
        self.assertEqual([f[0] for f in got], list(range(25)))
        self.assertTrue(all("stage" not in m for m in msgs if m["type"] == "progress"))
        for f in got:
            for _, _, x1, y1, x2, y2 in f[2]:
                self.assertTrue(0 <= x1 <= x2 <= 320 and 0 <= y1 <= y2 <= 240)

    def test_stop(self):
        r = self.call("predict_video", self.start(), stopped=True)
        self.assertEqual((r["type"], r["result"], r["progress"]), ("done", {"stopped": True, "cleaned": True}, []))
        r = self.call("predict_video", self.start(slice={"tile": 64, "stride": 48, "match": "iou", "threshold": 0.5}),
                      stopped=True)
        self.assertEqual(r["result"], {"stopped": True, "cleaned": True})

    def test_refusals(self):
        p = self.probe["cfr30.mp4"][0]
        cases = {
            "probe_mismatch": self.start(probe={**p, "fps": [25, 1]}),
            "too_large": self.start(limits={**LIMITS, "max_width": 319}),
            "too_large ": self.start(limits={**LIMITS, "max_pixels": 76_799}),
            "too_many_frames": self.start(limits={**LIMITS, "max_frames": 59}),
            "frame_count": self.start(probe={**p, "frames": 63, "frames_from": "packets"}),
            "cannot_open": self.start(video=str(self.v["noise.mp4"])),
        }
        for reason, start in cases.items():
            with self.subTest(reason):
                m = self.job(start)[-1]
                self.assertEqual((m["type"], m["code"], m["reason"]), ("failed", "data_error", reason.strip()))
        for change in ({"max_det": 1001}, {"limits": {"max_width": 1}}, {"limits": {**LIMITS, "max_pixels": 0}}, {"probe": {**p, "codec": "mpeg4"}}):
            with self.subTest(change):
                m = self.job(self.start(**change))[-1]
                self.assertEqual((m["type"], m["code"]), ("failed", "bad_start"))


if __name__ == "__main__":
    unittest.main()
