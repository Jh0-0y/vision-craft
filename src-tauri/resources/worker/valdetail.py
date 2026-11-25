"""Validation details added to `val`'s result (A1): AP75, TP/FP/FN, COCO size AP, curves, confusion
matrix, wrong images. Same shape for plain and sliced val. Shapes: ai-spec.md "val 상세".

Inputs are one record per image in original-image pixels:
(file, gt xyxy (M,4), gt cls (M,), pred xyxy (N,4), pred conf (N,), pred cls (N,)).
The scores themselves (mAP etc.) stay Ultralytics'; this only reads its curves and adds counts.
"""

import json
from pathlib import Path

import numpy as np

CM_CONF, CM_IOU = 0.25, 0.45  # Ultralytics ConfusionMatrix defaults for detect
SIZES = (("small", 0, 32 ** 2), ("medium", 32 ** 2, 96 ** 2), ("large", 96 ** 2, float("inf")))  # COCO areas
POINTS = np.round(np.linspace(0, 999, 101)).astype(int)  # 101 of Ultralytics' 1000 curve points
WRONG_IMAGES, WRONG_BOXES = 50, 100
LIMIT = 900_000  # bytes of the result line; job::MAX_LINE is 1 MiB


def box_iou(a: np.ndarray, b: np.ndarray) -> np.ndarray:
    """(M,4) x (N,4) xyxy -> (M,N) IoU."""
    if not len(a) or not len(b):
        return np.zeros((len(a), len(b)))
    lt = np.maximum(a[:, None, :2], b[None, :, :2])
    rb = np.minimum(a[:, None, 2:], b[None, :, 2:])
    inter = np.clip(rb - lt, 0, None).prod(2)
    area = lambda x: (x[:, 2] - x[:, 0]) * (x[:, 3] - x[:, 1])  # noqa: E731
    den = area(a)[:, None] + area(b)[None, :] - inter
    return np.divide(inter, den, out=np.zeros_like(inter), where=den > 0)


def pairs(gt: np.ndarray, pred: np.ndarray) -> list[tuple[int, int]]:
    """Class-agnostic (gt, pred) pairs with IoU > CM_IOU, as Ultralytics ConfusionMatrix.process_batch:
    by IoU, each prediction once, then each label once."""
    iou = box_iou(gt, pred)
    g, p = np.nonzero(iou > CM_IOU)
    if not len(g):
        return []
    m = np.stack([g, p, iou[g, p]], 1)
    m = m[m[:, 2].argsort()[::-1]]
    m = m[np.unique(m[:, 1], return_index=True)[1]]
    m = m[m[:, 2].argsort()[::-1]]
    m = m[np.unique(m[:, 0], return_index=True)[1]]
    return [(int(a), int(b)) for a, b, _ in m]


def judge(records: list, nc: int):
    """Confusion matrix [gt][pred] (last = background) and the wrong images."""
    M = np.zeros((nc + 1, nc + 1), dtype=np.int64)
    wrong = []
    for file, gb, gc, pb, pc_conf, pc in records:
        keep = pc_conf >= CM_CONF
        pb, pc = pb[keep], pc[keep]
        got = pairs(gb, pb)
        mg, mp = {g for g, _ in got}, {p for _, p in got}
        boxes, fp, fn = [], 0, 0
        for g, p in got:
            M[int(gc[g]), int(pc[p])] += 1
            if gc[g] != pc[p]:
                fp, fn = fp + 1, fn + 1
                boxes.append({"kind": "wrong_class", "cls": int(pc[p]), "xyxy": xy(pb[p]),
                              "true_cls": int(gc[g]), "true_xyxy": xy(gb[g])})
        for p in sorted(set(range(len(pb))) - mp):
            M[nc, int(pc[p])] += 1
            fp += 1
            boxes.append({"kind": "fp", "cls": int(pc[p]), "xyxy": xy(pb[p])})
        for g in sorted(set(range(len(gb))) - mg):
            M[int(gc[g]), nc] += 1
            fn += 1
            boxes.append({"kind": "fn", "cls": int(gc[g]), "xyxy": xy(gb[g])})
        if fp or fn:
            wrong.append({"file": str(file), "name": Path(file).name, "fp": fp, "fn": fn, "boxes": boxes[:WRONG_BOXES]})
    wrong.sort(key=lambda w: (-(w["fp"] + w["fn"]), w["name"]))
    return M, wrong


def xy(b) -> list[float]:
    return [round(float(v), 2) for v in b]


