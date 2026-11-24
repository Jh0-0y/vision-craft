"""Opening a .pt for any job (ADR-010 decision 3): the one order every path goes through.

(uncleaned -> finish.scrub) -> stages 0-5 -> torch.load(weights_only) -> stage 6
-> detect model + class names -> only then may Ultralytics open the path (`load_yolo`).
"""

from pathlib import Path

from job import JobFailed

from . import finish
from .check import Rejected, check_checkpoint
from .loaded import check_loaded
from .setstate import BadState, guard

MAX_CLASSES = 1000
MAX_NAME = 200  # characters
MAX_NAMES_BYTES = 256 * 1024  # names as the protocol writes them (json, ensure_ascii); line cap is 1 MiB


def rejected(r: Rejected) -> JobFailed:
    return JobFailed("checkpoint_rejected", f"stage {r.stage}: {r.reason}", stage=r.stage, reason=r.reason,
                     names=list(r.names))


def open_checked(path: Path, max_bytes: int, cleaned: bool) -> dict:
    """Stages 0-6 on `path`; an uncleaned file (left by a killed worker) is scrubbed first."""
    path = Path(path)
    if not cleaned and (r := finish.scrub(path, max_bytes)):
        raise rejected(r)
    if r := check_checkpoint(path, max_bytes=max_bytes):
        raise rejected(r)
    import torch

    guard()
    try:
        ckpt = torch.load(path, map_location="cpu", weights_only=True)
    except BadState as e:  # W1: a listed class's __setstate__ refused its state
        raise rejected(Rejected(6, "unsafe", (str(e),))) from e
    except Exception as e:  # noqa: BLE001  passed our static stages but torch refused: no known reason
        raise rejected(Rejected(6, "unknown", (type(e).__name__,))) from e
    if r := check_loaded(ckpt):
        raise rejected(r)
    return ckpt


def model_of(ckpt: dict):
    return ckpt.get("ema") or ckpt.get("model")


def detect_info(ckpt: dict) -> dict:
    """Task, class names (index = class id) and imgsz, read from the loaded dict. Text stays text."""
    m = model_of(ckpt)
    task = getattr(m, "task", None) or "detect"
    if type(m).__name__ != "DetectionModel" or task != "detect":
        raise JobFailed("wrong_task", type(m).__name__, task=str(task)[:MAX_NAME])
    names = getattr(m, "names", None)
    if isinstance(names, (list, tuple)):
        names = dict(enumerate(names))
    ok = (isinstance(names, dict) and 1 <= len(names) <= MAX_CLASSES
          and sorted(names) == list(range(len(names)))
          and all(type(v) is str and len(v) <= MAX_NAME for v in names.values()))
    if ok:
        import json

        ok = len(json.dumps(list(names.values()))) <= MAX_NAMES_BYTES
    if not ok:
        raise rejected(Rejected(5, "corrupt", ("names",)))
    args = ckpt.get("train_args") or getattr(m, "args", None) or {}
    imgsz = dict(args).get("imgsz") or 640
    if isinstance(imgsz, (list, tuple)):
        imgsz = max(imgsz)
    if type(imgsz) is not int or not 1 <= imgsz <= 8192:
        raise rejected(Rejected(5, "corrupt", ("imgsz",)))
    version = ckpt.get("version")
    return {"task": "detect", "names": [names[i] for i in range(len(names))],
            "imgsz": -(-imgsz // 32) * 32,  # Ultralytics rounds up to the max stride (32)
            "ultralytics_version": version[:MAX_NAME] if isinstance(version, str) else None}


def load_yolo(path: Path):
    """Ultralytics opens the file; call only after `open_checked` and `detect_info` passed."""
    from ultralytics import YOLO

    try:
        return YOLO(str(path), task="detect")
    except Exception as e:  # noqa: BLE001  checked and safe, yet this Ultralytics can't build it
        raise rejected(Rejected(6, "unsupported_kind", (type(e).__name__,))) from e
