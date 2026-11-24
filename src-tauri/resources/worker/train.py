"""Training job (`kind: train`): a new run or `resume` (ADR-002 decision 8-6, ADR-003, ADR-008).

Message shapes: docs/heygent/engineering/vc-desktop/plans/2026-11-19-p4-training.md "주고받는 모양".
Every .pt goes through stages 0-6 before Ultralytics sees its path. Stop is an exception
raised from the batch callbacks (ADR-003), so a stopped epoch is never saved half-done.
"""

import os
import shutil
import time
from pathlib import Path

from job import JobFailed
from safeload import finish
from safeload.opener import open_checked

# Ultralytics name -> message name. YOLO26 has l1_loss where yolo11/yolov8 have dfl_loss.
METRICS = {
    "train/box_loss": "box_loss",
    "train/cls_loss": "cls_loss",
    "train/dfl_loss": "dfl_loss",
    "train/l1_loss": "l1_loss",
    "metrics/precision(B)": "precision",
    "metrics/recall(B)": "recall",
    "metrics/mAP50(B)": "mAP50",
    "metrics/mAP50-95(B)": "mAP50-95",
}
NEW_KEYS = ("data", "project", "name", "weights", "epochs", "imgsz", "batch", "seed", "device")
RESUME_KEYS = ("data", "project", "name", "weights", "device")
# Resume may override these (Ultralytics 8.4.215 check_resume); any other path-type arg must be empty.
OVERRIDDEN = {"data", "save_dir", "distill_model"}
# Advanced settings a new run may change (vc-ai v2 design 3.1; defaults in Ultralytics cfg/default.yaml).
# name -> (type, low, high). The app checks first; this is the second wall. Never sent on resume:
# Ultralytics reuses the checkpoint's args there.
ADVANCED = {
    "patience": (int, 0, None), "workers": (int, 0, 16), "lr0": (float, 0, 1), "lrf": (float, 0, 1),
    "cos_lr": (bool, None, None), "close_mosaic": (int, 0, None), "fliplr": (float, 0, 1),
    "flipud": (float, 0, 1), "degrees": (float, 0, 180), "scale": (float, 0, 1), "mosaic": (float, 0, 1),
    "mixup": (float, 0, 1), "optimizer": (str, None, None),
}
OPTIMIZERS = ("auto", "SGD", "AdamW", "Adam", "MuSGD")
LINE_BUDGET = 900_000  # per_class beyond this is dropped (protocol line limit 1 MiB)


def advanced_problems(adv, epochs) -> list[str]:
    if not isinstance(adv, dict):
        return ["advanced"]
    bad = []
    for k, v in adv.items():
        t, lo, hi = ADVANCED.get(k, (None, None, None))
        if t is None:
            ok = False
        elif t is bool:
            ok = type(v) is bool
        elif t is str:
            ok = v in OPTIMIZERS
        elif t is int:
            ok = type(v) is int and v >= lo and (hi is None or v <= hi)
        else:
            ok = type(v) in (int, float) and lo <= v <= hi and not (k == "lr0" and v == 0)
        if k == "close_mosaic" and ok and type(epochs) is int:
            ok = v <= epochs
        if not ok:
            bad.append(f"advanced.{k}")
    return bad


def per_class(tr) -> list[dict] | None:
    """Per-class p, r, AP50, AP of the last validation, by `ap_class_index` (classes absent from
    val are left out). None when this trainer kept no validator metrics."""
    m = getattr(getattr(tr, "validator", None), "metrics", None)
    if m is None or not hasattr(m, "ap_class_index"):
        return None
    names, nt = m.names, getattr(m, "nt_per_class", None)
    out = []
    for i, c in enumerate(m.ap_class_index):
        p, r, ap50, ap = m.class_result(i)
        out.append({"cls": int(c), "name": names.get(int(c), str(c)) if isinstance(names, dict) else str(c),
                    "p": float(p), "r": float(r), "ap50": float(ap50), "ap": float(ap),
                    "instances": int(nt[int(c)]) if nt is not None else None})
    return out


def with_classes(msg: dict, tr) -> dict:
    pc = per_class(tr)
    if pc is not None:
        msg["per_class"] = pc
        import json

        if len(json.dumps(msg)) > LINE_BUDGET:
            del msg["per_class"]
            msg["per_class_truncated"] = True
    return msg