def size_ap(records: list) -> dict:
    """COCO-style AP50-95 per area range, approximated: GT outside the range are left out, and
    predictions outside the range that match no GT in it are left out (pycocotools ignores both)."""
    import torch
    from types import SimpleNamespace

    from ultralytics.engine.validator import BaseValidator
    from ultralytics.utils.metrics import ap_per_class

    me = SimpleNamespace(iouv=torch.linspace(0.5, 0.95, 10))
    out = {}
    for name, lo, hi in SIZES:
        tps, confs, pcls, tcls = [], [], [], []
        for _, gb, gc, pb, conf, pc in records:
            ga = (gb[:, 2] - gb[:, 0]) * (gb[:, 3] - gb[:, 1])
            gin = (ga >= lo) & (ga < hi)
            o = np.argsort(-conf, kind="stable")
            pb, conf, pc = pb[o], conf[o], pc[o]
            if gin.any() and len(pb):
                tp = BaseValidator.match_predictions(me, torch.as_tensor(pc), torch.as_tensor(gc[gin]),
                                                     torch.as_tensor(box_iou(gb[gin], pb))).numpy()
            else:
                tp = np.zeros((len(pb), 10), dtype=bool)
            pa = (pb[:, 2] - pb[:, 0]) * (pb[:, 3] - pb[:, 1])
            k = tp[:, 0] | ((pa >= lo) & (pa < hi))
            tps.append(tp[k]), confs.append(conf[k]), pcls.append(pc[k]), tcls.append(gc[gin])
        n = int(sum(len(t) for t in tcls))
        if not n:
            out[name] = {"mAP50-95": None, "instances": 0}
            continue
        tp, conf = np.concatenate(tps), np.concatenate(confs)
        ap = ap_per_class(tp, conf, np.concatenate(pcls), np.concatenate(tcls))[5] if len(tp) else np.zeros((1, 10))
        out[name] = {"mAP50-95": float(ap.mean()), "instances": n}
    return out


def curves(box) -> dict:
    def mean(a) -> list[float]:
        a = np.asarray(a)
        row = a.mean(0) if a.ndim == 2 and len(a) else np.zeros(1000)
        return [round(float(v), 4) for v in row[POINTS]]

    def one(a) -> list[float]:
        return [round(float(v), 4) for v in np.asarray(a)[POINTS]]

    px = np.asarray(box.px) if len(box.px) else np.linspace(0, 1, 1000)
    per = [{"cls": int(c), "precision": one(box.p_curve[i]), "recall": one(box.r_curve[i]),
            "f1": one(box.f1_curve[i]), "pr_precision": one(box.prec_values[i])}
           for i, c in enumerate(box.ap_class_index)] if len(box.p_curve) else []
    x = [round(float(v), 4) for v in px[POINTS]]
    return {"conf": x, "precision": mean(box.p_curve), "recall": mean(box.r_curve), "f1": mean(box.f1_curve),
            "pr": {"recall": x, "precision": mean(box.prec_values)}, "per_class": per}


def detail(result: dict, metrics, records: list, names: list[str], ms: float, params: int) -> dict:
    """Adds the details to `summary()`'s dict (in place) and returns it, kept under LIMIT bytes."""
    box, nc = metrics.box, len(names)
    result["metrics"]["mAP75"] = float(box.map75)
    M, wrong = judge(records, nc)
    for i, row in enumerate(result["per_class"]):
        c = row["cls"]
        row["mAP75"] = float(box.all_ap[i, 5])
        row["tp"] = int(M[c, c])
        row["fp"] = int(M[:, c].sum() - M[c, c])
        row["fn"] = int(M[c, :].sum() - M[c, c])
    result.update(
        size_ap=size_ap(records), ms_per_image=round(float(ms), 3), params=int(params), curves=curves(box),
        confusion={"conf": CM_CONF, "iou": CM_IOU, "labels": [*names, "background"], "matrix": M.tolist()},
        wrong_images=wrong[:WRONG_IMAGES], wrong_images_total=len(wrong))
    return fit(result)


def fit(result: dict) -> dict:
    """Too big for one protocol line: drop per-class curves, then the matrix, then wrong-image boxes."""
    steps = (lambda r: r["curves"].update(per_class=None), lambda r: r["confusion"].update(matrix=None),
             lambda r: [w.update(boxes=[]) for w in r["wrong_images"]])
    for step in steps:
        if len(json.dumps(result)) <= LIMIT:
            break
        step(result)
    return result
