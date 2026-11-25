"""Validation (`kind: val`): plain (= `yolo val`) or the slice score (ADR-007 decision 5, ADR-009).

Plain: Ultralytics val with every setting explicit and its defaults otherwise (rect=True).
Slice: Ultralytics' validator only reads the labels and computes the metrics; predictions come
from slicing.predict on original-size val images, compared with original-size labels.
"""

import time
from pathlib import Path
from types import SimpleNamespace

import numpy as np

import common
import slicing
import valdetail
from job import JobFailed

KEYS = ("weights", "data", "out", "imgsz", "batch", "conf", "iou", "max_det", "device")
METRICS = {"metrics/precision(B)": "precision", "metrics/recall(B)": "recall",
           "metrics/mAP50(B)": "mAP50", "metrics/mAP50-95(B)": "mAP50-95"}


class Stopped(Exception):
    pass


def dataset(path: str) -> dict:
    from ultralytics.data.utils import check_det_dataset

    try:
        return check_det_dataset(path, split="val")
    except Exception as e:  # noqa: BLE001  missing yaml, images or labels
        raise JobFailed("data_error", str(e)[:500], reason="dataset") from e


def summary(results: dict, m, seen: int) -> dict:
    """Overall and per-class numbers from a processed DetMetrics."""
    per = []
    for i, c in enumerate(m.ap_class_index):
        p, r, a50, a = m.class_result(i)
        per.append({"cls": int(c), "images": int(m.nt_per_image[c]), "instances": int(m.nt_per_class[c]),
                    "precision": float(p), "recall": float(r), "mAP50": float(a50), "mAP50-95": float(a)})
    return {"metrics": {METRICS[k]: float(v) for k, v in results.items() if k in METRICS},
            "per_class": per, "images": int(seen), "instances": int(m.nt_per_class.sum())}


def recorder(records: list):
    """Ultralytics' DetectionValidator that also keeps each image's boxes in original pixels."""
    from ultralytics.models.yolo.detect import DetectionValidator
    from ultralytics.utils import ops

    def px(b, pb):
        return (ops.scale_boxes(pb["imgsz"], b.clone(), pb["ori_shape"], pb["ratio_pad"]) if len(b) else b).cpu().numpy()

    class Recorder(DetectionValidator):
        def update_metrics(self, preds, batch):
            super().update_metrics(preds, batch)
            for si, pred in enumerate(preds):
                pb = self._prepare_batch(si, batch)
                records.append((pb["im_file"], px(pb["bboxes"], pb).reshape(-1, 4).astype(np.float64),
                                pb["cls"].cpu().numpy().astype(int).reshape(-1),
                                px(pred["bboxes"], pb).reshape(-1, 4).astype(np.float64),
                                pred["conf"].cpu().numpy().reshape(-1), pred["cls"].cpu().numpy().astype(int).reshape(-1)))

    return Recorder


def plain(yolo, start: dict, names: list[str], emit, stop) -> dict | None:
    s = {"t": 0.0, "batch": 0, "v": None}
    records: list = []

    def on_val_start(v):
        s.update(t=time.monotonic(), batch=0)

    def on_val_batch_end(v):
        if stop.is_set():
            raise Stopped
        now = time.monotonic()
        s["batch"] += 1
        emit({"type": "progress", "stage": "val", "batch": s["batch"], "batches": len(v.dataloader),
              "batch_secs": round(now - s["t"], 4)})
        s["t"] = now

    def on_val_end(v):
        s["v"] = v

    for fn in (on_val_start, on_val_batch_end, on_val_end):
        yolo.add_callback(fn.__name__, fn)
    try:
        m = yolo.val(validator=recorder(records), imgsz=start["imgsz"], batch=start["batch"], conf=start["conf"], iou=start["iou"],
                     max_det=start["max_det"], device=start["device"], split="val", plots=False,
                     save_json=False, save_txt=False, verbose=False,
                     **{**common.quiet(start["out"], "val"), "data": start["data"]})
    except Stopped:
        return None
    sp = s["v"].speed
    ms = sp["preprocess"] + sp["inference"] + sp["postprocess"]
    r = valdetail.detail(summary(m.results_dict, m, s["v"].seen), m, records, names, ms, params(yolo))
    return {**r, "max_det": s["v"].args.max_det}


def params(yolo) -> int:
    return sum(p.numel() for p in yolo.model.parameters())


def val_predictor():
    """Tiles get the validator's NMS (multi_label=True), not predict's, so one tile = `yolo val`."""
    from ultralytics.models.yolo.detect import DetectionPredictor
    from ultralytics.utils import nms

    class ValTilePredictor(DetectionPredictor):
        def postprocess(self, preds, img, orig_imgs, **kwargs):
            preds = nms.non_max_suppression(
                preds, self.args.conf, self.args.iou, multi_label=True, max_det=self.args.max_det,
                nc=0, end2end=getattr(self.model, "end2end", False))
            return self.construct_results(preds, img, orig_imgs, **kwargs)

        def construct_result(self, pred, img, orig_img, img_path):
            # Ultralytics' scale_boxes clips to the image; val compares unclipped boxes, so do its
            # arithmetic (ops.scale_boxes, ratio_pad=None) without the clip.
            (h1, w1), (h0, w0) = img.shape[2:], orig_img.shape[:2]
            gain = min(h1 / h0, w1 / w0)
            nh, nw = max(round(h0 * gain), 1), max(round(w0 * gain), 1)
            px, py = round((w1 - nw) / 2 - 0.1), round((h1 - nh) / 2 - 0.1)
            b = pred[:, :4]
            b[:, [0, 2]] = (b[:, [0, 2]] - px) / (nw / w0)
            b[:, [1, 3]] = (b[:, [1, 3]] - py) / (nh / h0)
            return Results(orig_img, path=img_path, names=self.model.names, boxes=pred[:, :6])

    from ultralytics.engine.results import Results

    return ValTilePredictor


