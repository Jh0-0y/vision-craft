"""Auto-labeling (`kind: autolabel`, ADR-011 decisions 4-7, 9).

Each model runs plain or sliced (`predict.plain`, `slicing.predict`: the same boxes as the
inference screen), model class numbers become dataset class names through the app's `map`
(numbers not in it are dropped), 2+ models are fused with wbf-v1 (`fuse.py`), then the final
`conf`, `per_class_max` and the image `max_det` cut. One JSON line per image goes to `out`
(flushed and fsynced after each batch); a stop keeps the lines already written.
One model: no fusion and no lowered score, so the boxes are `yolo predict`'s.
Message shapes: docs/heygent/engineering/vc-ai/ai-spec.md "autolabel".
"""

import json
import os
import time
from pathlib import Path

import numpy as np

import common
import fuse
import slicing
from job import JobFailed
from predict import plain

RULE = "autolabel-v1"
FLOOR = 0.05  # with 2+ models each runs at min(conf, FLOOR) so WBF can count agreeing models
KEYS = ("images", "out", "device", "models", "conf", "batch")


def bad(why: str) -> JobFailed:
    return JobFailed("bad_start", why)


def number(v, lo, hi) -> bool:
    return type(v) in (int, float) and lo <= v <= hi


def check_model(m, i: int) -> dict:
    if not isinstance(m, dict) or not isinstance(m.get("weights"), str) or not m["weights"]:
        raise bad(f"models[{i}].weights")
    if type(m.get("imgsz")) is not int or m["imgsz"] < 32 or m["imgsz"] % 32:
        raise bad(f"models[{i}].imgsz")
    if not number(m.get("iou"), 0, 1):
        raise bad(f"models[{i}].iou")
    if type(m.get("max_det")) is not int or not 1 <= m["max_det"] <= 1000:
        raise bad(f"models[{i}].max_det")
    mp = m.get("map")
    if not (isinstance(mp, dict) and mp and all(k.isdigit() and isinstance(v, str) and v.strip()
                                                 for k, v in mp.items())):
        raise bad(f"models[{i}].map")
    return {**m, "slice": slicing.options(m.get("slice"), m["imgsz"]), "map": {int(k): v for k, v in mp.items()}}


def check_start(start: dict) -> tuple[list[dict], list[dict], dict]:
    common.need(start, KEYS)
    models = start["models"]
    if not isinstance(models, list) or not models:
        raise bad("models")
    models = [check_model(m, i) for i, m in enumerate(models)]
    if not number(start["conf"], 0, 1):
        raise bad("conf")
    if type(start["batch"]) is not int or not 1 <= start["batch"] <= 256:
        raise bad("batch")
    f = start.get("fuse") or {"method": "wbf", "iou": 0.55, "weights": None}
    w = f.get("weights") if isinstance(f, dict) else None
    if (not isinstance(f, dict) or f.get("method") != "wbf" or not number(f.get("iou"), 0, 1)
            or not (w is None or (isinstance(w, list) and len(w) == len(models)
                                  and all(number(x, 1e-6, 1e6) for x in w)))):
        raise bad("fuse: method wbf, 0 <= iou <= 1, weights null or one positive number per model")
    pcm = start.get("per_class_max") or {}
    if not isinstance(pcm, dict) or not all(type(v) is int and v >= 1 for v in pcm.values()):
        raise bad("per_class_max")
    out = Path(start["out"])
    if out.exists() or not out.parent.is_dir():
        raise bad("out must be a new file in an existing folder")
    try:
        images = json.loads(Path(start["images"]).read_text(encoding="utf-8"))
    except (OSError, ValueError) as e:
        raise bad(f"images: {e}") from e
    if not isinstance(images, list) or not all(
            isinstance(x, dict) and type(x.get("id")) is int and isinstance(x.get("path"), str) for x in images):
        raise bad("images: [{id, path}]")
    return models, images, {**f, "weights": w or [1.0] * len(models), "per_class_max": pcm}


def cut(boxes: list, conf: float, per_class_max: dict, max_det: int) -> list:
    """[(class, xyxy, score)] -> score order, final conf, per-class cap, image cap."""
    seen: dict = {}
    out = []
    for c, xy, s in sorted(boxes, key=lambda b: -b[2]):
        if s < conf:
            break
        seen[c] = seen.get(c, 0) + 1
        if seen[c] <= per_class_max.get(c, max_det):
            out.append((c, xy, s))
    return out[:max_det]


