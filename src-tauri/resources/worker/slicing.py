"""Slice inference (ADR-007, ADR-009): tiling-v1 positions, Ultralytics on each tile, merge-v1.

Rule document: docs/heygent/engineering/vc-ai/outputs/2026-11-23-merge-v1.md.
merge-v1 compares boxes from *different* tiles only, so a single tile is plain inference
(ADR-007 decision 6). Coordinates are never changed, boxes are only dropped.
merge-v2 = merge-v1 with `edge_margin` (px): a box within that distance of an inner tile side
(not the image border) is "cut", and per class uncut boxes are looked at before cut ones, so a
cut piece never removes the whole box from the neighbouring tile (ai-spec.md "Edge Margin").
"""

import time

import numpy as np

from job import JobFailed

RULE = "merge-v1"
RULE_EDGE = "merge-v2"
EDGE_MAX = 64
TILING = "tiling-v1"
MATCHES = ("iou", "ios")
CHUNK = 8  # tiles per predict call


def axis(L: int, T: int, S: int) -> tuple[list[int], int]:
    if L <= T:
        return [0], L
    n = (L - T + S - 1) // S + 1
    return [i * S for i in range(n - 1)] + [L - T], T


def tiles(W: int, H: int, T: int, S: int) -> list[tuple[int, int, int, int]]:
    """tiling-v1 section 3 (same code as tests/worker/test_tiling_rule.py, both checked by its tables)."""
    if W < 1 or H < 1 or not 1 <= S <= T or T % 32:
        raise ValueError((W, H, T, S))
    xs, tw = axis(W, T, S)
    ys, th = axis(H, T, S)
    return [(x, y, tw, th) for y in ys for x in xs]