class Stopped(Exception):
    """Raised from our own callbacks when the app asked to stop."""


def resume_problem(ckpt: dict, installed: str) -> str | None:
    """Why this checkpoint can't be resumed, as the `cannot_resume` reason, or None."""
    if ckpt.get("version") != installed:
        return "version_mismatch"
    epoch = ckpt.get("epoch")
    if not isinstance(epoch, int) or epoch < 0 or ckpt.get("optimizer") is None:
        return "not_resumable"
    args = dict(ckpt.get("train_args") or {})
    if epoch + 1 >= int(args.get("epochs") or 0):
        return "finished"
    if any(args.get(k) is not None for k in finish.PATH_KEYS if k not in OVERRIDDEN):
        return "path_args"
    if isinstance(args.get("pretrained"), str):
        return "path_args"
    return None


def copy_atomic(src: Path, dst: Path) -> None:
    tmp = dst.with_name(dst.name + ".tmp")
    shutil.copyfile(src, tmp)
    os.replace(tmp, dst)


def failure(e: BaseException) -> JobFailed | None:
    """Expected failures from inside Ultralytics, by kind."""
    import torch

    text = str(e).lower()
    if isinstance(e, getattr(torch, "OutOfMemoryError", ())) or "out of memory" in text:
        return JobFailed("out_of_memory", str(e)[:500])
    try:
        import cv2

        if isinstance(e, cv2.error):
            return JobFailed("data_error", str(e)[:500])
    except ImportError:
        pass
    if isinstance(e, FileNotFoundError) or "dataset" in text:
        return JobFailed("data_error", str(e)[:500])
    return None


