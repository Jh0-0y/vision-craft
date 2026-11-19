"""Test worker for the `job_orphan` Rust test: says hello, then reports progress every
second until it gets a stop message or stdin closes (the app is gone)."""

import json
import os
import sys
import threading
import time

out = os.fdopen(os.dup(1), "w", buffering=1)
os.dup2(2, 1)


def send(**msg):
    out.write(json.dumps(msg) + "\n")


def read_stdin():
    for line in sys.stdin:
        if json.loads(line).get("type") == "stop":
            break
    os._exit(0)


threading.Thread(target=read_stdin, daemon=True).start()
send(type="hello", job="", seq=0, protocol=1, python="0", lock_sha256="test")
seq = 1
while True:
    time.sleep(1)
    send(type="progress", job="", seq=seq, batch_secs=1.0)
    seq += 1