def default_stride(T: int) -> int:
    return (T * 4 // 5) // 32 * 32


def options(s, imgsz: int) -> dict | None:
    """The start message's `slice` (null or {tile, stride, match, threshold, edge_margin?}), checked.
    The tile is the model's input size (ADR-007 decision 3), so it must equal `imgsz`."""
    if s is None:
        return None
    ok = (isinstance(s, dict) and type(s.get("tile")) is int and type(s.get("stride")) is int
          and s["tile"] >= 32 and s["tile"] % 32 == 0 and 1 <= s["stride"] <= s["tile"]
          and s.get("match") in MATCHES and type(s.get("threshold")) in (int, float)
          and 0.1 <= s["threshold"] <= 0.9 and s["tile"] == imgsz)
    edge = s.get("edge_margin") if isinstance(s, dict) else None
    if not ok or not (edge is None or (type(edge) is int and 0 <= edge <= EDGE_MAX)):
        raise JobFailed("bad_start", "slice: tile = imgsz (multiple of 32), 1 <= stride <= tile, match iou|ios, "
                                     f"0.1 <= threshold <= 0.9, edge_margin null or 0..{EDGE_MAX}")
    out = {"rule": RULE, "tiling": TILING, "tile": s["tile"], "stride": s["stride"],
           "match": s["match"], "threshold": float(s["threshold"])}
    return out if edge is None else {**out, "rule": RULE_EDGE, "edge_margin": edge}


def overlap(box: np.ndarray, others: np.ndarray, match: str) -> np.ndarray:
    """IoU, or IoS (intersection over the smaller area), of one xyxy box against many."""
    w = np.clip(np.minimum(box[2], others[:, 2]) - np.maximum(box[0], others[:, 0]), 0, None)
    h = np.clip(np.minimum(box[3], others[:, 3]) - np.maximum(box[1], others[:, 1]), 0, None)
    inter = w * h
    a = (box[2] - box[0]) * (box[3] - box[1])
    b = (others[:, 2] - others[:, 0]) * (others[:, 3] - others[:, 1])
    den = np.minimum(a, b) if match == "ios" else a + b - inter
    return np.divide(inter, den, out=np.zeros_like(inter), where=den > 0)


def merge(xyxy, conf, cls, tile, match: str, threshold: float, max_det: int, cut=None) -> np.ndarray:
    """merge-v1 (cut None) / merge-v2. Indices kept, highest score first. Per class, in score order
    (merge-v2: uncut boxes first, then cut ones, each in score order), a box is dropped when it
    overlaps (>= threshold) a kept box of the same class from another tile."""
    xyxy, conf, cls, tile = map(np.asarray, (xyxy, conf, cls, tile))
    order = np.argsort(-conf, kind="stable")  # ties keep the tiles' own order
    if cut is not None:
        order = order[np.argsort(np.asarray(cut, dtype=bool)[order], kind="stable")]
    kept: list[int] = []
    for c in np.unique(cls):
        ks: list[int] = []
        for i in order[cls[order] == c]:
            if ks:
                k = np.asarray(ks)
                other = tile[k] != tile[i]
                if other.any() and (overlap(xyxy[i], xyxy[k[other]], match) >= threshold).any():
                    continue
            ks.append(i)
        kept += ks
    # score order over all classes, ties in input order, then max_det on the whole image
    return np.asarray(sorted(kept, key=lambda i: (-conf[i], i)), dtype=int)[:max_det]


def edge_cut(b: np.ndarray, x: int, y: int, w: int, h: int, W: int, H: int, m: int) -> np.ndarray:
    """Boxes (tile pixels) with a side within m px of a tile side that is not the image border."""
    return (((x > 0) & (b[:, 0] <= m)) | ((y > 0) & (b[:, 1] <= m))
            | ((x + w < W) & (b[:, 2] >= w - m)) | ((y + h < H) & (b[:, 3] >= h - m)))


def predict(yolo, img: np.ndarray, opt: dict, args: dict, stop, emit=None, predictor=None):
    """Slice inference on one BGR image. `args`: conf, iou, max_det, device.
    Returns (xyxy float64 (N,4) in image pixels, conf (N,), cls (N,) int, number of tiles)
    or None when stopped."""
    H, W = img.shape[:2]
    T = opt["tile"]
    spots = tiles(W, H, T, opt["stride"])
    edge = opt.get("edge_margin")
    boxes, confs, clss, tids, cuts = [], [], [], [], []
    for start in range(0, len(spots), CHUNK):
        if stop.is_set():
            return None
        t0 = time.monotonic()
        part = spots[start:start + CHUNK]
        crops = [img[y:y + h, x:x + w] for x, y, w, h in part]
        res = yolo.predict(crops, imgsz=T, batch=len(crops), verbose=False, predictor=predictor, **args)
        for k, ((x, y, w, h), r) in enumerate(zip(part, res)):
            b = r.boxes
            raw = b.xyxy.cpu().numpy().astype(np.float64)
            if edge is not None:
                cuts.append(edge_cut(raw, x, y, w, h, W, H, edge))
            xy = raw + np.array([x, y, x, y], dtype=np.float64)
            boxes.append(xy)
            confs.append(b.conf.cpu().numpy())
            clss.append(b.cls.cpu().numpy().astype(int))
            tids.append(np.full(len(xy), start + k))
        if emit:
            emit({"type": "progress", "stage": "slice", "done": start + len(part), "total": len(spots),
                  "batch_secs": round(time.monotonic() - t0, 4)})
    xyxy = np.concatenate(boxes) if boxes else np.zeros((0, 4))
    conf = np.concatenate(confs) if confs else np.zeros(0)
    cls = np.concatenate(clss) if clss else np.zeros(0, dtype=int)
    tid = np.concatenate(tids) if tids else np.zeros(0, dtype=int)
    cut = None if edge is None else (np.concatenate(cuts) if cuts else np.zeros(0, dtype=bool))
    keep = merge(xyxy, conf, cls, tid, opt["match"], opt["threshold"], args["max_det"], cut)
    return xyxy[keep], conf[keep], cls[keep], len(spots)
