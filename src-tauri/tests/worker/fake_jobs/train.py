"""Stand-in for the real `train.py` (vc-ai) in skeleton tests: the message shapes, no torch work."""

import time

from job import JobFailed


def run(start, emit, stop):
    if start.get("fail"):
        raise JobFailed("checkpoint_rejected", "fake", stage=4, reason="unsafe", names=["x.y"])
    for batch in range(1, start.get("batches", 3) + 1):
        if stop.is_set():
            return {"epochs_done": 0, "last": None, "best": None, "args_yaml": None, "stopped": True}
        emit({"type": "progress", "stage": "train", "epoch": 1, "epochs": 1, "batch": batch,
              "batches": start.get("batches", 3), "batch_secs": 0.05})
        time.sleep(start.get("sleep", 0.05))
    return {"epochs_done": 1, "last": "last.pt", "best": "best.pt", "args_yaml": "args.yaml", "stopped": False}
