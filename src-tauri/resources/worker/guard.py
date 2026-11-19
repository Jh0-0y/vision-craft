"""Process guards the worker installs before importing anything heavy.

- The protocol gets its own fd; fd 1 (and anything C code prints) goes to stderr (ADR-003 decision 2).
- Network: no internet connections or name lookups (ADR-002 decision 11). Attempts are logged.
"""

import os
import socket
import sys
import traceback
from typing import TextIO


def split_stdout() -> TextIO:
    """Returns the protocol stream; after this, fd 1 is stderr."""
    proto = os.fdopen(os.dup(1), "w", encoding="utf-8", newline="\n", buffering=1)
    os.dup2(2, 1)
    sys.stdout = sys.stderr
    return proto


_LOCAL = {None, "localhost", "127.0.0.1", "::1", ""}


def _audit(event: str, args: tuple) -> None:
    if event == "socket.connect":
        sock, address = args
        if sock.family not in (socket.AF_INET, socket.AF_INET6) or address[0] in _LOCAL:
            return
        target = f"{address[0]}:{address[1]}"
    elif event == "socket.getaddrinfo":
        if args[0] in _LOCAL:
            return
        target = f"{args[0]}:{args[1]}"
    else:
        return
    where = "".join(traceback.format_stack(limit=6)[:-1])
    print(f"[guard] blocked network {event} {target}\n{where}", file=sys.stderr, flush=True)
    raise OSError(f"network is off in the VisionCraft worker ({target})")


def block_network() -> None:
    """An audit hook can't be removed and sees C-level socket calls too."""
    sys.addaudithook(_audit)
