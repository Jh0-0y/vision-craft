"""Frame extraction (`kind: extract-frames`, ADR-004 decisions 3 and 17).

Opens one app-owned copy of a video with OpenCV (`CAP_FFMPEG`, the reader `yolo predict` uses),
checks what it reports against the app's ffprobe values before decoding, and saves every
`every`-th frame as an 8-bit PNG `<out>/<frame:08d>.png`. Frame number = decoding order from 0.
v2 (ADR-011 decision 8): `range` [start, end) keeps frames start, start+every, ... before end
(frames before start are grabbed, never sought: seeking can land on a key frame and shift the
numbers), and `dedup` block-v1 drops a kept frame too like the last saved one.
Message shapes: vc-ai plans/2026-11-23-p6-video-worker.md. Worker rules and limits:
vc-security outputs/2026-11-23-p6-video-limits.md section 4. On stop or failure every file this
job wrote is removed.
"""

import os
import shutil
import time
from pathlib import Path

from job import JobFailed, write_png

EVERY = 0.2  # seconds between progress messages (and free-disk checks)
CHUNK = 1000  # or this many new frames
# Area and the 10 px minimum are checked by Rust before import (PM 2026-11-23 18:47).
LIMITS = ("max_width", "max_height", "max_pixels", "max_frames", "max_out_bytes", "min_free_bytes")
FRAME_SLACK = 2  # decoded frames vs ffprobe packet count (security 4)
FPS_SLACK = 1e-4  # measured 0 difference on 29.97 and variable fps files; security allows 1e-3
# ffprobe codec_name -> what OpenCV's CAP_PROP_FOURCC may say (security 4; h264, hevc, VP90, AV01 measured)
FOURCC = {"h264": {"h264", "avc1"}, "hevc": {"hevc", "hvc1", "hev1"}, "vp9": {"VP90"}, "av1": {"AV01"}}


def positive(v) -> bool:
    return type(v) is int and v > 0


def check_video(start: dict, limit_keys) -> list[str]:
    """Bad `video`, `probe` and `limits` fields (shared with `predict_video.py`)."""
    bad = [] if isinstance(start.get("video"), str) and start["video"] else ["video"]
    probe, limits = start.get("probe"), start.get("limits")
    if not isinstance(probe, dict):
        bad.append("probe")
    else:
        fps = probe.get("fps")
        bad += [f"probe.{k}" for k in ("width", "height", "frames") if not positive(probe.get(k))]
        if probe.get("rotation") not in (0, 90, -90, 180, -180, 270, -270):
            bad.append("probe.rotation")
        if not (isinstance(fps, list) and len(fps) == 2 and all(map(positive, fps))):
            bad.append("probe.fps")
        if probe.get("frames_from") not in ("nb_frames", "packets"):
            bad.append("probe.frames_from")
        if probe.get("codec") not in FOURCC:
            bad.append("probe.codec")
    if not isinstance(limits, dict):
        bad.append("limits")
    else:
        bad += [f"limits.{k}" for k in limit_keys if not positive(limits.get(k))]
    return bad


DEDUP = "block-v1"


def check_options(start: dict) -> list[str]:
    bad = []
    r = start.get("range")
    if r is not None and not (isinstance(r, list) and len(r) == 2 and all(type(v) is int for v in r)
                              and 0 <= r[0] < r[1]):
        bad.append("range")
    d = start.get("dedup")
    if d is not None and not (isinstance(d, dict) and d.get("method") == DEDUP
                              and type(d.get("diff")) in (int, float) and 0 <= d["diff"] <= 255):
        bad.append("dedup")
    return bad


class Similar:
    """block-v1: gray 64x64, 64 blocks of 8x8; a frame is similar when its largest block mean
    absolute difference from the last saved frame is under `diff` (0-255). A whole-image mean
    would wash out a small object moving on a still background."""

    def __init__(self, diff: float):
        self.diff, self.last = diff, None

    def __call__(self, img) -> bool:
        import cv2
        import numpy as np

        g = cv2.resize(cv2.cvtColor(img, cv2.COLOR_BGR2GRAY), (64, 64), interpolation=cv2.INTER_AREA).astype(np.int16)
        if self.last is not None and np.abs(g - self.last).reshape(8, 8, 8, 8).mean(axis=(1, 3)).max() < self.diff:
            return True
        self.last = g
        return False