def run(start: dict, emit, stop) -> dict:
    resume = start.get("resume") is True
    missing = [k for k in (RESUME_KEYS if resume else NEW_KEYS) if start.get(k) in (None, "")]
    if missing:
        raise JobFailed("bad_start", ", ".join(missing))
    adv = start.get("advanced")
    if adv is not None:
        bad = ["advanced (not on resume)"] if resume else advanced_problems(adv, start.get("epochs"))
        if bad:
            raise JobFailed("bad_start", ", ".join(bad))
    max_bytes = start["max_bytes"]
    weights = Path(start["weights"])
    save_dir = Path(start["project"]) / start["name"]
    wdir = save_dir / "weights"
    last, best, keep = wdir / "last.pt", wdir / "best.pt", wdir / "checkpoint.pt"

    # Stages 0-6 on the weights_only dict before Ultralytics opens the file (S12: its
    # load_checkpoint calls `.float()`, which would run a shadowed `_apply` before stage 6).
    ckpt = open_checked(weights, max_bytes, start.get("cleaned") is not False)
    import ultralytics

    if resume and (why := resume_problem(ckpt, ultralytics.__version__)):
        raise JobFailed("cannot_resume", why, reason=why)
    done0 = ckpt["epoch"] + 1 if resume else 0  # epochs already in the checkpoint
    del ckpt

    def scrub_left(paths) -> None:
        for p in paths:
            if p.exists() and (r := finish.scrub(p, max_bytes)):
                raise RuntimeError(f"scrub {p.name}: {r}")

    if stop.is_set():  # stopped before any epoch: no epoch to name; scrub what an earlier run left
        scrub_left((last, best, keep))
        return result(save_dir, done0, None, stopped=True, final=None)

    s = {"epoch": 0, "epochs": 0, "done": done0, "batch": 0, "t": time.monotonic(),
         "armed": False, "final": False, "saved": False, "final_eval": None}

    def batch_end(stage: str, batches: int) -> None:
        if stop.is_set():
            raise Stopped
        now = time.monotonic()
        s["batch"] += 1
        emit({"type": "progress", "stage": stage, "epoch": s["epoch"], "epochs": s["epochs"],
              "batch": s["batch"], "batches": batches, "batch_secs": round(now - s["t"], 4)})
        s["t"] = now

    def on_train_epoch_start(tr):
        s.update(epoch=tr.epoch + 1, epochs=tr.epochs, batch=0, t=time.monotonic(), saved=False)

    def on_train_batch_end(tr):
        batch_end("train", len(tr.train_loader))

    def on_val_start(v):
        s.update(batch=0, t=time.monotonic())

    def on_val_batch_end(v):
        batch_end("val", len(v.dataloader))

    def on_train_epoch_end(tr):
        s["armed"] = True

    def on_model_save(tr):
        copy_atomic(last, keep)  # a whole copy survives a kill while last.pt is being rewritten
        s["saved"] = True

    def on_fit_epoch_end(tr):
        # final_eval calls this once more with epoch+1 and no train epoch before it: not an epoch,
        # its best.pt scores go to done.result.final.
        if not s["armed"]:
            s["final_eval"] = with_classes(
                {"metrics": {METRICS[k]: float(v) for k, v in (tr.metrics or {}).items() if k in METRICS}}, tr)
            return
        s["armed"] = False
        s["done"] = tr.epoch + 1
        values = {**tr.label_loss_items(tr.tloss, prefix="train"), **(tr.metrics or {})}
        emit(with_classes({
            "type": "progress", "epoch_end": s["done"], "checkpoint": str(keep) if s["saved"] else None,
            "metrics": {METRICS[k]: float(v) for k, v in values.items() if k in METRICS},
            "lr": {k.split("/")[-1]: float(v) for k, v in (getattr(tr, "lr", None) or {}).items()}}, tr))
        if tr.stop:
            s["final"] = True  # the loop ends; what follows is strip_optimizer and the final val

    model = ultralytics.YOLO(str(weights))
    for fn in (on_train_epoch_start, on_train_batch_end, on_val_start, on_val_batch_end,
               on_train_epoch_end, on_model_save, on_fit_epoch_end):
        model.add_callback(fn.__name__, fn)
    kwargs = {"data": start["data"], "device": start["device"], "distill_model": None}
    if resume:
        kwargs.update(resume=str(weights), save_dir=str(save_dir))
    else:
        kwargs.update(project=start["project"], name=start["name"], exist_ok=True,
                      epochs=start["epochs"], imgsz=start["imgsz"], batch=start["batch"], seed=start["seed"],
                      **(adv or {}))
    stopped = False
    try:
        model.train(**kwargs)
    except Stopped:
        stopped = not s["final"]  # a stop during the final val: training already finished
    except JobFailed:
        raise
    except Exception as e:  # noqa: BLE001
        if f := failure(e):
            raise f from e
        raise
    if Path(model.trainer.save_dir).resolve() != save_dir.resolve():
        raise RuntimeError(f"Ultralytics wrote to {model.trainer.save_dir}, not {save_dir}")

    if stopped:
        scrub_left((last, best, keep))
        return result(save_dir, s["done"], s["epoch"], stopped=True, final=None)
    for p in (last, best):
        if p.exists() and not finish.verify_final(p):
            raise RuntimeError(f"{p.name} was not finalized (epoch != -1 or optimizer kept)")
        if p.exists() and (r := finish.scrub(p, max_bytes)):
            raise RuntimeError(f"scrub {p.name}: {r}")
    keep.unlink(missing_ok=True)  # nothing left to resume; it holds the optimizer
    return result(save_dir, s["done"], None, stopped=False, final=s["final_eval"])


PLOTS = ("*.png", "*.jpg")


def result(save_dir: Path, done: int, stopped_at: int | None, *, stopped: bool, final) -> dict:
    """`done.result`. Every .pt named here has been scrubbed, hence `cleaned`. `files`: the plots
    Ultralytics left right under the run folder (curves and confusion matrices only after the
    final validation), relative to it."""
    exists = lambda p: str(p) if p.exists() else None  # noqa: E731
    files = sorted({p.name for g in PLOTS for p in save_dir.glob(g) if p.is_file()}) if save_dir.is_dir() else []
    return {
        "epochs_done": done,
        "stopped_at_epoch": stopped_at,
        "last": exists(save_dir / "weights" / "last.pt"),
        "best": exists(save_dir / "weights" / "best.pt"),
        "args_yaml": exists(save_dir / "args.yaml"),
        "stopped": stopped,
        "cleaned": True,
        "final": final,
        "files": files,
        "results_csv": exists(save_dir / "results.csv"),
    }
