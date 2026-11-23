"""Shared by `val.py`, `predict.py`, `inspect_model.py`: start-field checks, opening the model
in the ADR-010 order, reading an image. Message shapes: vc-ai plans/2026-11-23-p5-worker.md."""

import time
from pathlib import Path

from job import JobFailed
from safeload.opener import detect_info, load_yolo, open_checked


def need(start: dict, keys) -> None:
    missing = [k for k in keys if start.get(k) in (None, "")]
    if missing:
        raise JobFailed("bad_start", ", ".join(missing))


def numbers(start: dict, ints=(), floats=()) -> None:
    bad = [k for k in ints if type(start.get(k)) is not int or start[k] < 1]
    bad += [k for k in floats if type(start.get(k)) not in (int, float) or not 0 <= start[k] <= 1]
    if bad:
        raise JobFailed("bad_start", ", ".join(bad))


def quiet(out: str, name: str) -> dict:
    """Ultralytics args that keep it writing nowhere but `out` (never a remembered path)."""
    return {"data": None, "project": out, "name": name, "exist_ok": True, "save": False}


def open_model(start: dict):
    """(YOLO, detect_info, load seconds). Ultralytics sees the path only after stages 0-6."""
    t0 = time.monotonic()
    ckpt = open_checked(Path(start["weights"]), start["max_bytes"], start.get("cleaned") is not False)
    info = detect_info(ckpt)
    del ckpt
    yolo = load_yolo(Path(start["weights"]))
    return yolo, info, round(time.monotonic() - t0, 4)


def read_image(path: str):
    """BGR pixels as Ultralytics reads a file (`yolo predict` uses the same imread)."""
    import cv2
    from ultralytics.utils.patches import imread

    try:
        img = imread(path)
    except cv2.error as e:  # over OPENCV_IO_MAX_IMAGE_PIXELS among others
        raise JobFailed("data_error", f"{e}"[:500], reason="image_too_large", src=path) from e
    if img is None:
        raise JobFailed("data_error", "cannot read", reason="unreadable", src=path)
    return img
