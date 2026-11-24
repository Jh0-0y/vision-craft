"""VisionCraft worker: one job per process (ADR-001, ADR-003).

Run by the app as `<venv>/bin/python -I -B main.py` with an allowlisted environment.
stdin: JSON lines from the app (start, stop). Protocol fd: JSON Lines to the app. stderr: log.
"""

import hashlib
import json
import os
import platform
import queue
import sys
import threading
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))  # -I drops the script dir

import guard  # noqa: E402
from job import JobFailed  # noqa: E402

PROTOCOL = 1
ENGINE_RESOURCES = Path(__file__).resolve().parents[1] / "engine"
INTEGRATIONS = ("clearml", "comet", "dvc", "mlflow", "raytune", "tensorboard", "wandb")
# kind -> module next to this file (see job.py)
JOBS = {"train": "train", "tile": "tile", "val": "val", "predict-image": "predict", "inspect-model": "inspect_model",
        "extract-frames": "extract_frames", "predict-video": "predict_video", "autolabel": "autolabel"}

# Module level on purpose (security S11): a spawn child (DataLoader worker, Windows CUDA) re-imports
# this file as __mp_main__, so these run there too. Inside main() the children would be unguarded.
proto = guard.split_stdout()  # 1
guard.block_network()  # 2

seq = 0
job_id = ""


def send(type_: str, **fields) -> None:
    global seq
    proto.write(json.dumps({"type": type_, "job": job_id, "seq": seq, **fields}) + "\n")
    seq += 1


starts: "queue.Queue[dict]" = queue.Queue()
stop = threading.Event()  # jobs check this between batches


def read_stdin() -> None:  # 3
    # The app writes UTF-8; a Windows pipe would otherwise be read in the ANSI code page (cp949),
    # breaking non-ASCII paths in `start`. -I ignores PYTHONUTF8, so set it here.
    sys.stdin.reconfigure(encoding="utf-8")
    for line in sys.stdin:
        msg = json.loads(line)
        if msg.get("type") == "stop":
            stop.set()
        elif msg.get("type") == "start":
            starts.put(msg)
    os._exit(0)  # stdin closed: the app is gone, don't outlive it


def register_safe_globals() -> None:  # 4
    import importlib

    import torch

    if not hasattr(torch.serialization, "add_safe_globals"):
        raise RuntimeError("this torch has no restricted loading")
    from safeload.reduce import read_allowlist

    names = read_allowlist(
        ENGINE_RESOURCES / "allowlist-load.txt", ENGINE_RESOURCES / "allowlist-load-extra.txt"
    )
    objs = []
    for full in sorted(names):
        module, _, attr = full.rpartition(".")
        objs.append(getattr(importlib.import_module(module), attr))
    torch.serialization.add_safe_globals(objs)


def settings_problems() -> list[str]:  # 5
    """What Ultralytics actually read, not just where from (ADR-002 decision 22)."""
    from ultralytics.utils import SETTINGS

    problems = []
    config = Path(os.environ.get("YOLO_CONFIG_DIR", "")).resolve()
    if not Path(SETTINGS.file).resolve().is_relative_to(config):
        problems.append(f"settings file {SETTINGS.file}")
    if SETTINGS.get("sync") is not False:
        problems.append("sync")
    if SETTINGS.get("api_key"):
        problems.append("api_key")
    problems += [k for k in INTEGRATIONS if SETTINGS.get(k) is not False]
    return problems


def device() -> str:
    import torch

    if torch.backends.mps.is_available():
        return "mps"
    if torch.cuda.is_available():
        return "cuda:0"
    return "cpu"


def lock_sha256() -> str:
    """The lock copy installed next to the venv (`engine/<variant>/uv.lock`)."""
    lock = Path(sys.prefix).parent / "uv.lock"
    return hashlib.sha256(lock.read_bytes()).hexdigest() if lock.exists() else ""


def emit(msg: dict) -> None:
    """For job modules: progress only; done/failed come from `run`'s return or `JobFailed`."""
    if msg.get("type") != "progress":
        raise ValueError(f"jobs emit progress only, got {msg.get('type')!r}")
    send("progress", **{k: v for k, v in msg.items() if k != "type"})


def run_job(start: dict) -> None:
    max_bytes = start.get("max_bytes")
    # The .pt size cap comes from the app (resources/engine/safeload.json); never guessed here.
    if type(max_bytes) is not int or max_bytes <= 0:
        send("failed", code="bad_start", message="max_bytes")
        return
    kind = start.get("kind")
    if kind == "hello":
        send("done", result={})
        return
    if kind not in JOBS:
        send("failed", code="unsupported_kind", message=str(kind))
        return
    import importlib

    module = importlib.import_module(JOBS[kind])
    try:
        result = module.run(start, emit, stop)
    except JobFailed as e:
        send("failed", code=e.code, message=e.message, **e.fields)
        return
    send("done", result=result)


def main() -> None:
    # Not at module level: a spawn child re-imports this file, its stdin is empty and
    # read_stdin's os._exit would kill it (security S11 test).
    threading.Thread(target=read_stdin, daemon=True).start()
    import torch
    import ultralytics

    register_safe_globals()
    problems = settings_problems()
    send(  # 6
        "hello",
        protocol=PROTOCOL,
        python=platform.python_version(),
        python_full=sys.version,
        torch=torch.__version__,
        ultralytics=ultralytics.__version__,
        device=device(),
        lock_sha256=lock_sha256(),
    )
    global job_id
    start = starts.get()  # 7
    job_id = start.get("job", "")
    if problems:
        send("failed", code="settings", message=", ".join(problems))
    else:
        run_job(start)


if __name__ == "__main__":
    try:
        main()
    except Exception as e:  # noqa: BLE001  the app needs a final message, the log gets the trace
        import traceback

        traceback.print_exc()
        send("failed", code="internal", message=f"{type(e).__name__}: {e}")
    proto.flush()
    os._exit(0)  # don't wait on the stdin thread
