"""Frame extraction (`resources/worker/extract_frames.py`). Run from src-tauri with the local ffmpeg:
    VC_FFMPEG=/opt/homebrew/bin/ffmpeg VC_FFPROBE=/opt/homebrew/bin/ffprobe \\
        <engine python> -I -B -m unittest discover -s tests/worker -t tests/worker
Skipped without VC_FFMPEG/VC_FFPROBE (the test videos are made by videos.py, nothing checked in).
The probe values come from ffprobe exactly as the app reads them (videos.ffprobe).
"""

import importlib.util
import math
import os
import shutil
import sys
import tempfile
import threading
import unittest
from pathlib import Path
from unittest import mock

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[1] / "resources" / "worker"))
sys.path.insert(0, str(HERE))
os.environ["OPENCV_FFMPEG_CAPTURE_OPTIONS"] = "protocol_whitelist;file"  # as job::worker_env

ready = bool(importlib.util.find_spec("cv2") and os.environ.get("VC_FFMPEG") and os.environ.get("VC_FFPROBE"))
LIMITS = {"max_width": 8192, "max_height": 8192, "max_pixels": 33_177_600, "max_frames": 1_000_000, "max_out_bytes": 1 << 40, "min_free_bytes": 1}


class StopAfter(threading.Event):
    def __init__(self, n):
        super().__init__()
        self.n = n

    def is_set(self):
        self.n -= 1
        return self.n < 0


