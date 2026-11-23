"""Video inference (`kind: predict-video`, ADR-005), plain or sliced (merge-v1, as `predict-image`).

Reads the file the app plays, every frame in decoding order from frame 0 (ADR-005 decision 3),
and sends each frame's boxes in batches of progress lines. Opening checks are the ones
`extract-frames` uses. Message shapes: vc-ai plans/2026-11-23-p6-video-worker.md `predict-video`.
"""

import json
import time
from pathlib import Path

import common
import extract_frames as ef
import slicing
from job import JobFailed

KEYS = ("weights", "video", "out", "imgsz", "conf", "iou", "max_det", "device")
LIMITS = ("max_width", "max_height", "max_pixels", "max_frames")
MAX_DET = 1000  # keeps one frame near 50 KB, far under the 1 MiB line
EVERY = 0.25  # seconds between progress lines
MAX_FRAMES_BYTES = 512 * 1024  # `frames` part of one line


def row(xy, s, c) -> list:
    return [int(c), round(float(s), 4), *(round(float(v), 2) for v in xy)]


def run(start: dict, emit, stop) -> dict:
    common.need(start, KEYS)
    common.numbers(start, ints=("imgsz", "max_det"), floats=("conf", "iou"))
    bad = ef.check_video(start, LIMITS)
    if start["max_det"] > MAX_DET:
        bad.append(f"max_det <= {MAX_DET}")
    if bad:
        raise JobFailed("bad_start", ", ".join(bad))
    opt = slicing.options(start.get("slice"), start["imgsz"])
    probe, limits = start["probe"], start["limits"]
    yolo, info, load_secs = common.open_model(start)
    args = {"conf": start["conf"], "iou": start["iou"], "max_det": start["max_det"], "device": start["device"],
            **common.quiet(start["out"], "predict")}
    cap, w, h = ef.open_video(Path(start["video"]), probe, limits)
    t0 = last = time.monotonic()
    done, new, size, first = 0, [], 0, True

    def report() -> None:
        nonlocal last, new, size, first
        now = time.monotonic()
        msg = {"type": "progress", "done": done, "total": probe["frames"], "batch_secs": round(now - last, 4),
               "fps": round(done / max(now - t0, 1e-9), 2)}
        if first:
            msg["names"] = info["names"]
        emit({**msg, "frames": new})
        last, new, size, first = now, [], 0, False

    try:
        for i, img, t_ms in ef.decode(cap, w, h, probe, limits, stop):
            if opt:
                out = slicing.predict(yolo, img, opt, args, stop)
                if out is None:
                    break
                xyxy, conf, cls, _ = out
            else:
                (r,) = yolo.predict(img, imgsz=start["imgsz"], verbose=False, **args)
                b = r.boxes
                xyxy, conf, cls = b.xyxy.cpu().numpy(), b.conf.cpu().numpy(), b.cls.cpu().numpy()
            frame = [i, round(t_ms, 3), [row(*z) for z in zip(xyxy, conf, cls)]]
            n = len(json.dumps(frame)) + 1
            if new and size + n > MAX_FRAMES_BYTES:
                report()
            new.append(frame)
            size += n
            done = i + 1
            if time.monotonic() - last >= EVERY:
                report()
    except JobFailed:
        raise
    except Exception as e:  # noqa: BLE001
        from train import failure

        if f := failure(e):
            raise f from e
        raise
    finally:
        cap.release()
    if stop.is_set():
        return {"stopped": True, "cleaned": True}
    if new or first:
        report()
    run_secs = time.monotonic() - t0
    return {
        "stopped": False, "cleaned": True, "decoded": done, "width": w, "height": h, "names": info["names"],
        "settings": {"imgsz": start["imgsz"], "conf": start["conf"], "iou": start["iou"],
                     "max_det": start["max_det"], "slice": opt},
        "timing": {"load_secs": load_secs, "run_secs": round(run_secs, 4), "fps": round(done / max(run_secs, 1e-9), 2)},
    }
