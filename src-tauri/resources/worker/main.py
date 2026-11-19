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

PROTOCOL = 1
ENGINE_RESOURCES = Path(__file__).resolve().parents[1] / "engine"
INTEGRATIONS = ("clearml", "comet", "dvc", "mlflow", "raytune", "tensorboard", "wandb")

proto = guard.split_stdout()  # 1
guard.block_network()  # 2

seq = 0
job_id = ""


def send(type_: str, **fields) -> None:
    global seq
    proto.write(json.dumps({"type": type_, "job": job_id, "seq": seq, **fields}) + "\n")
    seq += 1


starts: "queue.Queue[dict]" = queue.Queue()
stop = threading.Event()  # jobs check this between batches (P4+)


def read_stdin() -> None:  # 3
    for line in sys.stdin:
        msg = json.loads(line)
        if msg.get("type") == "stop":
            stop.set()
        elif msg.get("type") == "start":
            starts.put(msg)
    os._exit(0)  # stdin closed: the app is gone, don't outlive it


threading.Thread(target=read_stdin, daemon=True).start()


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


def main() -> None:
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
    elif start.get("kind") == "hello":
        send("done", result={})
    else:
        send("failed", code="unsupported_kind", message=str(start.get("kind")))


if __name__ == "__main__":
    try:
        main()
    except Exception as e:  # noqa: BLE001  the app needs a final message, the log gets the trace
        import traceback

        traceback.print_exc()
        send("failed", code="internal", message=f"{type(e).__name__}: {e}")
    proto.flush()
    os._exit(0)  # don't wait on the stdin thread
