"""Tile job (`kind: tile`): crop tile PNGs from source images (tiling-v1, ADR-004 decision 8).

Positions come from the app (`tiles.json`); this only reads, crops and writes pixels.
Sources are read with Ultralytics' `imread` (EXIF orientation applied), the same
image Ultralytics trains on. Labels are written by the app, not here.
"""

import json
import os
import time
from pathlib import Path

from job import JobFailed, write_png

EVERY = 0.2  # seconds between progress messages


def entries(path: Path) -> list[dict]:
    try:
        items = json.loads(Path(path).read_text(encoding="utf-8"))
    except (OSError, ValueError) as e:
        raise JobFailed("bad_start", f"list: {e}") from e
    ok = lambda t: (isinstance(t, dict) and all(isinstance(t.get(k), str) and t[k] for k in ("src", "dst"))  # noqa: E731
                    and all(type(t.get(k)) is int for k in "xywh") and t["x"] >= 0 and t["y"] >= 0
                    and t["w"] >= 1 and t["h"] >= 1)
    if not isinstance(items, list) or not all(map(ok, items)):
        raise JobFailed("bad_start", "list: each item needs src, dst and integer x, y, w >= 1, h >= 1")
    return items


def run(start: dict, emit, stop) -> dict:
    if not start.get("list"):
        raise JobFailed("bad_start", "list")
    items = entries(start["list"])
    by_src: dict[str, list[dict]] = {}
    for t in items:
        by_src.setdefault(t["src"], []).append(t)

    import cv2
    from ultralytics.utils.patches import imread

    total, written, last = len(items), 0, time.monotonic()
    for src, tiles in by_src.items():
        if stop.is_set():
            break
        try:
            img = imread(src)
        except cv2.error as e:  # over OPENCV_IO_MAX_IMAGE_PIXELS, broken file
            raise JobFailed("data_error", f"{src}: {e}"[:500], src=src) from e
        if img is None:
            raise JobFailed("data_error", f"{src}: cannot read", src=src)
        H, W = img.shape[:2]
        for t in tiles:
            x, y, w, h = t["x"], t["y"], t["w"], t["h"]
            if x + w > W or y + h > H:
                raise JobFailed("data_error", f"{src}: tile {x},{y},{w},{h} outside {W}x{H}", src=src)
            dst = Path(t["dst"])
            tmp = dst.with_name(dst.name + ".tmp.png")
            if not write_png(tmp, img[y:y + h, x:x + w]):
                raise JobFailed("data_error", f"{dst}: cannot write", src=src)
            os.replace(tmp, dst)
            written += 1
            if time.monotonic() - last >= EVERY:
                emit({"type": "progress", "done": written, "total": total})
                last = time.monotonic()
    emit({"type": "progress", "done": written, "total": total})
    return {"written": written, "stopped": written < total}