@unittest.skipUnless(ready, "needs cv2, VC_FFMPEG and VC_FFPROBE")
class ExtractFrames(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        import videos

        cls.dir = tempfile.mkdtemp()
        cls.v = videos.make(Path(cls.dir, "v"))
        cls.probe = {n: videos.ffprobe(cls.v[n]) for n in videos.GOOD}

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.dir)

    def run_job(self, name, every=1, probe=None, limits=None, stop=None, src=None, **extra):
        import extract_frames
        from job import JobFailed

        out = Path(tempfile.mkdtemp(dir=self.dir))
        start = {"kind": "extract-frames", "video": str(src or self.v[name]), "out": str(out), "every": every,
                 "probe": probe or self.probe[name][0], "limits": {**LIMITS, **(limits or {})}, **extra}
        msgs = []
        try:
            r = extract_frames.run(start, msgs.append, stop or threading.Event())
        except JobFailed as e:
            r = {"failed": e.code, **e.fields}
        return r, msgs, out

    def decoded(self, name):
        import cv2

        cap = cv2.VideoCapture(str(self.v[name]), cv2.CAP_FFMPEG)
        frames = []
        while (got := cap.read())[0]:
            frames.append(got[1])
        cap.release()
        return frames

    def check_frames(self, name, every):
        import cv2
        import numpy as np

        r, msgs, out = self.run_job(name, every)
        probe, times = self.probe[name]
        want = list(range(0, len(times), every))
        self.assertFalse(r["stopped"])
        self.assertEqual((r["decoded"], r["saved"]), (len(times), len(want)))
        self.assertEqual(r["saved"], math.ceil(len(times) / every))
        got = [f for m in msgs for f in m["frames"]]
        self.assertEqual([i for i, _ in got], want)  # each frame once, in order
        for i, t in got:
            self.assertAlmostEqual(t, times[i], places=2)  # ffprobe gives microseconds
        self.assertEqual(sorted(p.name for p in out.iterdir()), [f"{i:08d}.png" for i in want])
        frames = self.decoded(name)
        for i in want:
            png = cv2.imread(str(out / f"{i:08d}.png"), cv2.IMREAD_UNCHANGED)
            self.assertEqual(png.dtype, np.uint8)
            self.assertTrue(np.array_equal(png, frames[i]), f"{name} frame {i}")
        self.assertEqual((r["height"], r["width"]), frames[0].shape[:2])
        self.assertEqual(msgs[-1]["saved"], r["saved"])
        return r

    def test_every_n(self):
        for n in (1, 7, 60, 61):
            with self.subTest(every=n):
                self.check_frames("cfr30.mp4", n)

    def test_kinds_of_video(self):
        for name in ("cfr2997.mp4", "vfr.mp4", "hevc10.mp4", "h264_10.mp4", "vp9.webm", "av1.mp4", "h264.mkv",
                     "rot90.mp4"):
            with self.subTest(name):
                r = self.check_frames(name, 1 if name != "vfr.mp4" else 3)
                if name == "rot90.mp4":
                    self.assertEqual((r["width"], r["height"]), (240, 320))

    def test_packet_counts_come_from_mkv_and_webm(self):
        for name in ("h264.mkv", "vp9.webm"):
            self.assertEqual(self.probe[name][0]["frames_from"], "packets")
        self.assertEqual(self.probe["cfr30.mp4"][0]["frames_from"], "nb_frames")
        # a packet count is not compared on open, only after decoding
        p = {**self.probe["h264.mkv"][0], "frames": 50}
        r, _, _ = self.run_job("h264.mkv", probe=p)
        self.assertEqual((r["reason"], r["decoded"], r["expected"]), ("too_many_frames", 53, 50))

    def test_probe_mismatch_stops_before_decoding(self):
        p = self.probe["cfr30.mp4"][0]
        cases = {"width": {"width": 321}, "fps": {"fps": [25, 1]}, "frames": {"frames": 57},
                 "codec": {"codec": "hevc"}, "rotation": {"rotation": 90}}
        for key, change in cases.items():
            with self.subTest(key):
                r, msgs, out = self.run_job("cfr30.mp4", probe={**p, **change})
                self.assertEqual((r["failed"], r["reason"], r["cleaned"]), ("data_error", "probe_mismatch", True))
                self.assertIn(key, r["mismatch"])
                self.assertEqual((msgs, list(out.iterdir())), ([], []))
        r, _, _ = self.run_job("rot90.mp4", probe={**self.probe["rot90.mp4"][0], "rotation": 0})
        self.assertEqual(set(r["mismatch"]), {"width", "height", "rotation"})

    def test_refused_files_do_not_open(self):
        for name in ("hls_as.mp4", "concat_as.mp4", "truncated.mp4", "noise.mp4"):
            with self.subTest(name):
                r, _, out = self.run_job("cfr30.mp4", src=self.v[name])
                self.assertEqual((r["failed"], r["reason"]), ("data_error", "cannot_open"))
                self.assertEqual(list(out.iterdir()), [])

    def test_limits_leave_nothing(self):
        cases = {"too_large": {"max_width": 319}, "too_large ": {"max_height": 239}, "too_large  ": {"max_pixels": 76_799},
                 "too_many_frames": {"max_frames": 59}, "out_too_big": {"max_out_bytes": 500_000},
                 "disk_full": {"min_free_bytes": 1 << 60}}
        for reason, limits in cases.items():
            with self.subTest(reason):
                r, _, out = self.run_job("cfr30.mp4", limits=limits)
                self.assertEqual((r["failed"], r["reason"], r["cleaned"]), ("data_error", reason.strip(), True))
                self.assertEqual(list(out.iterdir()), [])
        r, _, _ = self.run_job("cfr30.mp4", limits={"max_width": 320, "max_height": 240, "max_pixels": 76_800,
                                                     "max_frames": 60})
        self.assertEqual(r["decoded"], 60)

    def test_frame_count_off_by_more_than_two_is_refused(self):
        import extract_frames

        cases = {63: ("frame_count", 60), 62: (None, 60), 57: ("too_many_frames", 60)}
        for frames, (reason, decoded) in cases.items():
            with self.subTest(frames=frames), \
                    mock.patch.object(extract_frames, "opened", return_value=(320, 240, {})):
                p = {**self.probe["cfr30.mp4"][0], "frames": frames}
                r, _, out = self.run_job("cfr30.mp4", probe=p)
                self.assertEqual((r.get("reason"), r["decoded"]), (reason, decoded))
                if reason:
                    self.assertEqual((r["expected"], list(out.iterdir())), (frames, []))

    def test_a_frame_of_another_size_stops(self):
        import cv2
        import extract_frames

        real = cv2.VideoCapture

        class Grows:  # stands in for a stream that changes resolution at frame 30
            def __init__(self, *a):
                self.cap, self.n = real(*a), 0

            def read(self):
                ok, img = self.cap.read()
                self.n += 1
                return ok, (cv2.resize(img, (640, 480)) if ok and self.n > 30 else img)

            def __getattr__(self, k):
                return getattr(self.cap, k)

        with mock.patch.object(cv2, "VideoCapture", Grows):
            r, _, out = self.run_job("cfr30.mp4")
        self.assertEqual((r["reason"], r["frame"]), ("frame_shape", 30))
        self.assertEqual(list(out.iterdir()), [])

    def test_korean_folder_without_narrow_path_calls(self):
        """As on Windows, where OpenCV opens and writes by ANSI path: a non-ASCII path given to
        cv2.VideoCapture or cv2.imwrite fails here, so the job must not hand them one."""
        import cv2
        import numpy as np

        d = Path(self.dir, "한글 폴더")
        d.mkdir(exist_ok=True)
        video = Path(shutil.copy(self.v["cfr30.mp4"], d / "영상.mp4"))
        real = cv2.VideoCapture

        def narrow(src, *a):
            if isinstance(src, str) and not src.isascii():
                raise AssertionError(f"path given to OpenCV: {src}")
            return real(src, *a)

        refuse = mock.Mock(side_effect=AssertionError("cv2.imwrite used"))
        with mock.patch.object(cv2, "VideoCapture", narrow), mock.patch.object(cv2, "imwrite", refuse):
            r, msgs, out = self.run_job("cfr30.mp4", every=10, src=video)
        self.assertEqual((r["stopped"], r["saved"]), (False, 6), r)
        frames = self.decoded("cfr30.mp4")
        for i in range(0, 60, 10):
            self.assertTrue(np.array_equal(cv2.imread(str(out / f"{i:08d}.png")), frames[i]))

    def test_missing_video_cannot_open(self):
        r, _, out = self.run_job("cfr30.mp4", src=Path(self.dir, "없는 영상.mp4"))
        self.assertEqual((r["failed"], r["reason"]), ("data_error", "cannot_open"))

    def test_stop_leaves_nothing(self):
        r, msgs, out = self.run_job("cfr30.mp4", stop=StopAfter(20))
        self.assertEqual(r, {"stopped": True, "cleaned": True})
        self.assertEqual(list(out.iterdir()), [])

    def test_range(self):
        import cv2
        import numpy as np

        frames = self.decoded("cfr30.mp4")
        for span, every, want, decoded in (([10, 45], 7, [10, 17, 24, 31, 38], 45), ([50, 1000], 1, list(range(50, 60)), 60),
                                           ([0, 60], 1, list(range(60)), 60)):
            with self.subTest(span=span, every=every):
                r, msgs, out = self.run_job("cfr30.mp4", every, range=span)
                self.assertEqual((r["stopped"], r["decoded"], r["saved"], r["range"]), (False, decoded, len(want), span))
                got = [f for m in msgs for f in m["frames"]]
                self.assertEqual([i for i, _ in got], want)
                times = self.probe["cfr30.mp4"][1]
                for i, t in got:
                    self.assertAlmostEqual(t, times[i], places=2)
                self.assertEqual(sorted(p.name for p in out.iterdir()), [f"{i:08d}.png" for i in want])
                for i in want:
                    self.assertTrue(np.array_equal(cv2.imread(str(out / f"{i:08d}.png")), frames[i]))
                # the count a screen shows before extracting (dedup off): len(range(start, min(end, frames), every))
                self.assertEqual(r["saved"], len(range(span[0], min(span[1], 60), every)))

    def test_dedup_keeps_one_of_identical_frames(self):
        r, msgs, out = self.run_job("still.mp4", dedup={"method": "block-v1", "diff": 8})
        self.assertEqual((r["saved"], r["skipped_similar"], r["decoded"]), (1, 29, 30))
        self.assertEqual(msgs[-1]["skipped_similar"], 29)
        self.assertEqual([p.name for p in out.iterdir()], ["00000000.png"])
        r, _, _ = self.run_job("still.mp4")  # off: every frame
        self.assertEqual((r["saved"], r["skipped_similar"], r["dedup"]), (30, 0, None))

    def test_dedup_block_keeps_a_small_moving_object(self):
        import cv2
        import numpy as np

        r, _, _ = self.run_job("dot.mp4", dedup={"method": "block-v1", "diff": 8})
        self.assertEqual((r["saved"], r["skipped_similar"]), (10, 0))
        # the toolkit's rule (gray 32x32, 1 - mean diff / 255 >= 0.92 is similar) drops all but the first
        last, kept = None, 0
        for img in self.decoded("dot.mp4"):
            g = cv2.resize(cv2.cvtColor(img, cv2.COLOR_BGR2GRAY), (32, 32)).astype(np.float32)
            if last is not None and 1 - np.abs(g - last).mean() / 255 >= 0.92:
                continue
            last, kept = g, kept + 1
        self.assertEqual(kept, 1)

    def test_bad_options(self):
        for extra in ({"range": [5, 5]}, {"range": [-1, 5]}, {"range": [0, 5.0]}, {"range": [1]},
                      {"dedup": {"method": "mean", "diff": 8}}, {"dedup": {"method": "block-v1", "diff": 256}}):
            with self.subTest(extra):
                r, _, _ = self.run_job("cfr30.mp4", **extra)
                self.assertEqual(r["failed"], "bad_start")

    def test_bad_start(self):
        r, _, _ = self.run_job("cfr30.mp4", every=0, limits={"max_frames": None})
        self.assertEqual(r["failed"], "bad_start")
        import extract_frames
        from job import JobFailed

        out = Path(tempfile.mkdtemp(dir=self.dir))
        (out / "x").write_text("")
        start = {"video": str(self.v["cfr30.mp4"]), "out": str(out), "every": 1,
                 "probe": self.probe["cfr30.mp4"][0], "limits": LIMITS}
        with self.assertRaises(JobFailed) as e:
            extract_frames.run(start, [].append, threading.Event())
        self.assertIn("empty", e.exception.message)


if __name__ == "__main__":
    unittest.main()