def sliced(yolo, start: dict, opt: dict, names: list[str], emit, stop) -> dict | None:
    import numpy as np
    import torch
    from ultralytics.models.yolo.detect import DetectionValidator
    from ultralytics.utils import ops

    T, S = opt["tile"], opt["stride"]
    v = DetectionValidator(args=dict(
        task="detect", mode="val", data=start["data"], imgsz=T, batch=1, conf=start["conf"], iou=start["iou"],
        max_det=start["max_det"], device=start["device"], split="val", rect=False, plots=False,
        save_json=False, save_txt=False, verbose=False, project=start["out"], name="val", exist_ok=True))
    v.training = False
    v.data = dataset(start["data"])
    v.stride = int(max(yolo.model.stride.max(), 32))
    ds = v.build_dataset(v.data["val"], mode="val", batch=1)
    v.dataloader = SimpleNamespace(dataset=ds)
    v.init_metrics(SimpleNamespace(names=dict(enumerate(names)), end2end=False))  # may raise args.max_det like val
    args = {"conf": v.args.conf, "iou": v.args.iou, "max_det": v.args.max_det, "device": start["device"],
            **common.quiet(start["out"], "predict")}
    predictor = val_predictor()
    wide, records, secs = 0, [], 0.0
    for n, lb in enumerate(ds.labels, 1):
        t0 = time.monotonic()
        img = common.read_image(lb["im_file"])
        H, W = img.shape[:2]
        out = slicing.predict(yolo, img, opt, args, stop, predictor=predictor)
        if out is None:
            return None
        xyxy, conf, cls, _ = out
        gcls = torch.as_tensor(lb["cls"]).reshape(-1)
        gbox = ops.xywh2xyxy(torch.as_tensor(lb["bboxes"]).reshape(-1, 4)) * torch.tensor([W, H, W, H])
        if len(gbox):
            wide += int(((gbox[:, 2] - gbox[:, 0] > T - S) | (gbox[:, 3] - gbox[:, 1] > T - S)).sum())
        pred = {"bboxes": torch.as_tensor(xyxy, dtype=torch.float32), "cls": torch.as_tensor(cls, dtype=torch.float32)}
        v.metrics.update_stats({
            **v._process_batch(pred, {"bboxes": gbox.float(), "cls": gcls}),
            "target_cls": gcls.numpy(), "target_img": np.unique(gcls.numpy()),
            "conf": np.asarray(conf), "pred_cls": np.asarray(cls, dtype=float),
            "im_name": Path(lb["im_file"]).name,
        })
        v.seen = n
        records.append((lb["im_file"], gbox.numpy().astype(np.float64), gcls.numpy().astype(int),
                        np.asarray(xyxy, dtype=np.float64).reshape(-1, 4), np.asarray(conf), np.asarray(cls, dtype=int)))
        secs += time.monotonic() - t0
        emit({"type": "progress", "stage": "slice", "done": n, "total": len(ds.labels),
              "batch_secs": round(time.monotonic() - t0, 4)})
    results = v.get_stats()
    r = valdetail.detail(summary(results, v.metrics, v.seen), v.metrics, records, names,
                         secs * 1000 / max(v.seen, 1), params(yolo))
    return {**r, "wide_objects": wide, "max_det": v.args.max_det}


def run(start: dict, emit, stop) -> dict:
    common.need(start, KEYS)
    common.numbers(start, ints=("imgsz", "batch", "max_det"), floats=("conf", "iou"))
    opt = slicing.options(start.get("slice"), start["imgsz"])
    yolo, info, load_secs = common.open_model(start)
    data = dataset(start["data"])
    names = info["names"]
    if data["nc"] != len(names):
        raise JobFailed("class_mismatch", f"model {len(names)}, data {data['nc']}", model_nc=len(names), data_nc=data["nc"])
    t0 = time.monotonic()
    try:
        r = sliced(yolo, start, opt, names, emit, stop) if opt else plain(yolo, start, names, emit, stop)
    except JobFailed:
        raise
    except Exception as e:  # noqa: BLE001
        from train import failure

        if f := failure(e):
            raise f from e
        raise
    if r is None:
        return {"stopped": True, "cleaned": True}
    settings = {"imgsz": start["imgsz"], "batch": start["batch"], "conf": start["conf"], "iou": start["iou"],
                "max_det": r.pop("max_det", start["max_det"]), "split": "val", "slice": opt}
    data_names = [data["names"][i] for i in range(len(names))]
    return {"stopped": False, "cleaned": True, **r, "names": names, "data_names": data_names,
            "names_differ": data_names != names,
            "settings": settings, "timing": {"load_secs": load_secs, "run_secs": round(time.monotonic() - t0, 4)}}
