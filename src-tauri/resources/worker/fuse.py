"""wbf-v1: weighted boxes fusion between models (ADR-011 decision 5), written here instead of a
dependency. Standard WBF (Solovyev et al.), as `ensemble_boxes.weighted_boxes_fusion(conf_type="avg")`:
- per class, boxes of all models in score order (score = model score x model weight);
- a box joins the fused box of its class it overlaps most, if that IoU > `iou`, else starts one;
- a fused box is the score-weighted mean of its boxes, its score the mean score;
- at the end the score is multiplied by min(boxes in it, M) / W, M and W = the number and the
  summed weights of the models that can give this class (ensemble_boxes counts every model; a
  class only one model knows would otherwise always lose).
Coordinates are pixels; IoU and the means do not change when x and y are scaled, so this matches
ensemble_boxes on normalized boxes. Only used for 2+ models: one model's boxes are kept as is.
"""

import numpy as np

RULE = "wbf-v1"


def iou(box: np.ndarray, others: np.ndarray) -> np.ndarray:
    w = np.clip(np.minimum(box[2], others[:, 2]) - np.maximum(box[0], others[:, 0]), 0, None)
    h = np.clip(np.minimum(box[3], others[:, 3]) - np.maximum(box[1], others[:, 1]), 0, None)
    inter = w * h
    den = (box[2] - box[0]) * (box[3] - box[1]) + (others[:, 2] - others[:, 0]) * (others[:, 3] - others[:, 1]) - inter
    return np.divide(inter, den, out=np.zeros_like(inter), where=den > 0)


def wbf(per_model: list[tuple[np.ndarray, np.ndarray, list]], weights: list[float], can_give: dict, thr: float):
    """per_model: [(xyxy (N,4), score (N,), class names [N])]; can_give: class -> (M, W).
    Returns [(class, xyxy (4,), score)] in no particular order."""
    out = []
    rows = [(c, s * w, xy) for (xyxy, score, cls), w in zip(per_model, weights)
            for xy, s, c in zip(np.asarray(xyxy, dtype=np.float64), score, cls)]
    for c in sorted({r[0] for r in rows}):
        mine = sorted((r for r in rows if r[0] == c), key=lambda r: -r[1])  # stable: model order on ties
        fused: list[np.ndarray] = []  # current fused boxes
        members: list[list[tuple[float, np.ndarray]]] = []
        for _, s, xy in mine:
            k = -1
            if fused:
                o = iou(xy, np.asarray(fused))
                if o.max() > thr:
                    k = int(o.argmax())
            if k < 0:
                fused.append(xy.copy())
                members.append([(s, xy)])
                continue
            members[k].append((s, xy))
            ss = np.array([m[0] for m in members[k]])
            fused[k] = (ss[:, None] * np.array([m[1] for m in members[k]])).sum(0) / ss.sum()
        M, W = can_give[c]
        for box, m in zip(fused, members):
            out.append((c, box, float(np.mean([x[0] for x in m]) * min(len(m), M) / W)))
    return out
