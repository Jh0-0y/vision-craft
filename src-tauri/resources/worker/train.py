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
from safeload.check import check_checkpoint
from safeload.loaded import check_loaded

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


class Stopped(Exception):
    """Raised from our own callbacks when the app asked to stop."""


def rejected(r) -> JobFailed:
    return JobFailed("checkpoint_rejected", f"stage {r.stage}: {r.reason}", stage=r.stage, reason=r.reason, names=list(r.names))


def open_checked(path: Path, max_bytes: int, cleaned: bool) -> dict:
    """Stages 0-6 on `path`; an uncleaned file (left by a killed worker) is scrubbed first."""
    if not cleaned and (r := finish.scrub(path, max_bytes)):
        raise rejected(r)
    if r := check_checkpoint(path, max_bytes=max_bytes):
        raise rejected(r)
    import torch

    ckpt = torch.load(path, map_location="cpu", weights_only=True)
    if r := check_loaded(ckpt):
        raise rejected(r)
    return ckpt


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
        return result(save_dir, done0, None, stopped=True)

    s = {"epoch": 0, "epochs": 0, "done": done0, "batch": 0, "t": time.monotonic(),
         "armed": False, "final": False, "saved": False}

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
        # final_eval calls this once more with epoch+1 and no train epoch before it: not an epoch.
        if not s["armed"]:
            return
        s["armed"] = False
        s["done"] = tr.epoch + 1
        values = {**tr.label_loss_items(tr.tloss, prefix="train"), **(tr.metrics or {})}
        emit({"type": "progress", "epoch_end": s["done"],
              "checkpoint": str(keep) if s["saved"] else None,
              "metrics": {METRICS[k]: float(v) for k, v in values.items() if k in METRICS}})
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
                      epochs=start["epochs"], imgsz=start["imgsz"], batch=start["batch"], seed=start["seed"])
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
        return result(save_dir, s["done"], s["epoch"], stopped=True)
    for p in (last, best):
        if p.exists() and not finish.verify_final(p):
            raise RuntimeError(f"{p.name} was not finalized (epoch != -1 or optimizer kept)")
        if p.exists() and (r := finish.scrub(p, max_bytes)):
            raise RuntimeError(f"scrub {p.name}: {r}")
    keep.unlink(missing_ok=True)  # nothing left to resume; it holds the optimizer
    return result(save_dir, s["done"], None, stopped=False)


def result(save_dir: Path, done: int, stopped_at: int | None, *, stopped: bool) -> dict:
    """`done.result`. Every .pt named here has been scrubbed, hence `cleaned`."""
    exists = lambda p: str(p) if p.exists() else None  # noqa: E731
    return {
        "epochs_done": done,
        "stopped_at_epoch": stopped_at,
        "last": exists(save_dir / "weights" / "last.pt"),
        "best": exists(save_dir / "weights" / "best.pt"),
        "args_yaml": exists(save_dir / "args.yaml"),
        "stopped": stopped,
        "cleaned": True,
    }