def check_start(start: dict) -> tuple[Path, Path, int, dict, dict]:
    bad = check_video(start, LIMITS)
    if not isinstance(start.get("out"), str) or not start["out"]:
        bad.append("out")
    if not positive(start.get("every")):
        bad.append("every")
    bad += check_options(start)
    if bad:
        raise JobFailed("bad_start", ", ".join(bad))
    out = Path(start["out"])
    if not out.is_dir() or any(out.iterdir()):
        raise JobFailed("bad_start", "out must be an existing empty folder")
    return Path(start["video"]), out, start["every"], start["probe"], start["limits"]


def fail(reason: str, message: str, **fields) -> JobFailed:
    return JobFailed("data_error", message, reason=reason, cleaned=True, **fields)


def opened(cap, probe: dict) -> tuple[int, int, dict]:
    """(width, height) after rotation, and {field: [ffprobe, opencv]} for what differs."""
    import cv2

    w, h = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH)), int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
    turned = probe["rotation"] % 180 != 0
    want_w, want_h = (probe["height"], probe["width"]) if turned else (probe["width"], probe["height"])
    fps, want_fps = cap.get(cv2.CAP_PROP_FPS), probe["fps"][0] / probe["fps"][1]
    orient = int(cap.get(cv2.CAP_PROP_ORIENTATION_META))
    frames = cap.get(cv2.CAP_PROP_FRAME_COUNT)  # float; garbage like -1.8e16 for concat
    fourcc = int(cap.get(cv2.CAP_PROP_FOURCC)).to_bytes(4, "little").decode("latin-1")
    checks = {
        "width": (want_w, w, w == want_w),
        "height": (want_h, h, h == want_h),
        "fps": (want_fps, fps, abs(fps - want_fps) <= FPS_SLACK * want_fps),
        # ffprobe rotation 90 (display matrix) is OpenCV orientation 270
        "rotation": (probe["rotation"], orient, (probe["rotation"] + orient) % 360 == 0),
        # Packet counts (mkv, webm) are checked after decoding only: OpenCV's count is an estimate there.
        "frames": (probe["frames"], frames,
                   probe["frames_from"] == "packets" or abs(frames - probe["frames"]) <= FRAME_SLACK),
        "codec": (probe["codec"], fourcc, fourcc in FOURCC[probe["codec"]]),
    }
    return w, h, {k: [a, b] for k, (a, b, ok) in checks.items() if not ok}


class Capture:
    """`cv2.VideoCapture` reading through an open file. OpenCV's FFMPEG backend takes a narrow
    (ANSI) path on Windows, so a non-ASCII folder can't be opened by name. OpenCV doesn't keep
    the file object alive (freeing it first crashes the process), so it lives here and is
    closed after the capture in `release`."""

    def __init__(self, video: Path):
        import cv2

        self.file = open(video, "rb")
        try:
            self.cap = cv2.VideoCapture(self.file, cv2.CAP_FFMPEG, [])
        except BaseException:
            self.file.close()
            raise

    def release(self) -> None:
        self.cap.release()
        self.file.close()

    def __getattr__(self, name):
        return getattr(self.cap, name)


def open_video(video: Path, probe: dict, limits: dict):
    """(capture, width, height after rotation), checked against `probe` and the size limits."""
    try:
        cap = Capture(video)
    except OSError as e:
        raise fail("cannot_open", f"cannot open: {e.strerror}", src=str(video)) from e
    try:
        if not cap.isOpened():
            raise fail("cannot_open", "cannot open", src=str(video))
        w, h, mismatch = opened(cap, probe)
        if mismatch:
            raise fail("probe_mismatch", ", ".join(mismatch), mismatch=mismatch)
        if w > limits["max_width"] or h > limits["max_height"] or w * h > limits["max_pixels"]:
            raise fail("too_large", f"{w}x{h}", width=w, height=h)
    except BaseException:
        cap.release()
        raise
    return cap, w, h