def run(start: dict, emit, stop) -> dict:
    models, images, f = check_start(start)
    conf, batch, many = start["conf"], start["batch"], len(models) > 1
    floor = min(conf, FLOOR) if many else conf
    # Every model passes stages 0-6 before the first image (a bad .pt fails with nothing written).
    t_load = time.monotonic()
    opened = [common.open_model({"weights": m["weights"], "max_bytes": start["max_bytes"],
                                 "cleaned": m.get("cleaned")})[0] for m in models]
    load_secs = round(time.monotonic() - t_load, 4)
    can_give: dict = {}
    for m, w in zip(models, f["weights"]):
        for c in set(m["map"].values()):
            M, W = can_give.get(c, (0, 0.0))
            can_give[c] = (M + 1, W + w)
    max_det = max(m["max_det"] for m in models)
    per_model = [{"weights": m["weights"], "boxes": 0, "secs": 0.0} for m in models]
    done = total_boxes = errors = 0
    t0 = time.monotonic()
    try:
        with open(start["out"], "x", encoding="utf-8") as out:
            for b0 in range(0, len(images), batch):
                part = images[b0:b0 + batch]
                tb = time.monotonic()
                imgs, lines = {}, {}
                for x in part:
                    try:
                        imgs[x["id"]] = common.read_image(x["path"])
                    except JobFailed as e:  # one bad file does not end the whole job
                        lines[x["id"]] = {"id": x["id"], "error": e.fields.get("reason", "unreadable")}
                        errors += 1
                found = {k: [] for k in imgs}  # id -> per model (xyxy, score, names)
                ran = 0
                for i, (m, yolo) in enumerate(zip(models, opened)):
                    if stop.is_set():
                        break
                    tm = time.monotonic()
                    args = {"conf": floor, "iou": m["iou"], "max_det": m["max_det"], "device": start["device"],
                            **common.quiet(str(Path(start["out"]).parent), "autolabel")}
                    res = infer(yolo, imgs, m, args, stop)
                    if res is None:
                        break
                    for k, (xyxy, s, cls) in res.items():
                        keep = [j for j, c in enumerate(cls) if int(c) in m["map"]]
                        found[k].append((xyxy[keep], s[keep], [m["map"][int(cls[j])] for j in keep]))
                        per_model[i]["boxes"] += len(keep)
                    secs = time.monotonic() - tm
                    per_model[i]["secs"] = round(per_model[i]["secs"] + secs, 4)
                    emit({"type": "progress", "stage": "model", "model": i, "done": done, "total": len(images),
                          "batch_secs": round(secs, 4), "boxes": total_boxes})
                    ran += 1
                if ran < len(models):
                    break  # stopped mid-batch: dropped whole, an image is written with every model or not at all
                for k, img in imgs.items():
                    H, W = img.shape[:2]
                    if many:
                        boxes = fuse.wbf(found[k], f["weights"], can_give, f["iou"])
                    else:
                        ((xyxy, s, names),) = found[k]
                        boxes = list(zip(names, xyxy, s.tolist()))
                    kept = cut(boxes, conf, f["per_class_max"], max_det)
                    lines[k] = {"id": k, "boxes": [
                        {"cls": c, "xyxy": [float(np.clip(v, 0, lim)) for v, lim in zip(xy, (W, H, W, H))]}
                        for c, xy, _ in kept], "n": len(kept)}
                    total_boxes += len(kept)
                out.writelines(json.dumps(lines[x["id"]]) + "\n" for x in part)
                out.flush()
                os.fsync(out.fileno())
                done += len(part)
                emit({"type": "progress", "stage": "write", "done": done, "total": len(images),
                      "batch_secs": round(time.monotonic() - tb, 4), "boxes": total_boxes})
                if stop.is_set():
                    break  # a batch every model finished is kept; the next one is not started
    except JobFailed:
        raise
    except Exception as e:  # noqa: BLE001
        from train import failure

        if fl := failure(e):
            raise fl from e
        raise
    settings = {k: start.get(k) for k in ("conf", "batch", "per_class_max")}
    settings.update(models=[{k: m[k] for k in ("weights", "imgsz", "iou", "max_det", "slice")}
                            | {"map": {str(a): b for a, b in m["map"].items()}} for m in models],
                    fuse={"method": "wbf", "iou": f["iou"], "weights": f["weights"]} if many else None,
                    rule=RULE, fusion=fuse.RULE if many else None)
    return {"stopped": stop.is_set() and done < len(images), "done": done, "total": len(images),
            "boxes": total_boxes, "errors": errors, "per_model": per_model, "settings": settings,
            "timing": {"load_secs": load_secs, "run_secs": round(time.monotonic() - t0, 4)}}


def infer(yolo, imgs: dict, m: dict, args: dict, stop) -> dict | None:
    """id -> (xyxy, score, class number) for one model; None when stopped mid-way."""
    out = {}
    if m["slice"]:
        for k, img in imgs.items():
            r = slicing.predict(yolo, img, m["slice"], args, stop)
            if r is None:
                return None
            out[k] = r[:3]
        return out
    shapes: dict = {}  # one Ultralytics call per image shape (different shapes would be padded differently)
    for k, img in imgs.items():
        shapes.setdefault(img.shape, []).append(k)
    for ks in shapes.values():
        for k, r in zip(ks, plain(yolo, [imgs[k] for k in ks], m["imgsz"], args)):
            out[k] = r
    return out
