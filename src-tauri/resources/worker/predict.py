"""Image inference (`kind: predict-image`), plain or sliced (ADR-007, ADR-009).

Result: the model's class names + boxes in original image pixels (dev plan line 203).
Plain inference is Ultralytics predict on the pixels `yolo predict` would read.
"""

import time

import common
import slicing
from job import JobFailed

KEYS = ("weights", "image", "out", "imgsz", "conf", "iou", "max_det", "device")


def plain(yolo, imgs: list, imgsz: int, args: dict) -> list:
    """Plain inference, one Ultralytics call: [(xyxy, conf, cls)] per image. Images of different
    shapes in one call are padded to a square (Ultralytics LetterBox), so callers pass one shape."""
    res = yolo.predict(imgs, imgsz=imgsz, batch=len(imgs), verbose=False, **args)
    return [(r.boxes.xyxy.cpu().numpy(), r.boxes.conf.cpu().numpy(), r.boxes.cls.cpu().numpy()) for r in res]


def run(start: dict, emit, stop) -> dict:
    common.need(start, KEYS)
    common.numbers(start, ints=("imgsz", "max_det"), floats=("conf", "iou"))
    opt = slicing.options(start.get("slice"), start["imgsz"])
    yolo, info, load_secs = common.open_model(start)
    img = common.read_image(start["image"])
    args = {"conf": start["conf"], "iou": start["iou"], "max_det": start["max_det"], "device": start["device"],
            **common.quiet(start["out"], "predict")}
    t0 = time.monotonic()
    try:
        if opt:
            out = slicing.predict(yolo, img, opt, args, stop, emit)
            if out is None:
                return {"stopped": True, "cleaned": True}
            xyxy, conf, cls, n = out
        else:
            ((xyxy, conf, cls),) = plain(yolo, [img], start["imgsz"], args)
            n = 1
    except JobFailed:
        raise
    except Exception as e:  # noqa: BLE001
        from train import failure

        if f := failure(e):
            raise f from e
        raise
    H, W = img.shape[:2]
    return {
        "stopped": False, "cleaned": True, "width": W, "height": H, "names": info["names"],
        "boxes": [{"cls": int(c), "conf": float(s), "xyxy": [float(v) for v in xy]}
                  for xy, s, c in zip(xyxy, conf, cls)],
        "settings": {"imgsz": start["imgsz"], "conf": start["conf"], "iou": start["iou"],
                     "max_det": start["max_det"], "slice": opt},
        "tiles": n,
        "timing": {"load_secs": load_secs, "run_secs": round(time.monotonic() - t0, 4)},
    }