def decode(cap, w: int, h: int, probe: dict, limits: dict, stop, every: int = 1, span=None):
    """Yields (frame number, BGR frame or None when skipped, time in ms or None) in decoding order
    until the end, `stop` or the end of `span` [start, end). Raises on too many frames, a frame of
    another shape, or (at the end of the video) a count off from `probe.frames`."""
    import cv2

    a, b = span or (0, None)
    i = 0
    while not stop.is_set():
        if b is not None and i >= b:
            return  # stopped before the end of the video: no count check
        keep = i >= a and (i - a) % every == 0
        ok, img = cap.read() if keep else (cap.grab(), None)
        if not ok:
            break
        if i >= min(probe["frames"] + FRAME_SLACK, limits["max_frames"]):
            raise fail("too_many_frames", f"over {probe['frames']}", decoded=i + 1, expected=probe["frames"])
        if keep:
            # A stream may change size midway; ffprobe saw only the first (security 4).
            if img.shape != (h, w, 3) or img.dtype != "uint8":
                raise fail("frame_shape", f"frame {i}: {img.shape} {img.dtype}", frame=i)
            yield i, img, cap.get(cv2.CAP_PROP_POS_MSEC)
        else:
            yield i, None, None
        i += 1
    if not stop.is_set() and abs(i - probe["frames"]) > FRAME_SLACK:
        raise fail("frame_count", f"decoded {i} of {probe['frames']}", decoded=i, expected=probe["frames"])


def run(start: dict, emit, stop) -> dict:
    video, out, every, probe, limits = check_start(start)
    import cv2

    span = start.get("range")
    similar = Similar(start["dedup"]["diff"]) if start.get("dedup") else None
    skipped = 0

    written: list[Path] = []
    cap, w, h = open_video(video, probe, limits)
    done = False
    try:
        t0 = last = time.monotonic()
        i = out_bytes = 0
        new: list[list] = []

        def report(batch_secs: float) -> None:
            emit({"type": "progress", "done": i, "total": min(probe["frames"], span[1]) if span else probe["frames"],
                  "saved": len(written), "skipped_similar": skipped,
                  "out_bytes": out_bytes, "batch_secs": round(batch_secs, 4), "frames": new.copy()})
            new.clear()

        def disk_ok() -> None:
            free = shutil.disk_usage(out).free
            if free < limits["min_free_bytes"]:
                raise fail("disk_full", f"{free} bytes free", free_bytes=free)

        disk_ok()
        for n, img, t_ms in decode(cap, w, h, probe, limits, stop, every, span):
            if img is not None and similar and similar(img):
                skipped += 1
            elif img is not None:
                dst, tmp = out / f"{n:08d}.png", out / f"{n:08d}.tmp.png"
                if not write_png(tmp, img):
                    raise fail("cannot_write", f"{dst}: cannot write", dst=str(dst))
                os.replace(tmp, dst)
                written.append(dst)
                out_bytes += dst.stat().st_size
                new.append([n, t_ms])
                if out_bytes > limits["max_out_bytes"]:
                    raise fail("out_too_big", f"over {limits['max_out_bytes']}", out_bytes=out_bytes)
            i = n + 1
            if time.monotonic() - last >= EVERY or len(new) >= CHUNK:
                disk_ok()
                report(time.monotonic() - last)
                last = time.monotonic()
        if stop.is_set():
            return {"stopped": True, "cleaned": True}
        report(time.monotonic() - last)
        done = True
    finally:
        cap.release()
        if not done:  # stopped, refused or crashed: leave nothing behind
            for f in [*written, *out.glob("*.tmp.png")]:
                f.unlink(missing_ok=True)
    return {"stopped": False, "cleaned": False, "decoded": i, "saved": len(written), "width": w, "height": h,
            "every": every, "range": span, "dedup": start.get("dedup"), "skipped_similar": skipped,
            "out_bytes": out_bytes, "timing": {"run_secs": round(time.monotonic() - t0, 4)}}
